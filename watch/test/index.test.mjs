// End to end: the Worker's fetch() and scheduled() against the D1 shim, the recorded public accounts behind fake
// RPC endpoints, and a fake Bot API. Nothing reaches the network; a shared meter counts every subrequest (D1 calls
// and fetches alike).

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { base58Encode } from '../../app/src/lib/authority/keys.mjs';
import { decodeProgramData } from '../../app/src/lib/authority/program.mjs';
import { fingerprint } from '../src/detectors.mjs';
import { FOLLOW_LIST } from '../src/followList.mjs';
import { createWorker, REGISTER_RETRY_MS } from '../src/index.mjs';
import { CANARY } from '../src/messages.mjs';
import * as store from '../src/store.mjs';
import { betaCode, webhookSecret } from '../src/telegram.mjs';
import { mint, patch, programData, splMultisig, squadsV4, systemAccount } from './helpers/accounts.mjs';
import { createD1 } from './helpers/d1-sqlite.mjs';
import { blockNetwork, createFakeFetch, createMeter, telegramErrors, telegramRoute } from './helpers/fake-fetch.mjs';
import { addressOf, createCluster, loadFixture, publicnodeLimit, recordedAccounts, RPC_ERRORS, rpcRoute } from './helpers/fake-rpc.mjs';
import { listedAccounts } from './helpers/follow.mjs';
import { BOT_USERNAME, message } from './helpers/updates.mjs';
import { ADMIN_CHAT, addr, addWatch, BOT_TOKEN } from './helpers/world.mjs';

blockNetwork();

const MAIN = 'mainnet-accounts.json';
const DEV = 'devnet-accounts.json';
const HISTORY = loadFixture('devnet-canary-history.json');
const PROGRAM = addressOf(MAIN, 'program_vault_authority');
const MULTISIG = addressOf(MAIN, 'squads_v4_multisig');
const WEBHOOK_URL = 'https://watch.example.test/telegram';
const CHANNEL = '@canary_test_channel';
const MIN = 60000;
const DAY = 86400000;
/** 09:01 UTC: minute % 10 === 1, so no canary history read and no 10-minute writes; before the daily channel hour. */
const T0 = Date.UTC(2026, 10, 20, 9, 1, 0);
const REGISTRATION = ['getMe', 'setWebhook', 'setMyCommands', 'setMyDescription', 'setMyShortDescription'];

const total = (spent) => Object.values(spent).reduce((s, n) => s + n, 0);

/**
 * A Worker with its env, a D1 shim, mainnet (the recorded accounts, behind Helius and both public RPCs), devnet
 * (the recorded canary, behind Helius devnet and the public RPC) and a Bot API that records what it is sent. publicnode
 * refuses calls of more than 10 accounts, as the real one does.
 * heliusHook(method, params) may return a reply for a mainnet Helius request (an error); telegram overrides Bot API
 * handlers.
 */
function world({ env = {}, helius = true, heliusHook = null, telegram = {} } = {}) {
  const meter = createMeter();
  const db = createD1({ meter });
  const accounts = recordedAccounts(MAIN);
  const mainnet = createCluster({ accounts, slot: Math.max(...[...accounts.values()].filter(Boolean).map((a) => a.slot)) + 10 });
  const heliusCalls = [];
  const devnetCluster = () => createCluster({ accounts: recordedAccounts(DEV), slot: 522019700, signatures: { [CANARY.honeypot]: structuredClone(HISTORY.signatures) }, transactions: structuredClone(HISTORY.transactions) });
  const devnet = devnetCluster();
  const devnetConfirm = devnetCluster();
  const sent = [];
  const handlers = {
    getMe: () => ({ id: 1234567890, is_bot: true, first_name: 'Watch', username: BOT_USERNAME }),
    setWebhook: () => true,
    setMyCommands: () => true,
    setMyDescription: () => true,
    setMyShortDescription: () => true,
    getWebhookInfo: () => ({ url: WEBHOOK_URL, has_custom_certificate: false, pending_update_count: 0, max_connections: 10, allowed_updates: ['message', 'my_chat_member'] }),
    getChatMember: () => ({ status: 'administrator', user: { id: 1 } }),
    sendMessage: (p) => {
      sent.push(p);
      return { message_id: sent.length, date: 0, chat: { id: p.chat_id }, text: p.text };
    },
    ...telegram,
  };
  const fetch = createFakeFetch(
    [
      telegramRoute(handlers),
      {
        match: (call) => call.url.startsWith('https://mainnet.helius-rpc.com/'),
        respond: (call) => {
          heliusCalls.push(call.json.method);
          return heliusHook?.(call.json.method, call.json.params) ?? mainnet.answer(call.json.method, call.json.params);
        },
      },
      { match: 'https://solana-rpc.publicnode.com', respond: ({ json }) => publicnodeLimit(json.method, json.params) ?? mainnet.answer(json.method, json.params) },
      rpcRoute('https://solana-mainnet.gateway.tatum.io', mainnet),
      rpcRoute(helius ? 'https://devnet.helius-rpc.com/' : 'https://rpc.magicblock.app/devnet', devnet),
      rpcRoute(helius ? 'https://rpc.magicblock.app/devnet' : 'https://devnet.helius-rpc.com/', devnetConfirm),
    ],
    { meter },
  );
  let clock = T0;
  let step = 0;
  const logs = [];
  const worker = createWorker({ fetch, clock: () => clock, log: (code, data) => logs.push({ code, ...data }) });
  // The Worker's clock moves on across I/O: `step` ms per Bot API call, and advance() for a slow RPC.
  let beforeSend = null;
  handlers.sendMessage = ((send) => async (p) => {
    clock += step;
    if (beforeSend) await beforeSend(p);
    return send(p);
  })(handlers.sendMessage);
  const w = {
    db,
    meter,
    mainnet,
    devnet,
    devnetConfirm,
    fetch,
    sent,
    logs,
    heliusCalls,
    env: { TELEGRAM_BOT_TOKEN: BOT_TOKEN, WEBHOOK_URL, ADMIN_CHAT_ID: String(ADMIN_CHAT), DB: db, ...(helius ? { HELIUS_API_KEY: 'test-key' } : {}), ...env },
    tick(at) {
      clock = at;
      return worker.scheduled({ scheduledTime: at, cron: '* * * * *' }, w.env, {});
    },
    /** Makes each Bot API send take `ms` of the Worker's clock. */
    slowSends(ms) {
      step = ms;
    },
    advance(ms) {
      clock += ms;
    },
    /** Runs `fn` before each Bot API send (null: none). */
    onSend(fn) {
      beforeSend = fn;
    },
    request(path, init = {}) {
      return worker.fetch(new Request(`https://watch.example.test${path}`, init), w.env, {});
    },
    /** Sends a command through the webhook as Telegram would; returns the reply in the response body. */
    async send(text, { at = clock, chatId = ADMIN_CHAT, chatType } = {}) {
      clock = at;
      const res = await w.request('/telegram', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': await webhookSecret(BOT_TOKEN) },
        body: JSON.stringify(message(text, { chatId, chatType })),
      });
      assert.equal(res.status, 200);
      const body = await res.text();
      return body ? JSON.parse(body) : null;
    },
    bot: (method) => fetch.calls.filter((c) => c.url.startsWith('https://api.telegram.org/bot') && c.url.endsWith(`/${method}`)),
    rpc: (origin) => fetch.calls.filter((c) => c.url.startsWith(origin)),
    meta: () => Object.fromEntries(db.peek('SELECT k, v FROM meta').map((r) => [r.k, r.v])),
    count: (table) => db.peek(`SELECT COUNT(*) AS n FROM ${table}`)[0].n,
  };
  return w;
}

/** A world where chat 501 watches the program and chat 502 its Squads multisig (whose vault 0 is the program's
 *  upgrade authority, so 501 follows the multisig through the program). */
async function watching(options) {
  const w = world(options);
  assert.match((await w.send('/open')).text, /^Watch is open/);
  assert.match((await w.send(`/watch ${PROGRAM}`, { chatId: 501 })).text, /^<b>Now watching<\/b> program/);
  assert.match((await w.send(`/watch ${MULTISIG}`, { chatId: 502 })).text, /^<b>Now watching<\/b> Squads v4 multisig/);
  assert.deepEqual(w.db.peek('SELECT from_subject, to_subject, role FROM follows'), [{ from_subject: PROGRAM, to_subject: MULTISIG, role: 'upgrade' }]);
  return w;
}

/** Changes the multisig's threshold on chain, at a later slot. */
function changeThreshold(w) {
  const ms = w.mainnet.accounts.get(MULTISIG);
  w.mainnet.accounts.set(MULTISIG, patch(ms, 72, [ms.bytes[72] === 1 ? 2 : 1, 0]));
  w.mainnet.slot += 5;
}

/** Inserts wallet subjects (head slice, unchanged on chain) straight into D1, with their accounts on mainnet. */
function addWallets(w, n, { at, label = 'wallet' }) {
  const insert = w.db.sqlite.prepare('INSERT INTO subjects (address, kind, poll_address, slice, bucket, fp, slot, misses, authority, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, ?)');
  const fp = fingerprint('wallet', systemAccount());
  w.db.sqlite.exec('BEGIN');
  for (let i = 0; i < n; i++) {
    const a = base58Encode(createHash('sha256').update(`${label} ${i}`).digest());
    w.mainnet.accounts.set(a, systemAccount());
    insert.run(a, 'wallet', a, 'head', i % 64, fp, w.mainnet.slot - 100, at);
  }
  w.db.sqlite.exec('COMMIT');
}

describe('fetch', () => {
  it('answers 503 on both routes, and the tick touches nothing, while a required secret or the D1 binding is missing', async () => {
    for (const name of ['TELEGRAM_BOT_TOKEN', 'WEBHOOK_URL', 'DB']) {
      const w = world({ env: { [name]: undefined } });
      assert.equal((await w.request('/health')).status, 503, name);
      assert.equal((await w.request('/telegram', { method: 'POST', body: '{}' })).status, 503, name);
      assert.deepEqual(await w.tick(T0), { status: 'not_configured' });
      assert.equal(w.meter.total, 0, `${name}: no D1 call and no fetch`);
      assert.deepEqual(w.logs, [{ code: 'not_configured', missing: [name] }]);
    }
  });

  it('answers 404 elsewhere and 405 for other methods on /health, and /health gives the latest tick', async () => {
    const w = world();
    assert.equal((await w.request('/')).status, 404);
    assert.equal((await w.request('/telegram/x', { method: 'POST' })).status, 404);
    assert.equal((await w.request('/health', { method: 'POST' })).status, 405);
    assert.deepEqual(await (await w.request('/health')).json(), { ok: true, lastTick: null });
    await w.tick(T0);
    const res = await w.request('/health');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await res.json(), { ok: true, lastTick: new Date(T0).toISOString() });
  });

  it('answers 401 to a wrong secret before any D1 access', async () => {
    const w = world();
    const res = await w.request('/telegram', { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'not-the-secret' }, body: JSON.stringify(message('/help')) });
    assert.equal(res.status, 401);
    assert.equal(w.meter.total, 0);
  });

  it('keeps /watch closed until a chat redeems the invite that /stats shows the admin', async () => {
    const w = world();
    await w.tick(T0);
    const stats = await w.send('/stats');
    const invite = `https://t.me/${BOT_USERNAME}?start=beta_${await betaCode(BOT_TOKEN)}`;
    assert.ok(stats.text.includes(`Invite: ${invite}`));
    assert.match((await w.send(`/watch ${PROGRAM}`, { chatId: 600 })).text, /^Watch is in a closed beta/);
    assert.match((await w.send(`/start beta_${await betaCode(BOT_TOKEN)}`, { chatId: 600 })).text, /^Invite accepted/);
    assert.match((await w.send(`/watch ${PROGRAM}`, { chatId: 600 })).text, /^<b>Now watching<\/b> program/);
  });
});

describe('ticks end to end', () => {
  it('tick 1 sends nothing, tick 2 sends one digest per watching chat (the follows recipient too), tick 3 sends nothing', async () => {
    const w = await watching();
    assert.equal(w.meta().rpc_credits, '4', "/watch counted its four Helius reads");
    const t1 = await w.tick(T0);
    assert.equal(t1.status, 'ok');
    assert.equal(t1.events, 0);
    assert.deepEqual(w.sent, []);

    changeThreshold(w);
    const t2 = await w.tick(T0 + MIN);
    assert.equal(t2.events, 1);
    assert.equal(t2.sent, 2);
    assert.deepEqual(w.sent.map((s) => s.chat_id).sort(), [501, 502]);
    const direct = w.sent.find((s) => s.chat_id === 502);
    const followed = w.sent.find((s) => s.chat_id === 501);
    assert.match(direct.text, /^<b>Squads multisig changed<\/b>\nMultisig: /);
    assert.doesNotMatch(direct.text, /You follow/);
    assert.ok(followed.text.includes(`You follow this multisig through program <code>${PROGRAM}</code>.`));
    assert.equal(direct.parse_mode, 'HTML');
    assert.equal(w.count('outbox'), 0, 'sent in the tick that found the change');

    const t3 = await w.tick(T0 + 2 * MIN);
    assert.equal(t3.events, 0);
    assert.equal(w.sent.length, 2);
  });

  it('an idle tick writes one row (the lease) and spends one D1 call plus one RPC call per slice and for the canary', async () => {
    const w = await watching();
    await w.tick(T0); // the canary learns its ProgramData address
    await w.tick(T0 + MIN); // and reads it
    const rows = w.db.rowsWritten;
    const before = w.meter.total;
    const t = await w.tick(T0 + 2 * MIN);
    assert.equal(w.db.rowsWritten - rows, 1);
    assert.deepEqual(t.spent, { d1: 1, rpc: 3 }, 'the canary, the ProgramData (head) and the multisig (full)');
    assert.equal(w.meter.total - before, 4);
  });

  it('counts the addresses of a kind it does not know in its summary and its log line, and reads the others', async () => {
    const w = await watching();
    const t1 = await w.tick(T0);
    assert.equal(t1.unknown, 0);
    // A row of a newer version, whose schema admits the kind; every bucket is due with a stride of 1.
    w.db.sqlite.exec('PRAGMA ignore_check_constraints = ON');
    w.db.sqlite.prepare("INSERT INTO subjects (address, kind, poll_address, slice, bucket, fp, slot, created_at) VALUES (?1, 'kind_of_a_newer_version', ?1, 'full', 0, 'x', 1, 0)").run(addr('row-of-a-newer-version'));
    w.db.sqlite.exec('PRAGMA ignore_check_constraints = OFF');
    changeThreshold(w);
    const t2 = await w.tick(T0 + MIN);
    assert.deepEqual([t2.status, t2.unknown, t2.events, t2.sent], ['ok', 1, 1, 2]);
    assert.equal(w.logs.at(-1).code, 'tick');
    assert.equal(w.logs.at(-1).unknown, 1);
  });

  it('an overlapping tick loses the lease and reads nothing', async () => {
    const w = await watching();
    const [a, b] = await Promise.all([w.tick(T0), w.tick(T0)]);
    assert.deepEqual([a.status, b.status].sort(), ['lease_lost', 'ok']);
    assert.deepEqual((a.status === 'lease_lost' ? a : b).spent, { d1: 1 });
    const late = await w.tick(T0 + 30000);
    assert.equal(late.status, 'lease_lost');
    assert.equal((await w.tick(T0 + MIN)).status, 'ok');
  });

  it('a tick that upgrades the schema leaves the waiting messages to the next tick, not to the one after a claim runs out', async () => {
    const w = world();
    await store.migrate(w.db, { to: 2 });
    await store.enqueue(w.db, [{ chatId: 9000, text: 'queued before the deploy' }], T0 - MIN);
    assert.equal((await w.tick(T0)).status, 'migrated');
    assert.deepEqual(w.db.peek('SELECT not_before FROM outbox'), [{ not_before: 0 }]);
    const t = await w.tick(T0 + MIN);
    assert.deepEqual([t.status, t.sent, w.sent.map((s) => s.text)], ['ok', 1, ['queued before the deploy']]);
  });

  it('stops sending at its deadline and leaves the rest to the next tick, each message sent once', async () => {
    const w = world();
    await store.migrate(w.db);
    await store.enqueue(w.db, Array.from({ length: 12 }, (_, i) => ({ chatId: 9000 + i, text: `queued ${i}` })), T0 - MIN);
    w.slowSends(5000);
    const t = await w.tick(T0);
    assert.equal(t.sent, 8, 'sends started at 0 to 35 s; none at 40 s');
    assert.equal(t.registered, null, 'no late job after the deadline');
    w.slowSends(0);
    await w.tick(T0 + MIN);
    const chats = w.sent.filter((s) => s.chat_id >= 9000).map((s) => s.chat_id);
    assert.equal(chats.length, 12);
    assert.equal(new Set(chats).size, 12, 'nothing sent twice');
  });

  it('a tick that overlaps a slow one does not send what the slow one claimed', async () => {
    const w = world();
    await store.migrate(w.db);
    await store.enqueue(w.db, Array.from({ length: 12 }, (_, i) => ({ chatId: 9100 + i, text: `queued ${i}` })), T0 - MIN);
    // Tick A's first send hangs until a whole tick B has run, B starting after A's lease ran out.
    let overlap = null;
    w.onSend(async () => {
      w.onSend(null);
      overlap = await w.tick(T0 + 60000);
    });
    const a = await w.tick(T0);
    assert.equal(overlap.status, 'ok', 'B took the expired lease');
    assert.equal(overlap.sent, 0, 'B found every due row claimed by A');
    assert.equal(a.sent, 1, 'A then saw its deadline pass, and released the rest');
    await w.tick(T0 + 2 * MIN);
    const chats = w.sent.filter((s) => s.chat_id >= 9100).map((s) => s.chat_id);
    assert.equal(chats.length, 12);
    assert.equal(new Set(chats).size, 12, 'nothing sent twice');
  });

  it('a tick whose reads run past its commit time commits nothing, and the next tick finds the change', async () => {
    let slowRpc = false;
    const w = await watching({ heliusHook: () => (slowRpc ? (w.advance(51000), null) : null) });
    await w.tick(T0);
    changeThreshold(w);
    slowRpc = true;
    const late = await w.tick(T0 + MIN);
    assert.equal(late.status, 'late');
    assert.deepEqual(w.sent, []);
    assert.equal(w.count('outbox'), 0);
    slowRpc = false;
    const next = await w.tick(T0 + 2 * MIN);
    assert.equal(next.events, 1);
    assert.deepEqual(w.sent.map((s) => s.chat_id).sort(), [501, 502]);
  });

  it('fans a change out to 100 chats a tick, commits it once, and lets a later change wait its turn', async () => {
    const w = await watching();
    await w.tick(T0);
    // 250 more chats watch the multisig; chat 9999 starts after the change and is not told of it.
    for (let chat = 1; chat <= 250; chat++) await addWatch(w.db, chat, MULTISIG, { now: T0, countAttempt: false });
    changeThreshold(w);
    const t1 = await w.tick(T0 + MIN);
    assert.equal(t1.events, 1);
    assert.equal(t1.queued, 100, 'chats 1 to 100');
    assert.deepEqual(w.db.peek('SELECT after_chat FROM fanout'), [{ after_chat: 100 }]);
    await addWatch(w.db, 9999, MULTISIG, { now: T0 + MIN + 1, countAttempt: false });
    changeThreshold(w); // a second change, while the first still has chats to reach
    const t2 = await w.tick(T0 + 2 * MIN);
    assert.equal(t2.events, 1, 'the first change is not found again; this is the second');
    assert.equal(t2.queued, 100, 'chats 101 to 200, for the first change');
    assert.equal(w.count('fanout'), 2);
    const t3 = await w.tick(T0 + 3 * MIN);
    assert.equal(t3.queued, 52, 'chats 201 to 250, 501 (through the program) and 502');
    assert.equal(w.count('fanout'), 1, 'the first change has reached every chat');
    await w.tick(T0 + 4 * MIN);
    await w.tick(T0 + 5 * MIN);
    await w.tick(T0 + 6 * MIN);
    assert.equal(w.count('fanout'), 0);
    const rows = w.db.peek('SELECT chat_id, COUNT(*) AS n FROM outbox GROUP BY chat_id');
    const queued = new Map(rows.map((r) => [r.chat_id, r.n]));
    for (const s of w.sent) queued.set(s.chat_id, (queued.get(s.chat_id) ?? 0) + 1);
    for (let chat = 1; chat <= 250; chat++) assert.equal(queued.get(chat), 2, `chat ${chat}: each change once`);
    assert.equal(queued.get(9999), 1, 'the second change alone');
    assert.equal(queued.get(501), 2);
    const texts501 = [...w.db.peek('SELECT text FROM outbox WHERE chat_id = 501').map((r) => r.text), ...w.sent.filter((s) => s.chat_id === 501).map((s) => s.text)];
    assert.equal(texts501.length, 2);
    for (const text of texts501) assert.ok(text.includes(`You follow this multisig through program <code>${PROGRAM}</code>.`));
  });

  it('drops the events of a waiting alert that it has no text for, and still sends the others and the alerts behind it', async () => {
    const w = await watching();
    await w.tick(T0);
    // What a newer version can leave behind when it is rolled back: an alert with chats still to reach.
    const strange = ['stake_pool_painted', 'canary_painted'].map((type) => ({ type, subject: PROGRAM, slot: 1 }));
    const closed = { type: 'program_closed', subject: PROGRAM, slot: 7, programData: null };
    await store.commitTick(w.db, { fanouts: [strange, [...strange, closed]].map((events) => ({ events: JSON.stringify(events), afterChat: null, createdAt: T0 })), now: T0 });
    changeThreshold(w);
    const before = w.meter.total;
    const t1 = await w.tick(T0 + MIN);
    assert.deepEqual([t1.status, t1.events, t1.unknownEvents, t1.queued, t1.sent], ['ok', 1, 2, 0, 0]);
    assert.equal(w.meter.total - before, total(t1.spent), 'no D1 call for an alert with nothing left to send');
    assert.equal(w.count('fanout'), 2, 'that alert is done; the change of this tick waits behind the second one');
    const t2 = await w.tick(T0 + 2 * MIN);
    assert.deepEqual([t2.status, t2.unknownEvents, w.sent.map((s) => [s.chat_id, s.text.split('\n')[0]])], ['ok', 2, [[501, '<b>Program closed</b>']]]);
    const t3 = await w.tick(T0 + 3 * MIN);
    assert.equal(t3.unknownEvents, 0);
    assert.deepEqual(w.sent.slice(1).map((s) => [s.chat_id, s.text.split('\n')[0]]).sort(), [[501, '<b>Squads multisig changed</b>'], [502, '<b>Squads multisig changed</b>']]);
    assert.equal(w.count('fanout'), 0);
  });

  it('drops the events of a waiting alert that hold a value it has no text for, and still sends the others and the alerts behind it', async () => {
    const w = await watching();
    await w.tick(T0);
    const strange = { type: 'upgrade_authority_changed', subject: PROGRAM, slot: 7, before: { address: addr('k1'), slot: 1 }, after: { address: addr('k2'), kind: 'a_kind_of_a_newer_version' } };
    const closed = { type: 'program_closed', subject: PROGRAM, slot: 7, programData: null };
    await store.commitTick(w.db, { fanouts: [[strange], [strange, closed]].map((events) => ({ events: JSON.stringify(events), afterChat: null, createdAt: T0 })), now: T0 });
    const t1 = await w.tick(T0 + MIN);
    assert.deepEqual([t1.status, t1.unknownEvents, t1.sent, w.count('fanout')], ['ok', 1, 0, 1]);
    const t2 = await w.tick(T0 + 2 * MIN);
    assert.deepEqual([t2.status, t2.unknownEvents, w.count('fanout')], ['ok', 1, 0]);
    assert.deepEqual(w.sent.map((s) => [s.chat_id, s.text.split('\n')[0]]), [[501, '<b>Program closed</b>']]);
    assert.ok(!w.sent[0].text.includes('Upgrade authority changed'));
  });

  it('a chat with a message waiting gets the new one after it, in order', async () => {
    const w = await watching();
    await w.tick(T0);
    await store.enqueue(w.db, [{ chatId: 502, text: 'older message', notBefore: T0 + 10 * MIN }], T0);
    changeThreshold(w);
    await w.tick(T0 + MIN);
    assert.deepEqual(w.sent.map((s) => s.chat_id), [501]);
    assert.equal(w.count('outbox'), 2);
    await w.tick(T0 + 10 * MIN);
    await w.tick(T0 + 11 * MIN);
    assert.deepEqual(w.sent.map((s) => [s.chat_id, s.text.split('\n')[0]]), [
      [501, '<b>Squads multisig changed</b>'],
      [502, 'older message'],
      [502, '<b>Squads multisig changed</b>'],
    ]);
  });

  it('a tick that fails records the error, rethrows, and leaves the change for the next tick', async () => {
    const w = await watching();
    await w.tick(T0);
    changeThreshold(w);
    w.db.failOn = (sql) => sql.startsWith('INSERT INTO outbox');
    await assert.rejects(w.tick(T0 + MIN), /injected failure/);
    w.db.failOn = null;
    assert.equal(w.meta().last_error, `${new Date(T0 + MIN).toISOString()} tick Error`);
    assert.deepEqual(w.logs.at(-1), { code: 'tick_failed', minute: Math.floor((T0 + MIN) / MIN), error: 'Error' });
    assert.deepEqual(w.sent, []);
    await w.tick(T0 + 2 * MIN);
    assert.deepEqual(w.sent.map((s) => s.chat_id).sort(), [501, 502]);
  });

  it('/pause stops ticks from reading and sending; /resume starts them again', async () => {
    const w = await watching();
    await w.send('/pause');
    const before = w.fetch.count;
    const t = await w.tick(T0);
    assert.equal(t.status, 'paused');
    assert.deepEqual(t.spent, { d1: 1 });
    assert.equal(w.fetch.count, before);
    await w.send('/resume');
    assert.equal((await w.tick(T0 + MIN)).status, 'ok');
    assert.ok(w.fetch.count > before);
  });

  it('runs retention once a UTC day, from 00:05', async () => {
    const w = world();
    const early = Date.UTC(2026, 10, 21, 0, 3, 0);
    assert.equal((await w.tick(early)).retention, false);
    assert.equal((await w.tick(early + 2 * MIN)).retention, true);
    assert.equal((await w.tick(early + 3 * MIN)).retention, false);
    assert.equal(w.meta().retention_day, String(store.dayOf(early)));
  });

  it('asks the admin for access with one message, and the approval reaches the chat', async () => {
    const w = world();
    await w.tick(T0);
    await w.send('/start request', { chatId: 600 });
    assert.equal((await w.tick(T0 + MIN)).sent, 1);
    assert.deepEqual([w.sent[0].chat_id, w.sent[0].text.split('\n')[0]], [ADMIN_CHAT, '<b>Request for access 1</b>']);
    await w.send('/approve_1');
    await w.tick(T0 + 2 * MIN);
    assert.deepEqual([w.sent[1].chat_id, w.sent[1].text.split('\n')[0]], [600, '<b>This chat has access to Qanary Watch</b>']);
    assert.match((await w.send(`/watch ${PROGRAM}`, { chatId: 600 })).text, /^<b>Now watching<\/b> program/);
  });

  it('sends the summary of a whole week on the Monday after it, once, without a sound, with the changes it alerted about', async () => {
    const w = await watching();
    await w.tick(T0);
    const monday = store.weekStart(store.weekOf(T0) + 1);
    changeThreshold(w);
    await w.tick(monday + MIN);
    assert.equal(w.sent.length, 2, 'the two alerts');
    assert.equal(w.db.peek("SELECT n FROM week_counts WHERE k = 'alerts'")[0].n, 2);
    const due = monday + 7 * DAY + 13 * 60 * MIN;
    assert.equal((await w.tick(due - MIN)).weekly, 0);
    assert.equal((await w.tick(due)).weekly, 2);
    assert.equal((await w.tick(due + MIN)).weekly, 0);
    const summaries = w.sent.slice(2);
    assert.deepEqual(summaries.map((s) => [s.chat_id, s.disable_notification]), [[501, true], [502, true]]);
    for (const s of summaries) assert.ok(s.text.includes(`<code>${MULTISIG}</code>: Squads multisig changed (verified on-chain)`), s.text);
  });

  it('posts the daily canary line to the channel silently, and nothing else there', async () => {
    const w = world({ env: { CANARY_CHANNEL: CHANNEL, CANARY_TOPIC: '7' } });
    const noon = Date.UTC(2026, 10, 20, 12, 1, 0);
    await w.tick(noon);
    await w.tick(noon + MIN);
    await w.tick(noon + 2 * MIN);
    const channel = w.sent.filter((s) => s.chat_id === CHANNEL);
    assert.equal(channel.length, 1);
    assert.equal(channel[0].disable_notification, true);
    assert.equal(channel[0].message_thread_id, 7, 'in the topic of CANARY_TOPIC');
    assert.match(channel[0].text, /^<b>Canary status, 2026-11-20 UTC<\/b> \(devnet\)\nTripped flag: not set \(verified on-chain; two providers agree\)/);
    assert.equal(w.sent.length, 1);
  });
});

describe('followed protocols end to end', () => {
  const addressesOf = (slug) => [...FOLLOW_LIST.protocols[slug].programs, ...FOLLOW_LIST.protocols[slug].pools];
  const bySize = Object.keys(FOLLOW_LIST.protocols).sort((a, b) => addressesOf(b).length - addressesOf(a).length);
  /** A world in which every listed address has an account. */
  async function listed(options) {
    const w = world(options);
    for (const [address, account] of listedAccounts(FOLLOW_LIST)) w.mainnet.accounts.set(address, account);
    return w;
  }
  /** The reply to a command, and its subrequests: D1 calls and fetches. */
  async function cost(w, text, opts) {
    const { d1, fetch } = w.meter;
    const { text: reply } = await w.send(text, opts);
    return { reply, spent: [w.meter.d1 - d1, w.meter.fetch - fetch] };
  }

  it('sends nothing for the follow itself, then one message for a change, also when two followed protocols share the address', async () => {
    const [one, two, program] = bySize.flatMap((a) => bySize.filter((b) => b > a).flatMap((b) => FOLLOW_LIST.protocols[a].programs.filter((p) => FOLLOW_LIST.protocols[b].programs.includes(p)).map((p) => [a, b, p])))[0];
    const [multisig, { signers }] = Object.entries(FOLLOW_LIST.multisigs).find(([, m]) => m.kind === 'squads_v4');
    const programDataAddress = FOLLOW_LIST.programData[program];
    const w = await listed();
    w.mainnet.accounts.set(programDataAddress, programData({ authority: signers[0], length: 200 }));
    await w.send('/open');
    for (const slug of [one, two]) assert.match((await w.send(`/follow ${slug}`, { chatId: 501 })).text, /^<b>Now following /);
    assert.match((await w.send(`/follow ${two}`, { chatId: 502 })).text, /^<b>Now following /);
    const unread = () => w.db.peek("SELECT COUNT(*) AS n FROM subjects WHERE slice = 'full' AND fp IS NULL")[0].n;
    assert.ok(unread() > 0, 'the multisigs are not read yet');

    const t1 = await w.tick(T0);
    assert.deepEqual([t1.events, w.sent.length, unread()], [0, 0, 0], 'the tick stores the state of the multisigs without a message');

    const account = w.mainnet.accounts.get(multisig);
    w.mainnet.accounts.set(multisig, patch(account, 72, [3, 0]));
    w.mainnet.slot += 5;
    assert.equal((await w.tick(T0 + MIN)).events, 1);
    assert.deepEqual(w.sent.map((s) => s.chat_id).sort(), [501, 502]);
    for (const { text } of w.sent) assert.match(text, /\nYou follow this multisig through (?:program|stake pool) <code>\w+<\/code>\.\nThat address is on (?:a list|\d lists) you follow\./);

    w.sent.length = 0;
    w.mainnet.accounts.set(programDataAddress, programData({ authority: addr('new-upgrade-key'), length: 200 }));
    w.mainnet.slot += 5;
    assert.equal((await w.tick(T0 + 2 * MIN)).events, 1);
    const line = (chatId) => w.sent.filter((s) => s.chat_id === chatId).map((s) => s.text.split('\n').filter((l) => l.startsWith('This address is on ')));
    assert.deepEqual(line(501), [['This address is on 2 lists you follow.']], 'one message');
    assert.deepEqual(line(502), [['This address is on a list you follow.']]);

    w.sent.length = 0;
    await w.tick(T0 + 3 * MIN);
    assert.deepEqual(w.sent, []);
  });

  it('follows the key tracker: quiet at the start, then one alert for a new signer, and a notice for the admin when no Ed25519 key signs for it', async () => {
    const w = await listed();
    await w.send('/open');
    const { reply, spent } = await cost(w, '/follow key-tracker', { chatId: 501 });
    const { multisigs } = FOLLOW_LIST.tracker;
    assert.match(reply, new RegExp(`\\nThis chat follows ${multisigs.length} of 100 addresses\\.\\n`));
    assert.equal(spent[1], 0, 'nothing is read');
    const t1 = await w.tick(T0);
    assert.deepEqual([t1.events, w.sent.length, w.db.peek('SELECT COUNT(*) AS n FROM subjects WHERE fp IS NULL')[0].n], [0, 0, 0]);

    const v4 = multisigs.filter((a) => FOLLOW_LIST.multisigs[a].kind === 'squads_v4');
    const members = ['listed-member-1', 'listed-member-2', 'listed-member-3'].map((m) => ({ key: addr(m), mask: 7 }));
    const grown = (...keys) => squadsV4({ createKey: addr('listed-create-key'), threshold: 2, members: [...members, ...keys.map((key) => ({ key, mask: 7 }))] });
    const strange = addr('strange-signer', 'pda');
    const second = addr('second-signer', 'pda');
    w.mainnet.accounts.set(strange, null).set(second, null).set(v4[0], grown(strange, second)).set(v4[1], grown(addr('plain-signer')));
    w.mainnet.slot += 5;
    assert.equal((await w.tick(T0 + MIN)).events, 2);
    const to = (chat) => w.sent.filter((s) => s.chat_id === chat).map((s) => s.text);
    assert.equal(to(501).length, 1, 'one message for both multisigs');
    const [odd, plain] = [v4[0], v4[1]].map((a) => to(501)[0].split('<b>Squads multisig changed</b>').find((part) => part.includes(`Multisig: <code>${a}</code>`)));
    assert.match(odd, new RegExp(`\\nWhat signs for <code>${strange}</code>, <code>${second}</code> is not identified\\. No Ed25519 key signs for them directly: `));
    assert.match(odd, /\nThis address is on a list you follow\.\n/);
    assert.match(plain, /\nAdded: <code>\w+<\/code>, one Ed25519 key; /);
    assert.doesNotMatch(plain, /not identified/);
    assert.equal(to(ADMIN_CHAT).length, 1, 'one notice for both, and an Ed25519 key needs no look');
    assert.match(to(ADMIN_CHAT)[0], /\n1 more new member that no Ed25519 key signs for directly /);
    assert.match(to(ADMIN_CHAT)[0], new RegExp(`^<b>A multisig got a signer to look at</b>\\nMultisig <code>${v4[0]}</code>\\nAdded: <code>${strange}</code>`));

    w.sent.length = 0;
    await w.tick(T0 + 2 * MIN);
    assert.deepEqual(w.sent, [], 'said once');
  });

  it('names the listed multisig that an authority moves to, also when nothing reads it yet, and /follow sent again follows it', async () => {
    const slug = bySize.at(-1);
    const [program] = FOLLOW_LIST.protocols[slug].programs;
    const w = await listed();
    await w.send('/open');
    await w.send(`/follow ${slug}`, { chatId: 501 });
    await w.tick(T0);
    const reads = (address) => w.db.peek('SELECT COUNT(*) AS n FROM subjects WHERE address = ?1', address)[0].n === 1;
    const [multisig, { signers }] = Object.entries(FOLLOW_LIST.multisigs).find(([address, m]) => m.kind === 'squads_v4' && !reads(address));
    w.mainnet.accounts.set(FOLLOW_LIST.programData[program], programData({ authority: signers[0], length: 200 }));
    w.mainnet.slot += 5;
    await w.tick(T0 + MIN);
    assert.equal(w.sent.length, 1);
    assert.match(w.sent[0].text, new RegExp(`Squads v4 vault 0 of <code>${multisig}</code> .*\\nWatch does not follow <code>${multisig}</code> now\\.`));
    assert.equal(reads(multisig), false);
    await w.send(`/follow ${slug}`, { chatId: 501 });
    assert.equal(reads(multisig), true);
    assert.match((await w.send(`/list ${slug}`, { chatId: 501 })).text, new RegExp(`^Squads v4 multisig <code>${multisig}</code> through <code>${program}</code>: not read$`, 'm'));
  });

  it('spends 5 subrequests on a follow of the longest list, 6 in a group, one less without a Helius key, and 2 on /unfollow', async () => {
    const w = await listed();
    await w.send('/open');
    const [largest] = bySize;
    const follow = await cost(w, `/follow ${largest}`, { chatId: 501 });
    assert.ok(follow.reply.includes(`\nThis chat follows ${addressesOf(largest).length} of 100 addresses.\n`));
    assert.deepEqual(follow.spent, [4, 1]);
    const inGroup = { chatId: -501, chatType: 'supergroup' };
    assert.deepEqual((await cost(w, `/follow ${largest}`, inGroup)).spent, [4, 2]);
    assert.deepEqual((await cost(w, `/unfollow ${largest}`, { chatId: 501 })).spent, [2, 0]);
    const keyless = await listed({ helius: false });
    await keyless.send('/open');
    assert.deepEqual((await cost(keyless, `/follow ${largest}`, { chatId: 501 })).spent, [3, 1], 'no credits to count');
  });

  it('spends 12 of the 45 at most: the schema is behind, Helius fails, the chat is a group, and a second read of a missing account fails once', async () => {
    const w = await listed({ heliusHook: () => RPC_ERRORS.server() });
    const { answer } = w.mainnet;
    let replies = 0;
    w.mainnet.answer = (method, params) => {
      const n = ++replies;
      if (n === 2) return RPC_ERRORS.server();
      const reply = answer(method, params);
      // The programs come before their ProgramData accounts.
      if (n === 1) reply.json.result.value[FOLLOW_LIST.protocols[bySize[0]].programs.length] = null;
      return reply;
    };
    await store.migrate(w.db, { to: store.SCHEMA_VERSION - 1 });
    await store.setMeta(w.db, { open: '1' });
    const worst = await cost(w, `/follow ${bySize[0]}`, { chatId: -501, chatType: 'supergroup' });
    assert.match(worst.reply, /^<b>Now following /);
    assert.deepEqual(worst.spent, [7, 5], 'the two reads have two fallbacks between them');
  });
});

describe('the subrequest budget', () => {
  it('stays within 45 when everything falls due in one tick', async () => {
    const at = Date.UTC(2026, 10, 20, 9, 10, 0); // minute % 10 === 0: canary history, 10-minute writes
    let heliusFailures = 2;
    const w = world({ heliusHook: (method) => (method === 'getMultipleAccounts' && heliusFailures-- > 0 ? RPC_ERRORS.server() : null) });
    await store.migrate(w.db);
    // 700 unchanged wallets, and a mint and a program whose authorities change: 8 head calls.
    addWallets(w, 700, { at });
    const oldKey = addr('busy-old-key');
    const tokenMultisig = addr('busy-token-multisig');
    const newPda = addr('busy-new-pda', 'pda');
    const busyMint = addr('busy-mint');
    const busyProgram = addr('busy-program');
    const busyProgramData = addr('busy-programdata', 'pda');
    const slot = w.mainnet.slot - 100;
    w.mainnet.accounts.set(busyMint, mint({ mintAuthority: tokenMultisig }));
    w.mainnet.accounts.set(tokenMultisig, splMultisig({ m: 2, signers: [addr('busy-signer-1'), addr('busy-signer-2'), addr('busy-signer-3')] }));
    w.mainnet.accounts.set(busyProgramData, programData({ authority: newPda }));
    await addWatch(w.db, 7001, busyMint, { now: at, row: { kind: 'mint', poll_address: busyMint, slice: 'head', fp: fingerprint('mint', mint({ mintAuthority: oldKey })), slot, authority: null, bucket: 5 } });
    await addWatch(w.db, 7002, busyProgram, { now: at, row: { kind: 'program', poll_address: busyProgramData, slice: 'head', fp: fingerprint('program', programData({ authority: oldKey })), slot, authority: oldKey, bucket: 9 } });
    await addWatch(w.db, 7003, 'canary', { now: at, countAttempt: false });
    // 15 chats with a message waiting.
    await store.enqueue(w.db, Array.from({ length: 15 }, (_, i) => ({ chatId: 8000 + i, text: `queued ${i}` })), at - MIN);
    // The canary as an earlier tick left it, and a honeypot now below its baseline on both providers.
    const programDataAddress = addressOf(DEV, 'bounty_program_data');
    const pd = decodeProgramData(w.devnet.accounts.get(programDataAddress).bytes);
    await store.setMeta(w.db, {
      weekly_from: '1',
      canary: { status: 'alive', posted_status: 'alive', admin_status: 'alive', pending: [], missing_strikes: 0, read_failures: 0, unconfirmed: 0, unconfirmed_notified: false, program_data: programDataAddress, pd_slot: String(pd.deploySlot), pd_authority: pd.authority, history_started: true, sig_cursor: HISTORY.signatures.at(-1).signature, slot: 522019000 },
    });
    for (const c of [w.devnet, w.devnetConfirm]) c.accounts.set(CANARY.honeypot, { ...c.accounts.get(CANARY.honeypot), lamports: 299990000 });

    const before = w.meter.total;
    const t = await w.tick(at);
    const used = w.meter.total - before;
    assert.equal(t.status, 'ok');
    assert.equal(t.overdraft, 0);
    assert.ok(used <= 45, `${used} subrequests`);
    assert.equal(used, total(t.spent), 'every subrequest came out of the budget');
    assert.equal(t.calls, 8);
    assert.equal(t.canary, 'drained');
    assert.equal(t.sent, 12);
    assert.equal(t.retention, true);
    assert.equal(t.registered, true);
    assert.equal(t.weekly, 0, 'the weekly summaries wait for a tick with room left');
    assert.ok(t.events >= 3, 'the mint, the program and the canary');
    assert.equal(w.db.peek('SELECT authority FROM subjects WHERE address = ?1', busyProgram)[0].authority, newPda, 'the changes were committed, not deferred');
  });

  it('keeps to 45 when MAX_POLL_CALLS asks for more than the budget holds', async () => {
    const w = world({ env: { MAX_POLL_CALLS: '40' } });
    await store.migrate(w.db);
    addWallets(w, 3000, { at: T0 });
    await store.enqueue(w.db, Array.from({ length: 15 }, (_, i) => ({ chatId: 8000 + i, text: `queued ${i}` })), T0 - MIN);
    const before = w.meter.total;
    const t = await w.tick(T0);
    const used = w.meter.total - before;
    assert.equal(t.overdraft, 0);
    assert.ok(used <= 45, `${used} subrequests`);
    assert.equal(used, total(t.spent));
    assert.ok(t.calls >= 20 && t.calls <= 28, `${t.calls} poll calls`);
    assert.equal(t.sent, 12, 'the poll left room for the sends');
  });
});

describe('self-registration and the daily webhook check', () => {
  it('registers once, again when WEBHOOK_URL changes, and keeps the bot username', async () => {
    const w = world();
    const t = await w.tick(T0);
    assert.equal(t.registered, true);
    assert.deepEqual(REGISTRATION.map((m) => w.bot(m).length), [1, 1, 1, 1, 1]);
    assert.deepEqual(w.bot('setWebhook')[0].json, { url: WEBHOOK_URL, secret_token: await webhookSecret(BOT_TOKEN), allowed_updates: ['message', 'my_chat_member'], max_connections: 10 });
    assert.equal(w.bot('setMyCommands')[0].json.commands[0].command, 'watch');
    assert.equal(w.meta().bot_username, BOT_USERNAME);
    assert.match(w.meta().webhook_fp, /^[0-9a-f]{32}$/);

    await w.tick(T0 + MIN);
    assert.equal(w.bot('getMe').length, 1, 'nothing changed: no second registration');
    assert.equal(w.bot('getWebhookInfo').length, 0, "the registration counts as today's check");

    w.env.WEBHOOK_URL = 'https://watch-2.example.test/telegram';
    await w.tick(T0 + 2 * MIN);
    assert.equal(w.bot('setWebhook').length, 2);
    assert.equal(w.bot('setWebhook')[1].json.url, 'https://watch-2.example.test/telegram');
    await w.tick(T0 + 3 * MIN);
    assert.equal(w.bot('setWebhook').length, 2);
    assert.ok(!JSON.stringify(w.logs).includes(BOT_TOKEN), 'the logs never hold the token');
  });

  it('waits 15 minutes after a failed registration', async () => {
    let fail = true;
    const w = world({ telegram: { setMyDescription: () => (fail ? telegramErrors.badRequest('description is too long') : true) } });
    const t = await w.tick(T0);
    assert.equal(t.registered, false);
    assert.equal(w.meta().last_error, `${new Date(T0).toISOString()} register setMyDescription 400`);
    assert.equal(w.meta().register_retry_at, String(T0 + REGISTER_RETRY_MS));
    await w.tick(T0 + MIN);
    assert.equal(w.bot('getMe').length, 1);
    fail = false;
    const later = await w.tick(T0 + REGISTER_RETRY_MS);
    assert.equal(later.registered, true);
    assert.equal(w.bot('getMe').length, 2);
  });

  it('checks the webhook once a day, registers again when it drifted and tells the admin', async () => {
    let url = WEBHOOK_URL;
    const nextDay = T0 + DAY;
    const w = world({
      telegram: {
        getWebhookInfo: () => ({ url, pending_update_count: 2, max_connections: 10, allowed_updates: ['message', 'my_chat_member'], last_error_date: Math.floor(nextDay / 1000) - 600, last_error_message: 'Wrong response from the webhook: 503 Service Unavailable' }),
      },
    });
    await w.tick(T0);
    url = 'https://elsewhere.example.test/hook';
    const t = await w.tick(nextDay);
    assert.equal(t.checked, true);
    assert.equal(t.registered, true);
    assert.equal(w.bot('getWebhookInfo').length, 1);
    assert.equal(w.bot('setWebhook').length, 2);
    await w.tick(nextDay + MIN);
    await w.tick(nextDay + 2 * MIN);
    const admin = w.sent.filter((s) => s.chat_id === ADMIN_CHAT).map((s) => s.text.split('\n')[0]);
    assert.deepEqual(admin, ['<b>Telegram webhook registered again</b>', '<b>Telegram reports webhook delivery errors</b>']);
    assert.equal(w.bot('getWebhookInfo').length, 1, 'once a day');
  });
});

describe('RPC endpoints and Helius credits', () => {
  it('without a Helius key, reads the public RPCs and doubles the stride', async () => {
    const w = await watching({ helius: false });
    const t = await w.tick(T0);
    assert.equal(t.mode, 'public');
    assert.deepEqual(w.heliusCalls, []);
    assert.ok(w.rpc('https://solana-mainnet.gateway.tatum.io').length >= 3);
    assert.equal(w.meta().rpc_mode, 'public');
    assert.equal(w.meta().stride, '2');
    assert.equal(w.meta().rpc_credits ?? '0', '0');
    assert.equal(w.rpc('https://devnet.helius-rpc.com/').length, 0);
  });

  it('reads every address due, in full batches, while Helius fails and without a key', async () => {
    for (const options of [{ heliusHook: () => RPC_ERRORS.server() }, { helius: false }]) {
      const w = world(options);
      await store.migrate(w.db);
      addWallets(w, 180, { at: T0 });
      const t = await w.tick(T0);
      assert.deepEqual([t.subjects, t.calls], [180, 2], 'a call of 100 addresses and one of 80');
      assert.equal(new Set(w.rpc('https://solana-mainnet.gateway.tatum.io').flatMap((c) => c.json.params[0])).size, 180);
      assert.equal(w.rpc('https://solana-rpc.publicnode.com').length, 0);
    }
  });

  it('leaves Helius for an hour after a 429, tells the admin once and doubles the stride', async () => {
    const w = await watching({ heliusHook: (method) => (method === 'getMultipleAccounts' ? RPC_ERRORS.rateLimited() : null) });
    const t = await w.tick(T0);
    assert.equal(t.mode, 'public');
    assert.equal(w.meta().backoff_until, String(T0 + 3600000));
    assert.equal(w.meta().stride, '2');
    const notices = w.sent.filter((s) => s.chat_id === ADMIN_CHAT);
    assert.equal(notices.length, 1);
    assert.match(notices[0].text, /^<b>Helius rate limit<\/b>/);
    const helius = w.heliusCalls.length;
    await w.tick(T0 + MIN);
    await w.tick(T0 + 2 * MIN);
    assert.equal(w.heliusCalls.length, helius, 'no Helius read during the backoff');
    assert.equal(w.sent.filter((s) => s.chat_id === ADMIN_CHAT).length, 1);
  });

  it('counts Helius credits as spent when a tick writes, and ten times an idle tick on every 10th minute', async () => {
    const w = await watching();
    const credits = async (at) => {
      await w.tick(at);
      return Number(w.meta().rpc_credits);
    };
    assert.equal(Number(w.meta().rpc_credits), 4);
    assert.equal(await credits(T0), 7, '09:01 writes (registration, canary): its 2 poll calls and the canary read');
    assert.equal(await credits(T0 + MIN), 10, '09:02 writes (the canary reads its ProgramData)');
    assert.equal(await credits(T0 + 2 * MIN), 10, '09:03 is idle: counted later');
    assert.equal(await credits(T0 + 9 * MIN), 50, '09:10: ten times its 4 calls (2 polls, the canary and its history)');
  });
});
