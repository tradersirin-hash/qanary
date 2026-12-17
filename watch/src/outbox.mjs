// Fan-out of a tick's events into one digest per chat, and the per-tick send of queued messages. Messages wait in
// D1's outbox table (store.mjs), so a send that fails or is throttled is tried again by a later tick.

import { digest, renderEvent } from './messages.mjs';
import { sendParams } from './telegram.mjs';

const MINUTE_MS = 60000;
const MAX_AGE_MS = 86400000;

/** Chats one tick fans an alert out to. Rendering, the commit batch and its JSON grow with the chats, and a tick has
 *  10 ms of CPU: past this, the alert waits in the fanout table and later ticks go on to the next chats. Sending is
 *  slower still (OUTBOX_PER_TICK a minute), so this delays nobody. */
export const FANOUT_CHATS = 100;

/** Events as fanout-table JSON: bigints (deploy slots) become strings, which the templates print the same way. */
export const eventsJson = (events) => JSON.stringify(events, (k, v) => (typeof v === 'bigint' ? v.toString() : v));

/**
 * Outbox rows for a tick's events: [{ chatId, text, silent: false }], one digest per chat (more than one row only
 * when the digest is longer than a Telegram message). `watchers` is store.watchersOf(): a chat that follows a
 * multisig through a program gets the "You follow this multisig through program P" line, and one that follows the address
 * as part of a protocol the line that says so. Each event is rendered once per distinct `via` and `lists`, not once per
 * chat. An event no text can be made for is left out and added to `unknown` (a Set); without that option it throws.
 */
export function fanOut(events, watchers, { links, unknown = null } = {}) {
  const bySubject = new Map();
  for (const w of watchers) {
    if (!bySubject.has(w.subject)) bySubject.set(w.subject, []);
    bySubject.get(w.subject).push(w);
  }
  const rendered = new Map();
  const perChat = new Map();
  events.forEach((event, i) => {
    for (const w of bySubject.get(event.subject) ?? []) {
      const key = `${i}|${w.via ?? ''}|${w.lists ?? 0}`;
      if (!rendered.has(key)) {
        try {
          rendered.set(key, renderEvent(event, { via: w.via, viaKind: w.viaKind, lists: w.lists }, links));
        } catch (e) {
          if (!unknown) throw e;
          unknown.add(event);
          return;
        }
      }
      if (!perChat.has(w.chatId)) perChat.set(w.chatId, []);
      const blocks = perChat.get(w.chatId);
      const text = rendered.get(key);
      if (!blocks.includes(text)) blocks.push(text);
    }
  });
  const rows = [];
  for (const [chatId, blocks] of perChat) for (const text of digest(blocks)) rows.push({ chatId, text, silent: false });
  return rows;
}

/** Minutes to wait after a failed send: 1, 2, 4, 8, then 16. */
const backoffMs = (attempts) => MINUTE_MS * 2 ** Math.min(Math.max(0, attempts), 4);

/**
 * Sends due outbox rows (store.beginTick's outboxDue: { id, chat_id, text, silent, attempts, created_at }), at
 * most `perTick` and at most one per chat, in order, while `budget.take('telegram')` allows and, given `deadline`
 * and `clock`, until clock() reaches the deadline. `api(method, params)` is telegram.createApi() without a budget.
 * `topicOf(chatId)` gives the topic a group wants Watch's messages in, or null. When Telegram says the topic is gone
 * or closed, the message goes to the group without one, at once while the budget allows, so no alert is lost to it.
 * Returns what store.ackOutbox needs:
 * - sent: ids delivered; dropped: ids older than 24 h, not sent;
 * - retry: [{ id, notBefore, count }]: after a 429 the row waits retry_after and the tick stops sending (count
 *   false: flood control is not the message's fault); after another error it backs off and counts an attempt;
 * - release: the ids it did not try, so their claim ends and the next tick sends them;
 * - dropChats: chats that blocked or removed the bot, or no longer exist (403, "chat not found");
 * - moveChats: [{ from, to }] for a group that became a supergroup (the row is sent there next tick).
 */
export async function flush(rows, api, budget, { now = Date.now(), perTick = 12, deadline = Infinity, clock = () => Date.now(), topicOf = () => null } = {}) {
  const result = { sent: [], dropped: [], retry: [], release: [], dropChats: [], moveChats: [] };
  const seen = new Set();
  let sends = 0;
  for (const row of rows) {
    const chatId = row.chat_id ?? row.chatId;
    if (seen.has(chatId)) continue;
    seen.add(chatId);
    if (now - (row.created_at ?? now) > MAX_AGE_MS) {
      result.dropped.push(row.id);
      continue;
    }
    if (sends >= perTick || (deadline !== Infinity && clock() >= deadline) || (budget && !budget.take('telegram'))) break;
    sends++;
    const silent = Boolean(row.silent);
    const topicId = topicOf(chatId);
    let reply = await api('sendMessage', sendParams(chatId, row.text, { silent, topicId }));
    if (reply.noTopic && topicId !== null && (!budget || budget.take('telegram'))) {
      reply = await api('sendMessage', sendParams(chatId, row.text, { silent }));
    }
    if (reply.ok) result.sent.push(row.id);
    else if (reply.retryAfter) {
      result.retry.push({ id: row.id, notBefore: now + reply.retryAfter * 1000, count: false });
      break;
    } else if (reply.migrateTo) result.moveChats.push({ from: chatId, to: reply.migrateTo });
    else if (reply.gone) result.dropChats.push(chatId);
    else result.retry.push({ id: row.id, notBefore: now + backoffMs(row.attempts ?? 0), count: true });
  }
  const done = new Set([...result.sent, ...result.dropped, ...result.retry.map((r) => r.id)]);
  result.release = rows.map((r) => r.id).filter((id) => id !== null && id !== undefined && !done.has(id));
  return result;
}
