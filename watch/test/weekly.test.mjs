import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as store from '../src/store.mjs';
import { weeklyDue, weeklyStart, weeklyTick } from '../src/weekly.mjs';
import { blockNetwork } from './helpers/fake-fetch.mjs';
import { addr, addWatch, freshDb } from './helpers/world.mjs';

blockNetwork();

const DAY = 86400000;
const HOUR = 3600000;
/** Monday 16 November 2026, 00:00 UTC: the week it starts is the one the summaries below are about. */
const MONDAY = Date.UTC(2026, 10, 16);
const WEEK = store.weekOf(MONDAY);
const NEXT = MONDAY + 7 * DAY;

const PROGRAM = addr('weekly-program');
const OTHER = addr('weekly-other');
const MULTISIG = addr('weekly-multisig');
const row = (kind = 'program', slice = 'head') => ({ kind, poll_address: addr('weekly-poll', 'pda'), slice, fp: 'fp', slot: 1, authority: null });
const record = (db, subject, type, at) => store.commitTick(db, { changes: [{ subject, type }], now: at });
const messages = (db) => db.peek('SELECT chat_id, text, silent FROM outbox ORDER BY id');
const meta = (db) => store.getMeta(db, ['weekly_after', 'weekly_done']);

describe('the week', () => {
  it('starts on Monday, 00:00 UTC', () => {
    assert.equal(store.weekStart(WEEK), MONDAY);
    assert.deepEqual([store.weekOf(MONDAY - 1), store.weekOf(NEXT - 1), store.weekOf(NEXT)], [WEEK - 1, WEEK, WEEK + 1]);
    assert.equal(store.weekOf(Date.UTC(1970, 0, 5)), 1);
  });

  it('is due from the hour set on the Monday after it until it is done, and never when Watch did not record all of it', () => {
    const from = weeklyStart({}, MONDAY - 1);
    assert.deepEqual(from, { weekly_from: String(WEEK) }, 'the one after the first tick');
    assert.deepEqual(weeklyStart(from, NEXT), {}, 'set once');
    assert.equal(weeklyDue(from, NEXT + 13 * HOUR - 1, 13), null);
    assert.equal(weeklyDue(from, NEXT + 13 * HOUR, 13), WEEK);
    assert.equal(weeklyDue(from, NEXT + 5 * DAY, 13), WEEK, 'a Monday that Watch missed');
    assert.equal(weeklyDue({ ...from, weekly_done: String(WEEK) }, NEXT + 5 * DAY, 13), null);
    assert.equal(weeklyDue({}, NEXT + 13 * HOUR, 13), null);
    assert.equal(weeklyDue({ weekly_from: String(WEEK + 1) }, NEXT + 13 * HOUR, 13), null);
  });
});

describe('the weekly summary', () => {
  it('lists what changed in the week at the addresses of the chat and at the multisigs behind them', async () => {
    const db = await freshDb();
    await addWatch(db, 1, MULTISIG, { now: MONDAY - DAY, row: row('squads_v4', 'full') });
    await addWatch(db, 2, PROGRAM, { now: MONDAY - DAY, row: row(), follows: [{ from: PROGRAM, to: MULTISIG, role: 'upgrade' }] });
    await addWatch(db, 3, OTHER, { now: MONDAY - DAY, row: row() });
    await record(db, PROGRAM, 'program_redeployed', MONDAY - 1);
    await record(db, PROGRAM, 'program_redeployed', MONDAY);
    await record(db, PROGRAM, 'program_redeployed', MONDAY + DAY);
    await record(db, MULTISIG, 'squads_changed', NEXT - 1);
    await record(db, MULTISIG, 'squads_changed', NEXT);
    assert.equal(await weeklyTick(db, { week: WEEK, now: NEXT + 13 * HOUR }), 3);
    const [one, two, three] = messages(db);
    assert.deepEqual([one, two, three].map((m) => [m.chat_id, m.silent]), [[1, 1], [2, 1], [3, 1]]);
    assert.match(one.text, /^<b>Your week with Qanary Watch: 16 November 2026 to 22 November 2026<\/b>\nThis chat follows 1 address\.\nWatch found 1 change at 1 address:\n/);
    assert.match(two.text, /Watch found 3 changes at 2 addresses:\n/);
    assert.ok(two.text.includes(`<code>${PROGRAM}</code>: Program redeployed (2 times) (verified on-chain)`));
    assert.ok(two.text.includes(`<code>${MULTISIG}</code>: Squads multisig changed (verified on-chain)`));
    assert.match(three.text, /Watch found no change in that week/);
    assert.deepEqual(await meta(db), { weekly_after: '', weekly_done: String(WEEK) });
  });

  it('counts from the moment a chat began to follow, and leaves out a chat that began after the week, turned it off or follows the canary alone', async () => {
    const db = await freshDb();
    await addWatch(db, 1, PROGRAM, { now: MONDAY + 2 * DAY, row: row() });
    await addWatch(db, 2, PROGRAM, { now: NEXT, row: row() });
    await addWatch(db, 3, PROGRAM, { now: MONDAY, row: row() });
    await addWatch(db, 4, 'canary', { now: MONDAY });
    await store.setWeekly(db, 3, false);
    await record(db, PROGRAM, 'program_redeployed', MONDAY + DAY);
    await weeklyTick(db, { week: WEEK, now: NEXT + 13 * HOUR });
    assert.deepEqual(messages(db).map((m) => m.chat_id), [1]);
    assert.match(messages(db)[0].text, /Watch found no change/);
  });

  it('reaches every chat once, page by page, groups included', async () => {
    const db = await freshDb();
    const chats = [-1003, -1002, 5, 6, 7];
    for (const chat of chats) await addWatch(db, chat, PROGRAM, { now: MONDAY, row: row() });
    const page = async () => weeklyTick(db, { week: WEEK, afterChat: (await meta(db)).weekly_after, now: NEXT, limit: 2 });
    assert.deepEqual([await page(), await page()], [2, 2]);
    assert.deepEqual(await meta(db), { weekly_after: `${WEEK}:6` });
    assert.equal(await page(), 1);
    assert.deepEqual(messages(db).map((m) => m.chat_id), chats);
    assert.deepEqual(await meta(db), { weekly_after: '', weekly_done: String(WEEK) });
    // A place left over from another week does not count.
    assert.equal(await weeklyTick(db, { week: WEEK + 1, afterChat: `${WEEK}:6`, now: NEXT }), 5);
  });

  it('keeps the changes it can still list, and no longer', async () => {
    const db = await freshDb();
    await record(db, PROGRAM, 'program_redeployed', MONDAY);
    await store.runRetention(db, MONDAY + 14 * DAY);
    assert.equal(db.peek('SELECT COUNT(*) AS n FROM changes')[0].n, 1);
    await store.runRetention(db, MONDAY + 16 * DAY);
    assert.equal(db.peek('SELECT COUNT(*) AS n FROM changes')[0].n, 0);
  });
});
