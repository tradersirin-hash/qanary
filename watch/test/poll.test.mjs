import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createBudget } from '../src/budget.mjs';
import { decodeFingerprint, diff, fingerprint } from '../src/detectors.mjs';
import { renderEvent } from '../src/messages.mjs';
import { planBatches, pollSubjects, pollTick } from '../src/poll.mjs';
import { createChain } from '../src/rpc.mjs';
import * as store from '../src/store.mjs';
import { programData, systemAccount, token2022Mint } from './helpers/accounts.mjs';
import { blockNetwork, createFakeFetch } from './helpers/fake-fetch.mjs';
import { addressOf, createCluster, recordedAccounts, RPC_ERRORS, rpcRoute } from './helpers/fake-rpc.mjs';
import { addr, freshDb, testConfig } from './helpers/world.mjs';

blockNetwork();

const NOW = Date.UTC(2026, 11, 1, 9, 0, 0);
const HELIUS = 'https://mainnet.helius-rpc.com/';
const PUBLIC = 'https://solana-rpc.publicnode.com';
const FILE = 'mainnet-accounts.json';
const role = (r) => addressOf(FILE, r);

/** A mainnet of recorded accounts behind both Helius and the public RPC. */
function mainnet({ heliusHook = null, delayMs = 0 } = {}) {
  const accounts = recordedAccounts(FILE);
  const slot = Math.max(...[...accounts.values()].filter(Boolean).map((a) => a.slot)) + 10;
  const helius = createCluster({ accounts, slot, hook: heliusHook });
  const pub = createCluster({ accounts, slot });
  let inflight = 0;
  let maxInflight = 0;
  const slow = (route) => ({
    match: route.match,
    async respond(call) {
      inflight++;
      maxInflight = Math.max(maxInflight, inflight);
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      inflight--;
      return route.respond(call);
    },
  });
  const fetch = createFakeFetch([slow(rpcRoute(HELIUS, helius)), slow(rpcRoute(PUBLIC, pub))]);
  return { accounts, helius, pub, fetch, slot, maxInflight: () => maxInflight };
}

const config = (db) => testConfig(db, { HELIUS_API_KEY: 'test-key' });

describe('pollSubjects', () => {
  const many = (n) => Array.from({ length: n }, (_, i) => ({ address: addr(`s${i}`), poll_address: addr(`s${i}`), slice: 'head' }));

  it('reads at most 4 batches at a time', async () => {
    const subjects = many(700);
    const accounts = new Map(subjects.map((s) => [s.poll_address, systemAccount()]));
    const cluster = createCluster({ accounts, slot: 10 });
    let inflight = 0;
    let max = 0;
    const fetch = createFakeFetch([
      {
        match: () => true,
        async respond(call) {
          inflight++;
          max = Math.max(max, inflight);
          await new Promise((r) => setTimeout(r, 5));
          inflight--;
          return cluster.answer(call.json.method, call.json.params);
        },
      },
    ]);
    const chain = createChain(testConfig({ prepare() {} }), createBudget(), {}, { now: NOW, fetch });
    const { readings, calls } = await pollSubjects(subjects, chain, createBudget(), { maxCalls: 8 });
    assert.equal(calls, 7);
    assert.equal(readings.size, 700);
    assert.ok(max <= 4 && max >= 2, `at most 4 in flight, saw ${max}`);
  });

  it('reads at most maxCalls batches and rotates which ones wait', async () => {
    const subjects = many(1000);
    const accounts = new Map(subjects.map((s) => [s.poll_address, systemAccount()]));
    const fetch = createFakeFetch([rpcRoute('https://', createCluster({ accounts, slot: 10 }))]);
    const waited = async (rotate) => {
      const chain = createChain(testConfig({ prepare() {} }), createBudget(), {}, { now: NOW, fetch });
      const { readings, skipped } = await pollSubjects(subjects, chain, createBudget(), { maxCalls: 8, rotate });
      assert.equal(skipped, 2);
      return subjects.filter((s) => readings.get(s.poll_address).error === 'skipped').map((s) => s.address);
    };
    const a = await waited(0);
    const b = await waited(3);
    assert.equal(a.length, 200);
    assert.notDeepEqual(a, b);
  });

  it('turns a batch that fails on both endpoints into errors, so nothing is inferred from it', async () => {
    const m = mainnet({ heliusHook: RPC_ERRORS.server });
    m.pub.hook = RPC_ERRORS.server;
    const chain = createChain(config({ prepare() {} }), createBudget(), { rpc_mode: 'helius' }, { now: NOW, fetch: m.fetch });
    const s = { address: role('mint_spl_multisig_authorities'), kind: 'mint', poll_address: role('mint_spl_multisig_authorities'), slice: 'head', fp: 'x', slot: 1, misses: 0 };
    const { readings } = await pollSubjects([s], chain, createBudget());
    assert.deepEqual(readings.get(s.poll_address), { error: 'rpc' });
    assert.equal(diff(s, readings.get(s.poll_address)).update, null);
  });
});

/** Recorded subjects as /watch would have stored them, and the D1 rows a tick loads. */
async function watchedWorld() {
  const db = await freshDb();
  const m = mainnet();
  const add = async (address, row, extras = {}) => store.addWatch(db, 1, address, { now: NOW, row: { bucket: 0, ...row }, ...extras });
  const pdOf = (r) => role(r.replace('program', 'program_data'));
  const program = (r) => {
    const pd = m.accounts.get(pdOf(r));
    return { kind: 'program', poll_address: pdOf(r), slice: 'head', fp: fingerprint('program', { ...pd, bytes: pd.bytes.subarray(0, 82) }), slot: pd.slot, authority: decodeFingerprint('program', fingerprint('program', pd)).authority };
  };
  const plain = (kind, r, slice = 'head') => {
    const a = m.accounts.get(role(r));
    return { kind, poll_address: role(r), slice, fp: fingerprint(kind, a), slot: a.slot };
  };
  const ms = role('squads_v4_multisig');
  const vault0 = program('program_vault_authority').authority;
  await add(ms, plain('squads_v4', 'squads_v4_multisig', 'full'), { controllers: [{ address: vault0, level: 'verified', multisig: ms, vault_index: 0 }] });
  await add(role('squads_v4_multisig_2'), plain('squads_v4', 'squads_v4_multisig_2', 'full'));
  await add(role('program_vault_authority'), program('program_vault_authority'));
  await add(role('program_vault_authority_2'), program('program_vault_authority_2'));
  await add(role('mint_spl_multisig_authorities'), plain('mint', 'mint_spl_multisig_authorities'));
  await add(role('mint_pda_authority'), plain('mint', 'mint_pda_authority'));
  // A Token-2022 mint, hand-built: the recordings hold no address of the readiness census beyond the self-test set.
  const t22 = addr('token-2022-mint');
  m.accounts.set(t22, { ...token2022Mint({ mintAuthority: addr('t22-mint-authority') }), slot: m.slot - 10 });
  await add(t22, { kind: 'mint', poll_address: t22, slice: 'head', fp: fingerprint('mint', m.accounts.get(t22)), slot: m.slot - 10 });
  await add(role('wallet_system_account'), plain('wallet', 'wallet_system_account'));
  return { db, m, ms, vault0 };
}

async function tick(w, at, { budget = createBudget() } = {}) {
  const begun = await store.beginTick(w.db, { now: at, minute: Math.floor(at / 60000) });
  const chain = createChain(config(w.db), budget, begun.meta, { now: at, fetch: w.m.fetch });
  const out = await pollTick({ subjects: begun.subjects, chain, budget, db: w.db, rotate: Math.floor(at / 60000) });
  await store.commitTick(w.db, { subjectUpdates: out.subjectUpdates, now: at });
  return { ...out, budget, begun };
}

describe('pollTick on recorded accounts', () => {
  it('sends nothing while nothing changed: one head call and one full call, and no write', async () => {
    const w = await watchedWorld();
    const written = w.db.rowsWritten;
    const t = await tick(w, NOW);
    assert.equal(t.begun.subjects.length, 8);
    assert.deepEqual(t.events, []);
    assert.deepEqual(t.subjectUpdates, []);
    assert.deepEqual(t.notices, []);
    assert.equal(t.stats.calls, 2);
    assert.deepEqual(t.budget.spent(), { rpc: 2 });
    assert.equal(t.budget.curvesLeft(), 40, 'an idle tick checks no key');
    assert.equal(w.db.rowsWritten - written, 1, 'the lease only');
  });

  it('reports a program whose authority becomes a verified vault of a watched multisig, links it, and is quiet afterwards', async () => {
    const w = await watchedWorld();
    await tick(w, NOW);
    const p2 = role('program_vault_authority_2');
    const pd2 = role('program_data_vault_authority_2');
    const old = w.m.accounts.get(pd2);
    const oldFacts = decodeFingerprint('program', fingerprint('program', old));
    // The second program's upgrade authority moves to vault 0 of the watched multisig; meanwhile a mint's supply
    // changes, the other multisig opens a proposal and the wallet receives lamports: none of that is news.
    const changed = programData({ slot: oldFacts.deploySlot, authority: w.vault0, space: old.space, length: 170 });
    w.m.accounts.set(pd2, { ...changed, slot: old.slot });
    const usdc = w.m.accounts.get(role('mint_spl_multisig_authorities'));
    const supply = usdc.bytes.slice();
    supply[40] ^= 0xff;
    w.m.accounts.set(role('mint_spl_multisig_authorities'), { ...usdc, bytes: supply });
    const ms2 = w.m.accounts.get(role('squads_v4_multisig_2'));
    const proposal = ms2.bytes.slice();
    proposal[78] += 1;
    w.m.accounts.set(role('squads_v4_multisig_2'), { ...ms2, bytes: proposal });
    const wallet = w.m.accounts.get(role('wallet_system_account'));
    w.m.accounts.set(role('wallet_system_account'), { ...wallet, lamports: wallet.lamports + 1 });
    w.m.helius.slot += 100;

    const t = await tick(w, NOW + 60000);
    assert.equal(t.events.length, 1);
    const e = t.events[0];
    assert.equal(e.type, 'upgrade_authority_changed');
    assert.equal(e.subject, p2);
    assert.equal(e.before.address, oldFacts.authority);
    assert.equal(e.after.address, w.vault0);
    assert.equal(e.after.controller.type, 'squads_v4_vault');
    assert.equal(e.after.controller.multisig, w.ms);
    assert.equal(e.after.controller.threshold, 5);
    assert.deepEqual(t.subjectUpdates.map((u) => u.address), [p2]);
    assert.deepEqual(t.budget.spent(), { rpc: 2, d1: 1 });
    assert.equal(w.db.peek('SELECT authority FROM subjects WHERE address = ?1', p2)[0].authority, w.vault0);
    assert.deepEqual(w.db.peek('SELECT to_subject, role FROM follows WHERE from_subject = ?1', p2), [{ to_subject: w.ms, role: 'upgrade' }]);
    // The chats that watch the multisig hear about it through the program from now on.
    assert.deepEqual(await store.watchersOf(w.db, [w.ms]), [{ chatId: 1, subject: w.ms }]);
    assert.match(renderEvent(e), /^<b>Upgrade authority changed<\/b>/);

    const quiet = await tick(w, NOW + 120000);
    assert.deepEqual(quiet.events, []);
    assert.deepEqual(quiet.subjectUpdates, []);
  });

  it('stays within its share of the 45 subrequests on a worst-case tick', async () => {
    // 8 calls of 100, the first two (in flight together) failing on Helius (2 retries on the public RPC, where the
    // calls after them go too), plus one authority change that needs a vault lookup: 8 + 2 + 1 = 11, leaving room for
    // D1 and the 12 Telegram sends.
    const subjects = Array.from({ length: 900 }, (_, i) => {
      const a = addr(`worst-${i}`);
      return { address: a, kind: 'wallet', poll_address: a, slice: 'head', fp: fingerprint('wallet', systemAccount()), slot: 1, misses: 0, authority: null };
    });
    const accounts = new Map(subjects.map((s) => [s.poll_address, systemAccount()]));
    const PD = addr('worst-pd', 'pda');
    subjects.push({ address: addr('worst-program'), kind: 'program', poll_address: PD, slice: 'head', fp: fingerprint('program', programData({ authority: addr('k1') })), slot: 1, misses: 0, authority: addr('k1') });
    accounts.set(PD, programData({ authority: addr('some-pda', 'pda') }));
    let failures = 0;
    const helius = createCluster({ accounts, slot: 50, hook: () => (failures++ < 2 ? RPC_ERRORS.server() : null) });
    const fetch = createFakeFetch([rpcRoute(HELIUS, helius), rpcRoute(PUBLIC, createCluster({ accounts, slot: 50 }))]);
    const db = await freshDb();
    const budget = createBudget();
    budget.take('d1'); // the lease and load
    budget.take('rpc'); // the canary read
    const chain = createChain(config(db), budget, { rpc_mode: 'helius' }, { now: NOW, fetch });
    const out = await pollTick({ subjects: subjects.sort((a, b) => (a.address < b.address ? -1 : 1)), chain, budget, db, maxCalls: 8, rotate: 0 });
    const spent = budget.spent();
    assert.equal(spent.rpc, 1 + 8 + 2, 'the canary read, 8 calls and 2 retries');
    assert.equal(spent.d1, 1 + 1, 'the lease and the vault lookup');
    assert.equal(budget.left(), 32);
    assert.ok(budget.left() >= 3 + 12, 'the D1 watchers, commit and acknowledgement and 12 Telegram sends still fit');
    assert.equal(out.events.length, 1);
    assert.equal(out.stats.calls, 8);
  });

  it('decodes and compares a full tick of 800 head accounts and 50 multisigs within the CPU plan', async () => {
    const head = Array.from({ length: 800 }, (_, i) => {
      const a = addr(`cpu-${i}`);
      const account = programData({ slot: BigInt(i), authority: addr(`cpu-key-${i % 7}`) });
      return { s: { address: a, kind: 'program', poll_address: a, slice: 'head', fp: fingerprint('program', account), slot: 1, misses: 0 }, account };
    });
    const ms = recordedAccounts(FILE).get(role('squads_v4_multisig'));
    const full = Array.from({ length: 50 }, (_, i) => ({ s: { address: addr(`cpu-ms-${i}`), kind: 'squads_v4', poll_address: addr(`cpu-ms-${i}`), slice: 'full', fp: fingerprint('squads_v4', ms), slot: 1, misses: 0 }, account: ms }));
    const all = [...head, ...full];
    const runs = [];
    for (let k = 0; k < 7; k++) {
      // Wall time of a synchronous loop: Windows reports process CPU time in 15.6 ms steps.
      const t0 = performance.now();
      for (const { s, account } of all) diff(s, { slot: 2, account });
      runs.push(performance.now() - t0);
    }
    const best = Math.min(...runs);
    // About 0.4 ms on a desktop; decoding the RPC replies (JSON and base64) adds about 1 ms more. The bound leaves room
    // for a slow CI machine and still fails if the idle path stops being an encode and a string compare.
    assert.ok(best < 4, `diff of 850 unchanged accounts took ${best.toFixed(2)} ms`);
  });
});

describe('planBatches', () => {
  it('puts head and full subjects in separate calls', () => {
    const b = planBatches([
      { poll_address: 'a', slice: 'full' },
      { poll_address: 'b', slice: 'head' },
    ]);
    assert.deepEqual(b.map((x) => [x.slice, x.addresses]), [['head', ['b']], ['full', ['a']]]);
  });
});
