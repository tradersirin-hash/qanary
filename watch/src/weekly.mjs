// The weekly summary: on Mondays, from WEEKLY_UTC_HOUR on, each chat that follows an address and has not turned the summary
// off gets one silent message about the week before (Monday 00:00 to Monday 00:00 UTC): how many addresses it follows and
// which changes Watch told it about. A tick does one page of chats; its messages and the place it got to are written
// together, so a chat gets the summary once.
//
// meta: weekly_from, the first week Watch recorded from its start (an earlier one would look quieter than it was);
// weekly_after, the week in work and the last chat of its page before ("2970:1000"); weekly_done, the last week every chat has.

import { weeklySummary } from './messages.mjs';
import * as store from './store.mjs';

/** Chats a tick writes the summary for. Sending takes longer: OUTBOX_PER_TICK messages a minute. */
export const WEEKLY_CHATS = 20;
const HOUR_MS = 3600000;

/** The meta keys a tick sets when Watch has not recorded a whole week yet. */
export const weeklyStart = (meta, now) => (meta.weekly_from === undefined ? { weekly_from: String(store.weekOf(now) + 1) } : {});

/** The number of the week whose summaries are due, or null. One that Watch missed on Monday stays due until Sunday. */
export function weeklyDue(meta, now, hour) {
  const week = store.weekOf(now) - 1;
  if (meta.weekly_from === undefined || week < Number(meta.weekly_from) || now < store.weekStart(week + 1) + hour * HOUR_MS) return null;
  return week > Number(meta.weekly_done ?? 0) ? week : null;
}

/** Queues the summaries of one page of chats and returns how many. Two D1 calls. */
export async function weeklyTick(db, { week, afterChat, now, limit = WEEKLY_CHATS }) {
  const [inWork, last] = (afterChat ?? '').split(':');
  const { chats, more } = await store.weeklyPage(db, { week, afterChat: Number(inWork) === week && last ? Number(last) : null, limit });
  const dates = { from: store.weekStart(week), to: store.weekStart(week + 1) - 1 };
  await store.commitTick(db, {
    outboxRows: chats.map((c) => ({ chatId: c.chatId, text: weeklySummary({ ...dates, ...c }), silent: true })),
    meta: more ? { weekly_after: `${week}:${chats.at(-1).chatId}` } : { weekly_after: '', weekly_done: String(week) },
    now,
  });
  return chats.length;
}
