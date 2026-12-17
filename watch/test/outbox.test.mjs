import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAX_MESSAGE } from '../src/messages.mjs';
import { fanOut, flush } from '../src/outbox.mjs';
import * as store from '../src/store.mjs';
import { createApi } from '../src/telegram.mjs';
import { blockNetwork, createFakeFetch, telegramErrors, telegramRoute } from './helpers/fake-fetch.mjs';
import { A, EVENTS } from './helpers/samples.mjs';
import { addr, addWatch, fakeApi, freshDb, testBudget, testConfig } from './helpers/world.mjs';

blockNetwork();

const NOW = Date.UTC(2026, 10, 20, 12, 0, 0);
const row = (id, chatId, extra = {}) => ({ id, chat_id: chatId, text: `message ${id}`, silent: 0, attempts: 0, created_at: NOW - 1000, ...extra });

describe('fanOut', () => {
  const redeploy = EVENTS.redeployed[0];
  const squads = EVENTS.squadsChanged[0];

  it('makes one digest per chat, with the follows line for chats that follow through a program', () => {
    const rows = fanOut(
      [redeploy, squads],
      [
        { chatId: 1, subject: A.program },
        { chatId: 2, subject: A.program },
        { chatId: 2, subject: A.multisig },
        { chatId: 3, subject: A.multisig, via: A.program },
      ],
    );
    assert.deepEqual(rows.map((r) => r.chatId), [1, 2, 3]);
    assert.match(rows[0].text, /^<b>Program redeployed<\/b>/);
    assert.doesNotMatch(rows[0].text, /Squads/);
    assert.match(rows[1].text, /<b>Program redeployed<\/b>[\s\S]*\n\n<b>Squads multisig changed<\/b>/);
    assert.doesNotMatch(rows[1].text, /You follow/);
    assert.match(rows[2].text, new RegExp(`You follow this multisig through program <code>${A.program}</code>\\.`));
    for (const r of rows) assert.equal(r.silent, false);
  });

  it('says each chat on how many followed lists the address is, once for an event', () => {
    const texts = fanOut([redeploy, squads], [
      { chatId: 1, subject: A.program, lists: 1 },
      { chatId: 2, subject: A.program, lists: 2 },
      { chatId: 3, subject: A.program },
      { chatId: 4, subject: A.multisig, via: A.program, lists: 1 },
      { chatId: 5, subject: A.multisig, via: A.program },
    ]).map((r) => r.text.split('\n').filter((l) => l.includes('address is on')));
    assert.deepEqual(texts, [
      ['This address is on the list of a protocol you follow.'],
      ['This address is on the lists of 2 protocols you follow.'],
      [],
      ['That address is on the list of a protocol you follow.'],
      [],
    ]);
  });

  it('splits a long digest into several messages, each within the limit', () => {
    const subjects = Array.from({ length: 40 }, (_, i) => addr(`many-${i}`));
    const events = subjects.map((s) => ({ ...redeploy, subject: s }));
    const rows = fanOut(events, subjects.map((s) => ({ chatId: 7, subject: s })));
    assert.ok(rows.length > 1);
    for (const r of rows) {
      assert.equal(r.chatId, 7);
      assert.ok(r.text.length <= MAX_MESSAGE);
    }
    for (const s of subjects) assert.equal(rows.filter((r) => r.text.includes(`Scan: https://qanary.xyz/#a=${s}`)).length, 1);
  });

  it('leaves out an event it has no text for when the caller collects those, and throws otherwise', () => {
    const strange = { ...EVENTS.upgradeToVault[0], after: { address: A.program, kind: 'a_kind_of_a_newer_version' } };
    const watchers = [{ chatId: 1, subject: strange.subject }, { chatId: 2, subject: strange.subject }, { chatId: 2, subject: A.multisig }];
    const unknown = new Set();
    const rows = fanOut([strange, squads], watchers, { unknown });
    assert.deepEqual(rows.map((r) => [r.chatId, r.text.split('\n')[0]]), [[2, '<b>Squads multisig changed</b>']]);
    assert.deepEqual([...unknown], [strange]);
    assert.throws(() => fanOut([strange, squads], watchers), TypeError);
  });

  it('sends nothing for events nobody watches', () => {
    assert.deepEqual(fanOut([redeploy], [{ chatId: 1, subject: A.mint }]), []);
  });
});

describe('flush', () => {
  it('sends at most 12 a tick, one per chat, in order, with HTML and silent flags', async () => {
    const api = fakeApi();
    const rows = [row(1, 10), row(2, 10), ...Array.from({ length: 14 }, (_, i) => row(3 + i, 20 + i, { silent: i === 0 ? 1 : 0 }))];
    const result = await flush(rows, api, testBudget(), { now: NOW });
    assert.equal(api.calls.length, 12);
    assert.deepEqual(result.sent, [1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    assert.deepEqual(api.calls.map((c) => c.params.chat_id), [10, ...Array.from({ length: 11 }, (_, i) => 20 + i)]);
    assert.deepEqual(api.calls[1].params, { chat_id: 20, text: 'message 3', parse_mode: 'HTML', link_preview_options: { is_disabled: true }, disable_notification: true });
    assert.equal('disable_notification' in api.calls[0].params, false);
  });

  it('sends into the topic of a chat, and without one when the topic is gone or closed', async () => {
    const topics = { '@group': 7, [-1001]: 12, [-1002]: 5 };
    const topicOf = (chatId) => topics[chatId] ?? null;
    const api = fakeApi({ sendMessage: (p) => (p.chat_id === -1002 && 'message_thread_id' in p ? { ok: false, status: 400, error: '400', noTopic: true } : { ok: true }) });
    const result = await flush([row(1, '@group', { silent: 1 }), row(2, -1001), row(3, -1002), row(4, 42)], api, testBudget(), { now: NOW, topicOf });
    assert.deepEqual(api.calls.map((c) => [c.params.chat_id, c.params.message_thread_id ?? null]), [['@group', 7], [-1001, 12], [-1002, 5], [-1002, null], [42, null]]);
    assert.equal(api.calls[0].params.disable_notification, true);
    assert.equal(api.calls[3].params.text, 'message 3');
    assert.deepEqual(result.sent, [1, 2, 3, 4]);
    assert.deepEqual(result.retry, []);
  });

  it('tries a message again later when the budget has no send left for the one without a topic', async () => {
    const api = fakeApi({ sendMessage: () => ({ ok: false, status: 400, error: '400', noTopic: true }) });
    const result = await flush([row(1, -1001)], api, testBudget(1), { now: NOW, topicOf: () => 12 });
    assert.equal(api.calls.length, 1);
    assert.deepEqual(result.retry, [{ id: 1, notBefore: NOW + 60000, count: true }]);
  });

  it('stops for the tick on 429 and reschedules the row after retry_after, without counting an attempt', async () => {
    const api = fakeApi({ sendMessage: (_, n) => (n === 2 ? { ok: false, status: 429, retryAfter: 30 } : { ok: true }) });
    const result = await flush([row(1, 1), row(2, 2), row(3, 3)], api, testBudget(), { now: NOW });
    assert.equal(api.calls.length, 2);
    assert.deepEqual(result.sent, [1]);
    assert.deepEqual(result.retry, [{ id: 2, notBefore: NOW + 30000, count: false }]);
  });

  it('drops the data of chats that blocked or removed the bot, and moves migrated groups', async () => {
    const replies = { 1: { ok: false, status: 403, gone: true }, 2: { ok: false, status: 400, gone: true }, 3: { ok: false, status: 400, migrateTo: -1009 } };
    const api = fakeApi({ sendMessage: (p) => replies[p.chat_id] ?? { ok: true } });
    const result = await flush([row(1, 1), row(2, 2), row(3, 3), row(4, 4)], api, testBudget(), { now: NOW });
    assert.deepEqual(result.dropChats, [1, 2]);
    assert.deepEqual(result.moveChats, [{ from: 3, to: -1009 }]);
    assert.deepEqual(result.sent, [4]);
  });

  it('backs off other errors by attempt: 1, 2, 4, 8, then 16 minutes', async () => {
    const api = fakeApi({ sendMessage: () => ({ ok: false, status: 400, error: '400' }) });
    const result = await flush([0, 1, 2, 3, 4, 7].map((attempts, i) => row(i + 1, i + 1, { attempts })), api, testBudget(), { now: NOW });
    assert.deepEqual(
      result.retry.map((r) => [(r.notBefore - NOW) / 60000, r.count]),
      [
        [1, true],
        [2, true],
        [4, true],
        [8, true],
        [16, true],
        [16, true],
      ],
    );
  });

  it('stops when the subrequest budget is spent, and drops rows older than 24 h unsent', async () => {
    const api = fakeApi();
    const budget = testBudget(2);
    const result = await flush([row(1, 1, { created_at: NOW - 86400001 }), row(2, 2), row(3, 3), row(4, 4)], api, budget, { now: NOW });
    assert.deepEqual(result.dropped, [1]);
    assert.deepEqual(result.sent, [2, 3]);
    assert.deepEqual(result.release, [4], 'the row it did not try is released for the next tick');
    assert.equal(api.calls.length, 2);
  });

  it('starts no send once the deadline has passed, and releases what it did not try', async () => {
    let t = 0;
    const api = fakeApi({
      sendMessage: () => {
        t += 15000;
        return { ok: true };
      },
    });
    const result = await flush([row(1, 1), row(2, 2), row(3, 3), row(4, 4)], api, testBudget(), { now: NOW, clock: () => t, deadline: 40000 });
    assert.deepEqual(result.sent, [1, 2, 3], 'sends at 0, 15 and 30 s; none at 45 s');
    assert.deepEqual(result.release, [4]);
  });
});

describe('outbox through D1 and the Bot API', () => {
  it('sends due rows, deletes sent ones, keeps a 429 row for later and deletes a blocked chat', async () => {
    const db = await freshDb();
    const config = testConfig(db);
    await addWatch(db, 30, A.program, { now: NOW, row: { kind: 'program', poll_address: A.programData, slice: 'head', fp: 'x', slot: 1, authority: null } });
    await store.enqueue(
      db,
      [
        { chatId: 10, text: 'to 10' },
        { chatId: 10, text: 'to 10, later' },
        { chatId: 20, text: 'to 20' },
        { chatId: 30, text: 'to 30' },
      ],
      NOW - 5000,
    );
    let floods = 1;
    const fetch = createFakeFetch([
      telegramRoute({
        sendMessage: (p) => (p.chat_id === 20 && floods-- > 0 ? telegramErrors.tooMany(9) : p.chat_id === 30 ? telegramErrors.blocked() : { message_id: 1 }),
      }),
    ]);
    const { outboxDue } = await store.beginTick(db, { now: NOW, buckets: [] });
    assert.deepEqual(outboxDue.map((r) => r.text), ['to 10', 'to 20', 'to 30']);
    const result = await flush(outboxDue, createApi(config, undefined, { fetch }), testBudget(), { now: NOW });
    await store.ackOutbox(db, result);
    assert.equal(fetch.count, 2, '429 stops the tick before chat 30');
    assert.deepEqual(db.peek('SELECT chat_id, text, not_before, attempts FROM outbox ORDER BY id'), [
      { chat_id: 10, text: 'to 10, later', not_before: 0, attempts: 0 },
      { chat_id: 20, text: 'to 20', not_before: NOW + 9000, attempts: 0 },
      { chat_id: 30, text: 'to 30', not_before: 0, attempts: 0 },
    ]);

    const next = await store.beginTick(db, { now: NOW + 60000, buckets: [] });
    assert.deepEqual(next.outboxDue.map((r) => r.text), ['to 10, later', 'to 20', 'to 30']);
    await store.ackOutbox(db, await flush(next.outboxDue, createApi(config, undefined, { fetch }), testBudget(), { now: NOW + 60000 }));
    assert.deepEqual(db.peek('SELECT chat_id, text FROM outbox'), [], 'chat 10 and 20 got theirs; chat 30 blocked the bot');
    assert.equal(db.peek('SELECT COUNT(*) AS n FROM watches WHERE chat_id = 30')[0].n, 0, 'the blocked chat is gone');
    assert.equal(db.peek('SELECT COUNT(*) AS n FROM subjects')[0].n, 0);
  });

  it('keeps the watches of a group that restricted the bot, and retries the message', async () => {
    const db = await freshDb();
    const config = testConfig(db);
    const GROUP = -1001234567;
    await addWatch(db, GROUP, A.program, { now: NOW, type: 'supergroup', row: { kind: 'program', poll_address: A.programData, slice: 'head', fp: 'x', slot: 1, authority: null } });
    await store.enqueue(db, [{ chatId: GROUP, text: 'to the group' }], NOW - 5000);
    const fetch = createFakeFetch([telegramRoute({ sendMessage: () => telegramErrors.badRequest('have no rights to send a message') })]);
    const { outboxDue } = await store.beginTick(db, { now: NOW, buckets: [] });
    const result = await flush(outboxDue, createApi(config, undefined, { fetch }), testBudget(), { now: NOW });
    assert.deepEqual(result.dropChats, []);
    await store.ackOutbox(db, result);
    assert.equal(db.peek('SELECT COUNT(*) AS n FROM watches WHERE chat_id = ?1', GROUP)[0].n, 1, 'the watch stays');
    assert.deepEqual(db.peek('SELECT text, not_before, attempts FROM outbox'), [{ text: 'to the group', not_before: NOW + 60000, attempts: 1 }]);
  });
});
