import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decodeCanary } from '../../app/scripts/watchdog-logic.mjs';
import { SYSTEM_PROGRAM } from '../../app/src/lib/authority/constants.mjs';
import { createBudget } from '../src/budget.mjs';
import { canaryTick, decodeCanaryDetails, HISTORY_LIMIT, PENDING_TRIES, READ_FAILURES_NOTICE, UNCONFIRMED_TICKS, WINDOW_MS } from '../src/canary.mjs';
import { CANARY, canaryStatusReply } from '../src/messages.mjs';
import { createChain } from '../src/rpc.mjs';
import { patch } from './helpers/accounts.mjs';
import { blockNetwork, createFakeFetch } from './helpers/fake-fetch.mjs';
import { addressOf, createCluster, loadFixture, recordedAccounts, RPC_ERRORS, rpcRoute } from './helpers/fake-rpc.mjs';
import { addr, ADMIN_CHAT, testConfig } from './helpers/world.mjs';

blockNetwork();

const DEV = 'devnet-accounts.json';
const HISTORY = loadFixture('devnet-canary-history.json');
const PROGRAM_DATA = addressOf(DEV, 'bounty_program_data');
const CHANNEL = '@canary_test_channel';
const MORNING = Date.UTC(2026, 10, 20, 9, 1, 0); // minute % 10 === 1: no history read
const CLAIMER = addr('claimer');

const u64 = (n) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(n), true);
  return b;
};

/** A recorded transaction with its header changed so that the canary key is among the signers. */
function signedVariant(signature) {
  const tx = structuredClone(HISTORY.transactions[signature]);
  const keys = tx.transaction.message.accountKeys;
  tx.transaction.message.header.numRequiredSignatures = keys.indexOf(CANARY.honeypot) + 1;
  return tx;
}

/** Helius devnet and the public devnet RPC (the public one first without a key), both serving the recorded canary, and a
 *  runner that keeps the state. */
function canaryWorld({ key = true, channel = true } = {}) {
  const seed = () => {
    const accounts = recordedAccounts(DEV);
    return createCluster({ accounts, slot: 522019700, signatures: { [CANARY.honeypot]: structuredClone(HISTORY.signatures) }, transactions: structuredClone(HISTORY.transactions) });
  };
  const primary = seed();
  const confirm = seed();
  const fetch = createFakeFetch([rpcRoute(key ? 'https://devnet.helius-rpc.com/' : 'https://rpc.magicblock.app/devnet', primary), rpcRoute(key ? 'https://rpc.magicblock.app/devnet' : 'https://devnet.helius-rpc.com/', confirm)]);
  const config = testConfig({ prepare() {} }, { ...(key ? { HELIUS_API_KEY: 'test-key' } : {}), ...(channel ? { CANARY_CHANNEL: CHANNEL } : {}) });
  let state = null;
  const both = (fn) => [primary, confirm].forEach(fn);
  async function run(now = MORNING, { minute, budget = createBudget() } = {}) {
    both((c) => (c.slot += 3));
    const chain = createChain(config, budget, {}, { now, fetch });
    const out = await canaryTick(state, { chain, config, now, minute: minute ?? Math.floor(now / 60000), budget });
    state = out.state;
    return { ...out, budget, admin: out.direct.filter((r) => r.chatId === ADMIN_CHAT), channel: out.direct.filter((r) => r.chatId === CHANNEL) };
  }
  const setAccount = (address, change, clusters = [primary, confirm]) => clusters.forEach((c) => c.accounts.set(address, change(c.accounts.get(address))));
  return { primary, confirm, config, run, both, setAccount, state: () => state };
}

/** Ticks once to learn the ProgramData address and once to read it: the baseline, before any test change. */
async function started(options) {
  const w = canaryWorld(options);
  await w.run(MORNING - 120000);
  await w.run(MORNING - 60000);
  return w;
}

const lamports = (n) => (a) => ({ ...a, lamports: n });
const canaryBytes = (change) => (a) => change(a);

describe('decodeCanaryDetails', () => {
  it('reads the tripped flag and the baseline as watchdog-logic\'s decodeCanary does, on recorded and random bytes', () => {
    const recorded = recordedAccounts(DEV).get(CANARY.account).bytes;
    const details = decodeCanaryDetails(recorded);
    assert.deepEqual(details, { tripped: false, trippedSlot: 0n, claimer: null, baseline: 300000000n, totalFunded: 300000000n });
    let seed = 99;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) & 0xff;
    for (let i = 0; i < 300; i++) {
      const b = Uint8Array.from({ length: 66 }, rnd);
      if (i % 3 === 0) b[8] = 1;
      const base = decodeCanary(b);
      const d = decodeCanaryDetails(b);
      assert.equal(d.tripped, base.tripped);
      assert.equal(d.baseline, base.baseline);
    }
    assert.equal(decodeCanaryDetails(new Uint8Array(65)), null);
    assert.equal(decodeCanary(new Uint8Array(65)), null);
    const claimed = patch({ bytes: recorded }, 17, new Uint8Array(32).fill(7)).bytes;
    assert.equal(typeof decodeCanaryDetails(claimed).claimer, 'string');
  });
});

describe('the canary tick', () => {
  it('learns the ProgramData address from the program account, then reads all three in one call, and sends nothing for the baseline', async () => {
    const w = canaryWorld();
    const first = await w.run(MORNING - 120000);
    assert.deepEqual(w.primary.calls[0], ['getMultipleAccounts', [[CANARY.account, CANARY.honeypot, CANARY.program], { encoding: 'base64', commitment: 'finalized', dataSlice: { offset: 0, length: 66 } }]]);
    assert.equal(first.state.program_data, PROGRAM_DATA);
    assert.equal(first.state.status, 'alive');
    assert.deepEqual([first.events, first.direct], [[], []]);
    const second = await w.run(MORNING - 60000);
    assert.deepEqual(w.primary.calls[1][1][0], [CANARY.account, CANARY.honeypot, PROGRAM_DATA]);
    assert.match(second.state.pd_slot, /^\d+$/);
    assert.deepEqual([second.events, second.direct], [[], []]);
    const idle = await w.run(MORNING);
    assert.equal(idle.dirty, false, 'only the read slot moved: no meta write needed');
    assert.deepEqual(idle.budget.spent(), { rpc: 1 }, 'an idle tick is one read');
    assert.equal(w.confirm.calls.length, 0);
  });

  it('a drop below the baseline: subscribers and the admin, the admin copy with check_honeypot, after both providers agree', async () => {
    const w = await started();
    w.setAccount(CANARY.honeypot, lamports(299990000));
    const t = await w.run();
    assert.equal(t.state.status, 'drained');
    assert.deepEqual(t.events.map((e) => [e.type, e.confirmed, e.balance, e.baseline]), [['canary_drained', true, '299990000', '300000000']]);
    assert.equal(t.admin.length, 1);
    assert.match(t.admin[0].text, /Send check_honeypot from \/bounty now/);
    assert.match(t.admin[0].text, /two providers agree/);
    assert.deepEqual(t.channel, []);
    assert.ok(w.confirm.calls.length >= 1);
    // Back above the baseline: subscribers hear it, the admin does not.
    w.setAccount(CANARY.honeypot, lamports(300000000));
    const back = await w.run(MORNING + 60000);
    assert.deepEqual(back.events.map((e) => e.type), ['canary_alive']);
    assert.deepEqual(back.direct, []);
  });

  it('a surplus is no event; /canary shows it', async () => {
    const w = await started();
    w.setAccount(CANARY.honeypot, lamports(300500000));
    const t = await w.run();
    assert.equal(t.state.status, 'alive');
    assert.deepEqual([t.events, t.direct], [[], []]);
    assert.match(canaryStatusReply(t.state), /Surplus: 0\.0005 SOL above the baseline/);
  });

  it('a tripped flag: subscribers get the alert, the admin the runbook draft to post by hand, the channel nothing', async () => {
    const w = await started();
    w.setAccount(CANARY.account, canaryBytes((a) => patch(patch(patch(a, 8, [1]), 9, u64(522019600)), 17, (() => { const k = new Uint8Array(32); k.set([1, 2, 3]); return k; })())));
    const t = await w.run();
    assert.equal(t.state.status, 'tripped');
    assert.equal(t.events.length, 1);
    assert.equal(t.events[0].type, 'canary_tripped');
    assert.equal(t.events[0].trippedSlot, '522019600');
    assert.equal(t.events[0].confirmed, true);
    assert.equal(t.admin.length, 1);
    assert.match(t.admin[0].text, /^<b>Draft for the channel and X: canary tripped \(devnet\)<\/b>\nWatch has not posted this and will not\./);
    assert.match(t.admin[0].text, /<pre>Qanary canary \(devnet\): the canary flag tripped, by a bounty claim\./);
    assert.deepEqual(t.channel, []);
    const again = await w.run(MORNING + 60000);
    assert.deepEqual([again.events, again.direct], [[], []], 'said once');
  });

  it('missing on 2 consecutive reads: the admin only', async () => {
    const w = await started();
    w.setAccount(CANARY.account, (a) => ({ ...a, owner: SYSTEM_PROGRAM }), [w.primary]);
    const one = await w.run();
    assert.deepEqual([one.events, one.direct], [[], []]);
    assert.equal(one.state.missing_strikes, 1);
    const two = await w.run(MORNING + 60000);
    assert.deepEqual(two.events, []);
    assert.equal(two.admin.length, 1);
    assert.match(two.admin[0].text, /could not be read, or was not owned by the bounty program, on 2 consecutive reads \(not read\)/);
    assert.equal(two.state.status, 'missing');
    const three = await w.run(MORNING + 120000);
    assert.deepEqual(three.direct, [], 'said once');
    w.setAccount(CANARY.account, (a) => ({ ...a, owner: CANARY.program }), [w.primary]);
    const back = await w.run(MORNING + 180000);
    assert.equal(back.state.status, 'alive');
    assert.deepEqual([back.events, back.direct], [[], []]);
  });

  it('a signature by the canary key, found in its history and confirmed on the second provider', async () => {
    const w = await started();
    const ten = Date.UTC(2026, 10, 20, 9, 10, 0);
    const first = await w.run(ten);
    assert.equal(first.state.sig_cursor, HISTORY.signatures[0].signature, 'the first history read only sets the cursor');
    assert.deepEqual(first.state.pending, []);
    // A new transaction mentions the key; it is a recorded one whose header makes the key a signer.
    const recorded = HISTORY.signatures[1].signature;
    const fresh = { ...HISTORY.signatures[1], signature: `${recorded.slice(0, -4)}AAAA`, slot: 522019800 };
    w.both((c) => {
      c.signatures[CANARY.honeypot].unshift(fresh);
      c.transactions[fresh.signature] = { ...signedVariant(recorded), slot: 522019800 };
    });
    const t = await w.run(ten + 600000);
    assert.equal(t.state.signed_sig, fresh.signature);
    assert.equal(t.state.status, 'signed');
    assert.deepEqual(t.events.map((e) => [e.type, e.signature, e.signatureSlot, e.confirmed]), [['canary_signed', fresh.signature, 522019800, true]]);
    assert.equal(t.admin.length, 1);
    assert.match(t.admin[0].text, /Draft for the channel and X: canary signed \(devnet\)/);
    assert.deepEqual(t.channel, []);
    assert.ok(w.confirm.calls.some(([m, p]) => m === 'getTransaction' && p[0] === fresh.signature), 'the second provider read the transaction');
    // The busiest canary tick: the read, the history page, a pending transaction, and the confirmation (trio and
    // transaction), within the plan's 1 + 3 + 2.
    assert.deepEqual(t.budget.spent(), { rpc: 5 });
    // A recorded transaction as it is (the key only mentioned) is not a signature.
    const plain = { ...HISTORY.signatures[2], signature: `${HISTORY.signatures[2].signature.slice(0, -4)}BBBB` };
    w.both((c) => {
      c.signatures[CANARY.honeypot].unshift(plain);
      c.transactions[plain.signature] = HISTORY.transactions[HISTORY.signatures[2].signature];
    });
    const after = await w.run(ten + 1200000);
    assert.equal(after.state.signed_sig, fresh.signature);
  });

  it('21 new transactions mean a gap in what Watch reads: the admin only', async () => {
    const w = await started();
    const ten = Date.UTC(2026, 10, 20, 9, 10, 0);
    await w.run(ten);
    const flood = Array.from({ length: HISTORY_LIMIT }, (_, i) => ({ signature: `${'5'.repeat(60)}${String(i).padStart(4, 'A')}`, slot: 522019900 + i }));
    w.both((c) => c.signatures[CANARY.honeypot].unshift(...flood));
    const t = await w.run(ten + 600000);
    assert.equal(t.state.status, 'history_gap');
    assert.deepEqual(t.events, [], 'subscribers are not told');
    assert.equal(t.admin.length, 1);
    assert.match(t.admin[0].text, /More transactions mention the canary key than Watch reads; a signature by the key is not ruled out \(not identified\)/);
    assert.equal(t.state.sig_cursor, flood[0].signature);
    assert.deepEqual(t.state.pending, []);
  });

  it('retries a transaction the RPC cannot serve yet, and counts it as a gap after 10 reads', async () => {
    const w = await started();
    const ten = Date.UTC(2026, 10, 20, 9, 10, 0);
    await w.run(ten);
    const ghost = { signature: `${'6'.repeat(84)}`, slot: 522019950 };
    w.both((c) => c.signatures[CANARY.honeypot].unshift(ghost));
    let t = await w.run(ten + 600000);
    assert.deepEqual(t.state.pending, [{ sig: ghost.signature, slot: ghost.slot, tries: 1 }]);
    for (let i = 2; i < PENDING_TRIES; i++) t = await w.run(ten + 600000 + i * 60000 + 1000, { minute: 1 });
    assert.equal(t.state.pending[0].tries, PENDING_TRIES - 1);
    assert.equal(t.state.status, 'alive');
    t = await w.run(ten + 600000 + PENDING_TRIES * 60000 + 1000, { minute: 1 });
    assert.deepEqual(t.state.pending, []);
    assert.equal(t.state.status, 'history_gap');
    assert.equal(t.admin.length, 1);
  });

  it('two providers that disagree: nothing for 3 ticks, then the admin alone hears of it', async () => {
    const w = await started();
    w.setAccount(CANARY.account, (a) => patch(a, 8, [1]), [w.primary]);
    for (let i = 1; i < UNCONFIRMED_TICKS; i++) {
      const t = await w.run(MORNING + i * 60000);
      assert.deepEqual([t.events, t.direct], [[], []]);
      assert.equal(t.state.status, 'alive');
    }
    const third = await w.run(MORNING + UNCONFIRMED_TICKS * 60000);
    assert.deepEqual(third.events, []);
    assert.equal(third.admin.length, 1);
    assert.match(third.admin[0].text, /One provider reads tripped and the second provider reads alive after 3 reads \(not identified\)\. Nothing was sent to subscribers or the channel\./);
    assert.deepEqual(third.channel, []);
    const fourth = await w.run(MORNING + (UNCONFIRMED_TICKS + 1) * 60000);
    assert.deepEqual(fourth.direct, [], 'said once');
    w.setAccount(CANARY.account, (a) => patch(a, 8, [1]), [w.confirm]);
    const agreed = await w.run(MORNING + (UNCONFIRMED_TICKS + 2) * 60000);
    assert.deepEqual(agreed.events.map((e) => e.type), ['canary_tripped']);
  });

  it('waits, without counting a disagreement, while a tick cannot pay for the second read', async () => {
    const w = await started();
    w.setAccount(CANARY.honeypot, lamports(1));
    for (let i = 1; i <= UNCONFIRMED_TICKS + 1; i++) {
      // 16 subrequests: the read leaves 15, which the confirmation must not touch.
      const t = await w.run(MORNING + i * 60000, { budget: createBudget({ subrequests: 16 }) });
      assert.deepEqual([t.events, t.direct], [[], []]);
      assert.equal(t.state.unconfirmed, 0);
    }
    const paid = await w.run(MORNING + 10 * 60000);
    assert.deepEqual(paid.events.map((e) => e.type), ['canary_drained']);
  });

  it('without a Helius key there is no second provider: a change of status goes to the admin alone, saying so', async () => {
    const w = await started({ key: false });
    w.setAccount(CANARY.honeypot, lamports(1), [w.primary]);
    const t = await w.run();
    assert.equal(t.state.status, 'drained');
    assert.deepEqual(t.events, [], 'subscribers hear nothing read on one provider');
    assert.equal(t.admin.length, 1);
    assert.match(t.admin[0].text, /^<b>Canary \(devnet\): the honeypot is below its recorded baseline<\/b>/);
    assert.doesNotMatch(t.admin[0].text, /two providers agree/);
    assert.match(t.admin[0].text, /Read on the public devnet RPC alone: Watch has no second provider \(HELIUS_API_KEY is not set\), so subscribers were not told\./);
    assert.equal(w.confirm.calls.length, 0);
    w.setAccount(CANARY.honeypot, lamports(300000000), [w.primary]);
    const back = await w.run(MORNING + 60000);
    assert.deepEqual(back.events, []);
    assert.equal(back.admin.length, 1, 'the admin hears it is back');
    assert.match(back.admin[0].text, /^<b>Canary \(devnet\): status alive<\/b>[\s\S]*so subscribers were not told\./);
    // A tripped flag: the draft, marked as read on one provider, and nothing for subscribers.
    w.setAccount(CANARY.account, (a) => patch(a, 8, [1]), [w.primary]);
    const tripped = await w.run(MORNING + 120000);
    assert.deepEqual(tripped.events, []);
    assert.match(tripped.admin[0].text, /^<b>Draft for the channel and X: canary tripped \(devnet\)<\/b>\nWatch has not posted this and will not\.[^\n]*\nRead on the public devnet RPC alone/);
  });

  it('tells subscribers nothing about a history gap, not even "alive", and nothing more than the truth once it ends', async () => {
    const w = await started();
    const ten = Date.UTC(2026, 10, 20, 9, 10, 0);
    await w.run(ten);
    const recorded = HISTORY.signatures[1].signature;
    const fresh = { ...HISTORY.signatures[1], signature: `${recorded.slice(0, -4)}CCCC`, slot: 522019800 };
    w.both((c) => {
      c.signatures[CANARY.honeypot].unshift(fresh);
      c.transactions[fresh.signature] = { ...signedVariant(recorded), slot: 522019800 };
    });
    const signedAt = ten + 600000;
    assert.deepEqual((await w.run(signedAt)).events.map((e) => e.type), ['canary_signed']);
    // Ten minutes later the key is flooded: a gap that outlasts the signature's window.
    const flood = Array.from({ length: HISTORY_LIMIT }, (_, i) => ({ signature: `${'7'.repeat(60)}${String(i).padStart(4, 'A')}`, slot: 522020000 + i }));
    w.both((c) => c.signatures[CANARY.honeypot].unshift(...flood));
    const floodAt = signedAt + 600000;
    const flooded = await w.run(floodAt);
    assert.equal(flooded.state.status, 'signed');
    // The signature's window ends while the gap's still runs: the status is history_gap.
    const gap = await w.run(signedAt + WINDOW_MS + 60000, { minute: 1 });
    assert.equal(gap.state.status, 'history_gap');
    assert.deepEqual(gap.events, [], 'subscribers are not told "alive" while a signature is not ruled out');
    assert.equal(gap.state.posted_status, 'signed');
    assert.match(gap.admin[0].text, /^<b>Canary \(devnet\): not every transaction was read<\/b>/);
    const alive = await w.run(floodAt + WINDOW_MS + 60000, { minute: 1 });
    assert.equal(alive.state.status, 'alive');
    assert.deepEqual(alive.events.map((e) => e.type), ['canary_alive']);
  });

  it('tells subscribers when the bounty program is redeployed or its authority changes', async () => {
    const w = await started();
    const pd = w.primary.accounts.get(PROGRAM_DATA);
    w.setAccount(PROGRAM_DATA, () => patch(pd, 4, u64(522019690)), [w.primary]);
    const t = await w.run();
    assert.deepEqual(t.events.map((e) => e.type), ['canary_program_redeployed']);
    assert.deepEqual(t.direct, []);
    w.setAccount(PROGRAM_DATA, (a) => patch(a, 12, [0]), [w.primary]);
    const t2 = await w.run(MORNING + 60000);
    assert.deepEqual(t2.events.map((e) => [e.type, e.authority[1]]), [['canary_program_authority_changed', null]]);
  });

  it('tells the admin once after 5 failed reads in a row', async () => {
    const w = await started();
    w.primary.hook = RPC_ERRORS.server;
    let notices = 0;
    for (let i = 1; i <= READ_FAILURES_NOTICE + 2; i++) {
      const t = await w.run(MORNING + i * 60000);
      assert.deepEqual(t.events, []);
      notices += t.admin.length;
      if (i === READ_FAILURES_NOTICE) assert.match(t.admin[0].text, /The canary read failed 5 times in a row \(not read\); the last answer was HTTP 503\. Nothing was sent/);
    }
    assert.equal(notices, 1);
    w.primary.hook = null;
    const ok = await w.run(MORNING + 600000 + 60000);
    assert.equal(ok.state.read_failures, 0);
  });
});

describe('the daily channel line', () => {
  const NOON = Date.UTC(2026, 10, 20, 12, 0, 0);

  it('is posted silently once a day at 12:00 UTC while both providers read alive', async () => {
    const w = await started();
    const before = await w.run(NOON - 60000);
    assert.deepEqual(before.channel, []);
    const t = await w.run(NOON);
    assert.equal(t.channel.length, 1);
    assert.equal(t.channel[0].silent, true);
    assert.match(t.channel[0].text, /^<b>Canary status, 2026-11-20 UTC<\/b> \(devnet\)\nTripped flag: not set \(verified on-chain; two providers agree\)/);
    assert.match(t.channel[0].text, /Unaudited research on devnet\. https:\/\/qanary\.xyz\/bounty$/);
    assert.deepEqual(t.admin, []);
    assert.ok(w.confirm.calls.length >= 1, 'a two-source read');
    assert.deepEqual((await w.run(NOON + 60000)).channel, []);
    assert.equal((await w.run(NOON + 86400000)).channel.length, 1, 'the next day again');
  });

  it('is held, and the admin told, while the canary is not alive', async () => {
    const w = await started();
    w.setAccount(CANARY.honeypot, lamports(5));
    await w.run(NOON - 60000);
    const t = await w.run(NOON);
    assert.deepEqual(t.channel, []);
    assert.equal(t.admin.length, 1);
    assert.match(t.admin[0].text, /channel line held for 2026-11-20<\/b>\nWatch did not post today's status line to the channel, because the status is drained\./);
    assert.deepEqual((await w.run(NOON + 60000)).direct, [], 'once a day');
  });

  it('waits up to an hour for the second provider to agree, then is held', async () => {
    const w = await started();
    w.confirm.hook = RPC_ERRORS.server;
    assert.deepEqual((await w.run(NOON)).direct, []);
    assert.deepEqual((await w.run(NOON + 59 * 60000)).direct, []);
    const held = await w.run(NOON + 61 * 60000);
    assert.deepEqual(held.channel, []);
    assert.match(held.admin[0].text, /because the two providers did not agree on the status/);
  });

  it('is not posted without a channel', async () => {
    const w = await started({ channel: false });
    assert.deepEqual((await w.run(NOON)).direct, []);
  });

  it('is held without a second provider, and the admin told why', async () => {
    const w = await started({ key: false });
    const t = await w.run(NOON);
    assert.deepEqual(t.channel, []);
    assert.equal(t.admin.length, 1);
    assert.match(t.admin[0].text, /because there is no second provider to confirm the status \(HELIUS_API_KEY is not set\)\./);
    assert.deepEqual((await w.run(NOON + 60000)).direct, [], 'once a day');
  });

  const signatureLine = (t) => t.channel[0].text.split('\n').find((l) => l.startsWith('Last signature by the canary key'));

  it('says "none read in the last 24 h" as verified on-chain only after 24 h of history read without a break', async () => {
    const w = await started(); // the first history read, at 09:00, only set the cursor
    const today = await w.run(NOON);
    assert.equal(signatureLine(today), 'Last signature by the canary key: none read in the last 24 h (not identified)', 'three hours of history, not 24');
    const tomorrow = await w.run(NOON + 86400000);
    assert.equal(signatureLine(tomorrow), 'Last signature by the canary key: none read in the last 24 h (verified on-chain)');
  });

  it('says "not identified" while the history reads fail or a transaction is left unread', async () => {
    const failing = await started();
    failing.primary.hook = (method) => (method === 'getSignaturesForAddress' ? RPC_ERRORS.server() : null);
    for (let h = 0; h < 25; h++) await failing.run(MORNING + h * 3600000 + 540000, { minute: 0 });
    const day = await failing.run(NOON + 86400000);
    assert.equal(day.state.status, 'alive');
    assert.equal(signatureLine(day), 'Last signature by the canary key: none read in the last 24 h (not identified)');

    const unread = await started();
    await unread.run(NOON + 86400000 - 3600000, { minute: 0 });
    const ghost = { signature: '8'.repeat(84), slot: 522019950 };
    unread.both((c) => c.signatures[CANARY.honeypot].unshift(ghost));
    const t = await unread.run(NOON + 86400000);
    assert.equal(t.state.pending.length, 1);
    assert.equal(signatureLine(t), 'Last signature by the canary key: none read in the last 24 h (not identified)');
  });
});

describe('routing (spec section 10 with the founder\'s decision)', () => {
  it('never puts anything but the daily line in the channel, and keeps the subscribers\' and the admin\'s shares apart', async () => {
    const seen = { channel: [], subscribers: new Set(), admin: [] };
    const record = (t) => {
      seen.channel.push(...t.channel.map((r) => r.text));
      for (const e of t.events) seen.subscribers.add(e.type);
      seen.admin.push(...t.admin.map((r) => r.text.split('\n')[0]));
    };
    const noon = Date.UTC(2026, 10, 20, 12, 0, 0);
    const w = await started();
    record(await w.run(noon));
    w.setAccount(CANARY.honeypot, lamports(1));
    record(await w.run(noon + 60000));
    w.setAccount(CANARY.account, (a) => patch(a, 8, [1]));
    record(await w.run(noon + 120000));
    record(await w.run(noon + 86400000));
    assert.equal(seen.channel.length, 1);
    assert.match(seen.channel[0], /^<b>Canary status, 2026-11-20 UTC<\/b>/);
    assert.deepEqual([...seen.subscribers].sort(), ['canary_drained', 'canary_tripped']);
    assert.deepEqual(seen.admin, [
      '<b>Canary (devnet): the honeypot is below its recorded baseline</b>',
      '<b>Draft for the channel and X: canary tripped (devnet)</b>',
      '<b>Canary (devnet): channel line held for 2026-11-21</b>',
    ]);
  });
});

describe('the daily line while the providers disagree', () => {
  it('waits for the hour, then is held as unconfirmed, never naming the old status', async () => {
    const noon = Date.UTC(2026, 10, 20, 12, 0, 0);
    const w = await started();
    w.setAccount(CANARY.honeypot, lamports(7), [w.primary]);
    const first = await w.run(noon);
    assert.deepEqual(first.direct, []);
    const held = await w.run(noon + 61 * 60000);
    assert.deepEqual(held.channel, []);
    const notice = held.admin.find((r) => /channel line held/.test(r.text));
    assert.match(notice.text, /because the two providers did not agree on the status/);
  });
});
