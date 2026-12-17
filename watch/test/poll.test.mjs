import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { coralSignerFromNonce, decodeCoral } from '../../app/src/lib/authority/coral.mjs';
import { addressBytes } from '../../app/src/lib/authority/keys.mjs';
import { decodeProgramAccount } from '../../app/src/lib/authority/program.mjs';
import { v3AuthorityPda } from '../../app/src/lib/authority/squads.mjs';
import { createBudget } from '../src/budget.mjs';
import { decodeFingerprint, diff, fingerprint } from '../src/detectors.mjs';
import { renderEvent } from '../src/messages.mjs';
import { planBatches, pollSubjects, pollTick } from '../src/poll.mjs';
import { createChain } from '../src/rpc.mjs';
import * as store from '../src/store.mjs';
import { programData, systemAccount, token2022Mint } from './helpers/accounts.mjs';
import { blockNetwork, createFakeFetch } from './helpers/fake-fetch.mjs';
import { addressOf, createCluster, recordedAccounts, recordedStakePools, RPC_ERRORS, rpcRoute, selftestAccounts } from './helpers/fake-rpc.mjs';
import { addr, freshDb, testConfig } from './helpers/world.mjs';

blockNetwork();

const NOW = Date.UTC(2026, 11, 1, 9, 0, 0);
const HELIUS = 'https://mainnet.helius-rpc.com/';
const PUBLIC = 'https://solana-mainnet.gateway.tatum.io';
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

describe('pollTick on Squads v3 and Coral multisigs', () => {
  it('reads them with the full slice, ignores a new proposal, and sends their threshold changes to the chats of a linked program', async () => {
    const self = selftestAccounts();
    const V3 = role('squads_v3_multisig');
    const CORAL = role('multisig_other_program');
    const MARINADE = 'MarBmsSgKXdrN1egZf5sqe1TMai9K1rChYNDJgjq7aD';
    const PD = decodeProgramAccount(self.get(MARINADE).bytes).programData;
    const accounts = new Map([V3, CORAL, PD].map((a) => [a, self.get(a)]));
    const cluster = createCluster({ accounts, slot: 469200000 });
    const fetch = createFakeFetch([rpcRoute('https://', cluster)]);
    const db = await freshDb();
    const SIGNER = await coralSignerFromNonce(CORAL, decodeCoral(self.get(CORAL)).nonce);
    const v3Controllers = [V3, await v3AuthorityPda(V3, 1)].map((address, i) => ({ address, level: 'verified', multisig: V3, multisig_kind: 'squads_v3', vault_index: i }));
    const row = (kind, address, extra = {}) => ({ bucket: 0, kind, poll_address: address, slice: 'full', fp: fingerprint(kind, self.get(address)), slot: 1, ...extra });
    await store.addWatch(db, 1, V3, { now: NOW, row: row('squads_v3', V3), controllers: v3Controllers });
    await store.addWatch(db, 1, CORAL, { now: NOW, row: row('coral_multisig', CORAL), controllers: [{ address: SIGNER, level: 'verified', multisig: CORAL, multisig_kind: 'coral_multisig', vault_index: null }] });
    await store.addWatch(db, 2, MARINADE, { now: NOW, row: { ...row('program', PD), slice: 'head', authority: SIGNER } });
    const run = async (at) => {
      const budget = createBudget();
      const begun = await store.beginTick(db, { now: at, minute: Math.floor(at / 60000) });
      const chain = createChain(testConfig(db), budget, begun.meta, { now: at, fetch });
      const out = await pollTick({ subjects: begun.subjects, chain, budget, db, rotate: 0 });
      await store.commitTick(db, { subjectUpdates: out.subjectUpdates, now: at });
      return out;
    };

    const idle = await run(NOW);
    assert.deepEqual([idle.events, idle.subjectUpdates, idle.stats.calls], [[], [], 2], 'one head call for the ProgramData, one full call for both multisigs');
    assert.deepEqual(cluster.calls.filter(([, p]) => p[1].dataSlice.length === 4096).map(([, p]) => p[0].sort()), [[V3, CORAL].sort()]);

    const v3 = self.get(V3);
    const proposal = v3.bytes.slice();
    proposal[12] += 1;
    accounts.set(V3, { ...v3, bytes: proposal });
    cluster.slot += 50;
    assert.deepEqual((await run(NOW + 60000)).events, [], 'a new proposal moves transaction_index alone');

    const lower = proposal.slice();
    lower[8] = 3; // threshold 4 → 3
    accounts.set(V3, { ...v3, bytes: lower });
    const coral = self.get(CORAL);
    const d = decodeCoral(coral);
    const raised = coral.bytes.slice();
    raised[12 + 32 * d.owners.length] = 7; // threshold 6 → 7
    accounts.set(CORAL, { ...coral, bytes: raised });
    cluster.slot += 50;
    const changed = await run(NOW + 120000);
    const byType = Object.fromEntries(changed.events.map((e) => [e.type, e]));
    assert.deepEqual(Object.keys(byType).sort(), ['coral_changed', 'squads_v3_changed']);
    assert.deepEqual([byType.squads_v3_changed.threshold, byType.squads_v3_changed.members], [[4, 3], [6, 6]]);
    assert.deepEqual([byType.coral_changed.threshold, byType.coral_changed.members], [[6, 7], [13, 13]]);
    const watchers = await store.watchersOf(db, [V3, CORAL]);
    assert.deepEqual(watchers.filter((w) => w.subject === CORAL), [{ chatId: 1, subject: CORAL }, { chatId: 2, subject: CORAL, via: MARINADE, viaKind: 'program' }]);
    assert.deepEqual(watchers.filter((w) => w.subject === V3), [{ chatId: 1, subject: V3 }]);
    const text = renderEvent(byType.coral_changed, { via: MARINADE, viaKind: 'program' });
    assert.match(text, /\nThreshold: 6 of 13 → 7 of 13; it went up, from 6 approvals to 7 \(verified on-chain\)\n/);
    assert.match(text, new RegExp(`\\nYou follow this multisig through program <code>${MARINADE}</code>\\.\\n`));
    assert.match(renderEvent(byType.squads_v3_changed), /\nThreshold: 4 of 6 → 3 of 6; it went down, from 4 approvals to 3 \(verified on-chain\)\n/);
    assert.deepEqual((await run(NOW + 180000)).events, [], 'committed once');
  });
});

describe('pollTick on stake pools', () => {
  it('reads them in the full call of the multisigs, is quiet about deposits and an epoch update, and reports a new manager once', async () => {
    const accounts = recordedStakePools();
    const ms = role('squads_v4_multisig');
    accounts.set(ms, recordedAccounts(FILE).get(ms));
    const cluster = createCluster({ accounts, slot: 490000000 });
    const fetch = createFakeFetch([rpcRoute('https://', cluster)]);
    const db = await freshDb();
    for (const [address, account] of accounts) {
      const kind = address === ms ? 'squads_v4' : 'stake_pool';
      await store.addWatch(db, 1, address, { now: NOW, row: { bucket: 0, kind, poll_address: address, slice: 'full', fp: fingerprint(kind, account), slot: 1 } });
    }
    const run = async (at) => {
      const budget = createBudget();
      const begun = await store.beginTick(db, { now: at, minute: Math.floor(at / 60000) });
      const chain = createChain(testConfig(db), budget, begun.meta, { now: at, fetch });
      const out = await pollTick({ subjects: begun.subjects, chain, budget, db, rotate: 0 });
      await store.commitTick(db, { subjectUpdates: out.subjectUpdates, now: at });
      return { ...out, budget };
    };
    const idle = await run(NOW);
    assert.deepEqual([idle.events, idle.subjectUpdates, idle.stats.calls, idle.stats.unknown], [[], [], 1, 0], 'one call for the three pools and the multisig');

    // What deposits and the per-epoch update move: the totals, the last update epoch and the last epoch's totals.
    const pools = [...accounts].filter(([a]) => a !== ms);
    for (const [address, account] of pools) {
      const bytes = account.bytes.slice();
      for (const offset of [258, 266, 274]) bytes[offset] ^= 0x55;
      accounts.set(address, { ...account, bytes, lamports: account.lamports + 1 });
    }
    cluster.slot += 400000;
    const epoch = await run(NOW + 60000);
    assert.deepEqual([epoch.events, epoch.subjectUpdates], [[], []], 'no alert and no write');

    const [address] = pools.at(-1);
    const moved = accounts.get(address).bytes.slice();
    const before = decodeFingerprint('stake_pool', fingerprint('stake_pool', accounts.get(address)));
    moved.set(addressBytes(addr('new-manager')), 1);
    accounts.set(address, { ...accounts.get(address), bytes: moved });
    cluster.slot += 50;
    const changed = await run(NOW + 120000);
    assert.deepEqual(changed.events.map((e) => [e.type, e.subject, e.manager.before.address, e.manager.after.address, e.staker]), [['stake_pool_changed', address, before.manager, addr('new-manager'), undefined]]);
    assert.deepEqual(changed.budget.spent(), { rpc: 1 }, 'a key needs no lookup');
    assert.deepEqual((await run(NOW + 180000)).events, [], 'committed once');
  });
});

describe('pollTick and a kind it does not know', () => {
  it('leaves the row alone, unread and unchanged, and still reads, compares and reports the other subjects', async () => {
    const w = await watchedWorld();
    const strange = addr('row-of-a-newer-version');
    const row = { address: strange, kind: 'kind_of_a_newer_version', poll_address: strange, slice: 'full', bucket: 0, fp: 'x', slot: 1, misses: 0, authority: null };
    const usdc = role('mint_spl_multisig_authorities');
    const account = w.m.accounts.get(usdc);
    const bytes = account.bytes.slice();
    bytes.fill(0, 46, 82); // the freeze authority is removed
    w.m.accounts.set(usdc, { ...account, bytes });
    w.m.helius.slot += 100;
    const begun = await store.beginTick(w.db, { now: NOW, minute: 0 });
    const run = async (subjects) => {
      const budget = createBudget();
      const chain = createChain(config(w.db), budget, begun.meta, { now: NOW, fetch: w.m.fetch });
      return pollTick({ subjects, chain, budget, db: w.db });
    };
    assert.throws(() => fingerprint(row.kind, { owner: 'x', bytes: new Uint8Array(1) }), TypeError, 'comparing it would throw');
    const mixed = await run([row, ...begun.subjects]);
    const alone = await run(begun.subjects);
    assert.deepEqual(mixed.events.map((e) => [e.type, e.subject]), [['freeze_authority_removed', usdc]]);
    assert.equal(mixed.subjectUpdates.some((u) => u.address === strange), false);
    assert.deepEqual(mixed.notices, []);
    assert.equal(mixed.stats.unknown, 1);
    assert.deepEqual({ ...mixed.stats, unknown: 0 }, alone.stats, 'otherwise the tick is the same');
    assert.equal(w.m.helius.calls.some(([, p]) => p[0].includes(strange)), false, 'never read');
    assert.deepEqual((await run([row])).stats, { subjects: 0, unknown: 1, calls: 0, skipped: 0, errors: 0, stale: 0, changed: 0, events: 0, deferred: 0, notRead: 0 });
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
