import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BudgetError, createBudget } from '../src/budget.mjs';
import { adminNotice } from '../src/messages.mjs';
import { BACKOFF_MS, createChain, creditsToCommit } from '../src/rpc.mjs';
import { blockNetwork, createFakeFetch } from './helpers/fake-fetch.mjs';
import { createCluster, publicnodeLimit, PUBLICNODE_ACCOUNTS, RPC_ERRORS, rpcRoute } from './helpers/fake-rpc.mjs';
import { addr, testConfig } from './helpers/world.mjs';

blockNetwork();

const NOW = Date.UTC(2026, 10, 20, 12, 0, 0);
const DAY = String(Math.floor(NOW / 86400000));
const HELIUS = 'https://mainnet.helius-rpc.com/';
const PUBLIC = 'https://solana-mainnet.gateway.tatum.io';
const PUBLIC_2 = 'https://solana-rpc.publicnode.com';
const KEY = 'secret-test-key';
const A = addr('subject-a');

const account = () => ({ owner: '11111111111111111111111111111111', executable: false, lamports: 5, space: 0, bytes: new Uint8Array(0) });

/** Three fake mainnet endpoints with their own clusters and a fetch that routes to them. */
function endpoints({ heliusHook, publicHook, public2Hook, slot = 1000 } = {}) {
  const make = (hook) => createCluster({ accounts: new Map([[A, account()]]), slot, hook });
  const helius = make(heliusHook);
  const pub = make(publicHook);
  const pub2 = make(public2Hook);
  const fetch = createFakeFetch([rpcRoute(HELIUS, helius), rpcRoute(PUBLIC, pub), rpcRoute(PUBLIC_2, pub2)]);
  return { helius, pub, pub2, fetch };
}

const keyed = (env = {}) => testConfig({ prepare() {} }, { HELIUS_API_KEY: KEY, ...env });

describe('createChain on mainnet', () => {
  it('reads Helius first, counts its credits and takes one subrequest per request', async () => {
    const e = endpoints();
    const budget = createBudget();
    const chain = createChain(keyed(), budget, { rpc_mode: 'helius' }, { now: NOW, fetch: e.fetch });
    const r = await chain.mainnet.getMultiple([A], { dataSlice: { offset: 0, length: 82 } });
    assert.equal(r.slot, 1000);
    assert.equal(r.accounts[0].lamports, 5);
    assert.equal(e.helius.calls.length, 1);
    assert.equal(e.pub.calls.length, 0);
    assert.deepEqual(chain.credits(), { usedToday: 1, used: 1, mode: 'helius', reason: null });
    assert.deepEqual(budget.spent(), { rpc: 1 });
    assert.deepEqual(chain.metaUpdates(), {});
    assert.deepEqual(chain.notices(), []);
    // finalized commitment, base64, the slice asked for
    assert.deepEqual(e.helius.calls[0][1][1], { encoding: 'base64', commitment: 'finalized', dataSlice: { offset: 0, length: 82 } });
  });

  it('on a Helius rate limit retries once on the public RPC and stays off Helius for an hour', async () => {
    for (const hook of [RPC_ERRORS.rateLimited, RPC_ERRORS.heliusLimit]) {
      const e = endpoints({ heliusHook: hook });
      const chain = createChain(keyed(), createBudget(), { rpc_mode: 'helius' }, { now: NOW, fetch: e.fetch });
      await chain.mainnet.getMultiple([A]);
      await chain.mainnet.getMultiple([A]);
      assert.equal(e.helius.calls.length, 1, 'Helius is not asked again in this invocation');
      assert.equal(e.pub.calls.length, 2, 'the retry, then the next call: public mode reads the first public RPC first');
      assert.equal(e.pub2.calls.length, 0);
      assert.equal(chain.credits().mode, 'public');
      assert.deepEqual(chain.metaUpdates(), { rpc_mode: 'public', backoff_until: String(NOW + BACKOFF_MS) });
      assert.deepEqual(chain.notices(), [{ code: 'rpc_backoff', until: NOW + BACKOFF_MS }]);
    }
  });

  it('stops using Helius once the daily credit cap is reached, and tells the admin once', async () => {
    const e = endpoints();
    const config = keyed({ DAILY_CREDIT_CAP: '10' });
    const chain = createChain(config, createBudget(), { rpc_day: DAY, rpc_credits: '9', rpc_mode: 'helius' }, { now: NOW, fetch: e.fetch });
    await chain.mainnet.getMultiple([A]);
    await chain.mainnet.getMultiple([A]);
    assert.equal(e.helius.calls.length, 1, 'the 10th credit is the last');
    assert.equal(e.pub.calls.length, 1);
    assert.deepEqual(chain.credits(), { usedToday: 10, used: 1, mode: 'public', reason: 'cap' });
    assert.deepEqual(chain.notices(), [{ code: 'rpc_cap' }]);
    assert.deepEqual(chain.metaUpdates(), { rpc_mode: 'public' });
    // The next tick starts in public mode and says nothing more.
    const next = createChain(config, createBudget(), { rpc_day: DAY, rpc_credits: '10', rpc_mode: 'public' }, { now: NOW, fetch: e.fetch });
    await next.mainnet.getMultiple([A]);
    assert.equal(e.helius.calls.length, 1);
    assert.deepEqual(next.notices(), []);
    assert.deepEqual(next.metaUpdates(), {});
  });

  it('without a Helius key reads the two public RPCs and spends no credits', async () => {
    const e = endpoints({ publicHook: RPC_ERRORS.server });
    const chain = createChain(testConfig({ prepare() {} }), createBudget(), {}, { now: NOW, fetch: e.fetch });
    const r = await chain.mainnet.getMultiple([A]);
    assert.equal(r.accounts[0].lamports, 5);
    assert.equal(e.pub2.calls.length, 1);
    assert.deepEqual(chain.credits(), { usedToday: 0, used: 0, mode: 'public', reason: 'no_key' });
    assert.deepEqual(chain.notices(), [], 'no key is not news');
    assert.equal(chain.devnetConfirm, null);
  });

  it('reads full batches on the public RPCs although one of them refuses more than 10 accounts, also while Helius fails', async () => {
    const subjects = Array.from({ length: 100 }, (_, i) => addr(`batch-${i}`));
    for (const [label, env, heliusHook] of [
      ['no key', {}, null],
      ['Helius answers 503', { HELIUS_API_KEY: KEY }, RPC_ERRORS.server],
      ['Helius answers 429', { HELIUS_API_KEY: KEY }, RPC_ERRORS.rateLimited],
    ]) {
      const e = endpoints({ heliusHook, public2Hook: publicnodeLimit });
      for (const a of subjects) for (const c of [e.helius, e.pub, e.pub2]) c.accounts.set(a, account());
      const chain = createChain(testConfig({ prepare() {} }, env), createBudget(), {}, { now: NOW, fetch: e.fetch });
      for (const size of [100, 50, PUBLICNODE_ACCOUNTS + 1]) for (let i = 0; i < 3; i++) assert.equal((await chain.mainnet.getMultiple(subjects.slice(0, size))).accounts.length, size, label);
      assert.equal(e.pub2.calls.length, 0, `${label}: no call is wasted on a refusal`);
    }
    // It stays the second one for what it does answer.
    const e = endpoints({ publicHook: RPC_ERRORS.server, public2Hook: publicnodeLimit });
    const chain = createChain(testConfig({ prepare() {} }), createBudget(), {}, { now: NOW, fetch: e.fetch });
    assert.equal((await chain.mainnet.getMultiple([A])).accounts.length, 1);
  });

  it('retries a reply more than 150 slots below max_slot on the next endpoint, and raises max_slot', async () => {
    const e = endpoints({ heliusHook: (method, params, cluster) => null });
    e.helius.slot = 800;
    e.pub.slot = 1001;
    const chain = createChain(keyed(), createBudget(), { max_slot: '1000', rpc_mode: 'helius' }, { now: NOW, fetch: e.fetch });
    const r = await chain.mainnet.getMultiple([A]);
    assert.equal(r.slot, 1001);
    assert.equal(e.pub.calls.length, 1);
    assert.equal(chain.maxSlot(), 1001);
    assert.deepEqual(chain.metaUpdates({ includeSlot: true }), { max_slot: '1001' });
    assert.deepEqual(chain.metaUpdates(), {}, 'max_slot is written only when asked, so an idle tick writes no row for it');
    // 150 slots below is still accepted.
    e.helius.slot = 851;
    await chain.mainnet.getMultiple([A]);
    assert.equal(e.pub.calls.length, 1);
  });

  it('fails a batch whose reply leaves out an account, after one retry', async () => {
    const short = (method, params) => (method === 'getMultipleAccounts' ? { json: { jsonrpc: '2.0', id: 1, result: { context: { slot: 1000 }, value: [] } } } : null);
    const e = endpoints({ heliusHook: short, publicHook: short });
    const chain = createChain(keyed(), createBudget(), { rpc_mode: 'helius' }, { now: NOW, fetch: e.fetch });
    await assert.rejects(chain.mainnet.getMultiple([A]), /holds 0 entries for 1 addresses/);
    assert.equal(e.helius.calls.length + e.pub.calls.length, 2);
  });

  it('retries on the next endpoint at most twice per invocation', async () => {
    const e = endpoints({ heliusHook: RPC_ERRORS.server, publicHook: RPC_ERRORS.server });
    const chain = createChain(keyed(), createBudget(), { rpc_mode: 'helius' }, { now: NOW, fetch: e.fetch });
    await assert.rejects(chain.mainnet.getMultiple([A]), /HTTP 503/, 'Helius, then the first retry on the public RPC');
    assert.equal((await chain.mainnet.getMultiple([A])).accounts[0].lamports, 5, 'the second retry, on the second public RPC');
    await assert.rejects(chain.mainnet.getMultiple([A]), /HTTP 503/, 'no third retry');
    assert.equal(e.helius.calls.length, 1);
    assert.equal(e.pub.calls.length, 3);
    assert.equal(e.pub2.calls.length, 1);
  });

  it('after a Helius request fails, reads the rest of the invocation from the public RPCs, so every batch is read', async () => {
    const e = endpoints({ heliusHook: RPC_ERRORS.server });
    const chain = createChain(keyed(), createBudget(), { rpc_mode: 'helius' }, { now: NOW, fetch: e.fetch });
    for (let i = 0; i < 6; i++) assert.equal((await chain.mainnet.getMultiple([A])).accounts[0].lamports, 5);
    assert.equal(e.helius.calls.length, 1, 'Helius is asked once');
    assert.equal(e.pub.calls.length, 6, 'one retry, then five batches read there directly');
    assert.deepEqual(chain.credits(), { usedToday: 1, used: 1, mode: 'helius', reason: null }, 'nothing is stored: the next tick tries Helius again');
    assert.deepEqual(chain.metaUpdates(), {});
    assert.deepEqual(chain.notices(), []);
  });

  it('leaves Helius for an hour when it refuses the key (401, 402, 403), and tells the admin once', async () => {
    for (const status of [401, 402, 403]) {
      const e = endpoints({ heliusHook: () => ({ status, text: 'Unauthorized' }) });
      const chain = createChain(keyed(), createBudget(), { rpc_mode: 'helius' }, { now: NOW, fetch: e.fetch });
      for (let i = 0; i < 5; i++) await chain.mainnet.getMultiple([A]);
      assert.equal(e.helius.calls.length, 1, `${status}: Helius is asked once`);
      assert.equal(e.pub.calls.length, 5);
      assert.deepEqual(chain.credits(), { usedToday: 1, used: 1, mode: 'public', reason: 'refused' });
      assert.deepEqual(chain.metaUpdates(), { rpc_mode: 'public', backoff_until: String(NOW + BACKOFF_MS) });
      assert.deepEqual(chain.notices(), [{ code: 'rpc_refused', status, until: NOW + BACKOFF_MS }]);
      const next = createChain(keyed(), createBudget(), { rpc_mode: 'public', backoff_until: String(NOW + BACKOFF_MS) }, { now: NOW + 60000, fetch: e.fetch });
      await next.mainnet.getMultiple([A]);
      assert.equal(e.helius.calls.length, 1, 'the next tick stays off Helius');
      assert.deepEqual(next.notices(), []);
      assert.match(adminNotice(chain.notices()[0]), new RegExp(`^<b>Helius refused the key</b>\nHelius answered HTTP ${status}:`));
    }
  });

  it('throws an oversized request at once, before spending a subrequest', async () => {
    const e = endpoints();
    const budget = createBudget();
    const chain = createChain(keyed(), budget, { rpc_mode: 'helius' }, { now: NOW, fetch: e.fetch });
    await assert.rejects(chain.mainnet.getMultiple(Array.from({ length: 101 }, () => A)), RangeError);
    assert.equal(e.fetch.count, 0);
    assert.deepEqual(budget.spent(), {});
  });

  it('starts no request once the deadline has passed', async () => {
    const e = endpoints();
    let t = 0;
    const chain = createChain(keyed(), createBudget(), { rpc_mode: 'helius' }, { now: NOW, fetch: e.fetch, clock: () => t, deadline: 1000 });
    await chain.mainnet.getMultiple([A]);
    t = 1000;
    await assert.rejects(chain.mainnet.getMultiple([A]), (err) => err instanceof BudgetError && err.kind === 'time');
    assert.equal(e.fetch.count, 1);
  });

  it('refuses a request the budget cannot pay for, before any fetch', async () => {
    const e = endpoints();
    const budget = createBudget({ subrequests: 16 });
    const chain = createChain(keyed(), budget, { rpc_mode: 'helius' }, { now: NOW, fetch: e.fetch });
    await chain.mainnet.getMultiple([A], { keep: 15 });
    await assert.rejects(chain.mainnet.getMultiple([A], { keep: 15 }), BudgetError);
    assert.equal(e.fetch.count, 1);
  });

  it('never shows the Helius key in an error', async () => {
    const e = endpoints({ heliusHook: () => ({ status: 500, text: 'x' }), publicHook: () => ({ status: 500, text: 'x' }) });
    const chain = createChain(keyed(), createBudget(), { rpc_mode: 'helius' }, { now: NOW, fetch: e.fetch });
    const err = await chain.mainnet.getMultiple([A]).catch((x) => x);
    assert.doesNotMatch(String(err.message), new RegExp(KEY));
    assert.doesNotMatch(String(err.message), /api-key/);
  });
});

describe('createChain on devnet', () => {
  it('reads the canary on Helius devnet, counting those credits, and confirms on the public devnet RPC', async () => {
    const devnet = createCluster({ accounts: new Map([[A, account()]]), slot: 5 });
    const confirm = createCluster({ accounts: new Map([[A, account()]]), slot: 6 });
    const fetch = createFakeFetch([rpcRoute('https://devnet.helius-rpc.com/', devnet), rpcRoute('https://rpc.magicblock.app/devnet', confirm)]);
    const chain = createChain(keyed(), createBudget(), { rpc_mode: 'helius' }, { now: NOW, fetch });
    assert.equal((await chain.devnet.getMultiple([A])).slot, 5);
    assert.equal(chain.credits().used, 1);
    assert.equal((await chain.devnetConfirm.getMultiple([A])).slot, 6);
    assert.equal(chain.credits().used, 1);
    devnet.signatures[A] = [{ signature: 's2', slot: 4 }, { signature: 's1', slot: 3 }];
    devnet.transactions.s2 = { slot: 4 };
    assert.deepEqual(await chain.devnet.signatures(A, { until: 's1', limit: 21 }), [{ signature: 's2', slot: 4 }]);
    assert.deepEqual(devnet.calls.at(-1), ['getSignaturesForAddress', [A, { limit: 21, commitment: 'finalized', until: 's1' }]]);
    assert.deepEqual(await chain.devnet.transaction('s2'), { slot: 4 });
    assert.deepEqual(devnet.calls.at(-1)[1][1], { encoding: 'json', commitment: 'finalized', maxSupportedTransactionVersion: 1 });
    assert.equal(await chain.devnet.transaction('unknown'), null);
  });
});

describe('creditsToCommit', () => {
  it('lets an idle tick write no credit row, and catches up every 10th minute', () => {
    assert.equal(creditsToCommit(2, { minute: 12341 }), 0);
    assert.equal(creditsToCommit(2, { minute: 12341, writing: true }), 2);
    assert.equal(creditsToCommit(2, { minute: 12340 }), 20);
    assert.equal(creditsToCommit(0, { minute: 12340 }), 0);
    // Over a day of idle ticks at 2 calls each the count is exact.
    let total = 0;
    for (let minute = 0; minute < 1440; minute++) total += creditsToCommit(2, { minute });
    assert.equal(total, 2880);
  });
});
