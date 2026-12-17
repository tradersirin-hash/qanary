// The Qanary Watch Worker: the Telegram webhook and a health route (fetch), and one tick a minute (scheduled).
//
// - POST /telegram is the webhook (telegram.mjs, commands.mjs); GET /health answers {"ok":true,"lastTick":"<iso>"};
//   any other path is 404. While TELEGRAM_BOT_TOKEN, WEBHOOK_URL or the D1 binding is missing, both routes answer
//   503 and the tick returns at once, touching neither D1 nor the network.
// - A tick works in order of priority, within one budget of 45 subrequests (budget.mjs; D1, RPC and Bot API calls
//   alike):
//   1. the lease and everything the tick reads from D1, in one batch (store.beginTick), which also claims the due
//      messages for this tick; a tick that loses the lease, or finds Watch paused, stops there;
//   2. the devnet canary (canary.mjs) and the due subjects (poll.mjs), side by side, on the RPC endpoints that
//      rpc.createChain picks (Helius while the daily credit cap and the backoff allow, the public RPCs otherwise);
//   3. the chats to tell, at most FANOUT_CHATS of them (one D1 call, when there are events or an alert that still
//      has chats to reach), then one batch with the new fingerprints, the queued messages, what is left to fan out,
//      the RPC mode, the stride and the Helius credits, so an alert is queued exactly once;
//   4. the due messages, those just queued included, at most OUTBOX_PER_TICK and one per chat, and their
//      acknowledgement;
//   5. with what is left: retention once a day after 00:05 UTC, the daily getWebhookInfo check, the
//      self-registration (getMe, setWebhook, setMyCommands, setMyDescription, setMyShortDescription) whenever the
//      bot token, WEBHOOK_URL or the bot's texts change, and on Mondays the summaries of the week before, WEEKLY_CHATS
//      chats a tick (weekly.mjs).
// A tick keeps inside its 55 s lease: no RPC request, message or late job starts after TICK_WORK_MS (each has an
// 8 s timeout), and the commit is skipped after COMMIT_BY_MS (the next tick finds the same changes). The clock is
// the Worker's Date.now, which moves on across I/O.
// An idle tick writes one D1 row (the lease) and spends one D1 call plus one RPC call per slice it reads.
// Logs hold counts, setting names and error names, never addresses, URLs, tokens or message text.

import { bytesToHex, utf8 } from '../../app/src/lib/authority/bytes.mjs';
import { sha256 } from '../../app/src/lib/authority/keys.mjs';
import { createBudget, nextStride } from './budget.mjs';
import { canaryTick } from './canary.mjs';
import { handleUpdate } from './commands.mjs';
import { loadConfig, missingSettings, topicOf } from './config.mjs';
import { decodeFingerprint } from './detectors.mjs';
import { adminNotice, BOT_COMMANDS, BOT_DESCRIPTION, BOT_SHORT_DESCRIPTION, hasTemplate } from './messages.mjs';
import { eventsJson, FANOUT_CHATS, fanOut, flush } from './outbox.mjs';
import { pollTick } from './poll.mjs';
import { makeIdentify, makeReadProtocol } from './resolve.mjs';
import { createChain, creditsToCommit } from './rpc.mjs';
import * as store from './store.mjs';
import { weeklyDue, weeklyStart, weeklyTick } from './weekly.mjs';
import { ALLOWED_UPDATES, createApi, expectedWebhookSecret, handleWebhook, webhookSettings } from './telegram.mjs';

/** Minutes after 00:00 UTC before the daily retention runs. */
export const RETENTION_MINUTE = 5;
/** How long Watch waits after a failed self-registration before it tries again. */
export const REGISTER_RETRY_MS = 15 * 60000;
/** Subrequests the self-registration needs: five Bot API calls and the D1 write of the result. */
export const REGISTER_COST = 6;
/** Subrequests one page of weekly summaries needs: the D1 read and the D1 write. */
export const WEEKLY_COST = 2;
/** Subrequests the daily webhook check needs: getWebhookInfo and the D1 write of the result. */
export const CHECK_COST = 2;
/** No RPC request, message or late job starts once this long has passed since the tick started: with the 8 s
 *  timeouts, the tick's writes then land inside its lease (store.LEASE_MS). */
export const TICK_WORK_MS = 40000;
/** A tick that reaches its commit later than this skips it: another tick may hold the lease by the time it lands. */
export const COMMIT_BY_MS = 50000;
/** Raised when the registration calls change, so that every deployed Worker registers again. */
const REGISTRATION_VERSION = 1;
const DAY_MS = 86400000;
const NO_STORE = Object.freeze({ 'cache-control': 'no-store' });

const parseJson = (s) => {
  if (typeof s !== 'string') return null;
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};
const linksOf = (config) => ({ scanBase: config.scanBase, bountyPage: config.bountyPage });
const errorName = (e) => (typeof e?.name === 'string' && /^\w{1,40}$/.test(e.name) ? e.name : 'Error');
const plain = (status, text, headers = {}) => new Response(text, { status, headers: { 'content-type': 'text/plain; charset=utf-8', ...NO_STORE, ...headers } });

/** A view of `budget` whose take() always leaves `keep` subrequests for the steps after it. */
const reserve = (budget, keep) => ({ take: (kind, n = 1) => budget.take(kind, n, { keep }) });

function defaultLog(code, data = {}) {
  console.log(JSON.stringify({ code, ...data }));
}

/** Outbox rows for the admin chat, one per notice (none while ADMIN_CHAT_ID is not set). */
function adminRows(config, notices, links) {
  if (config.adminChatId === null || config.adminChatId === undefined) return [];
  return notices.map((n) => ({ chatId: config.adminChatId, text: adminNotice(n, links), silent: false }));
}

// ---------------------------------------------------------------------------------------------------------------
// Self-registration and the daily webhook check

/** The Bot API calls of the self-registration, in order; getMe gives the bot's username. */
export function registrationCalls(config, secret) {
  return [
    ['getMe', {}],
    ['setWebhook', webhookSettings(config, secret)],
    ['setMyCommands', { commands: BOT_COMMANDS }],
    ['setMyDescription', { description: BOT_DESCRIPTION }],
    ['setMyShortDescription', { short_description: BOT_SHORT_DESCRIPTION }],
  ];
}

/** A hash of what the self-registration sets (32 hex characters, kept in meta.webhook_fp). It changes with the bot
 *  token (through the derived webhook secret), WEBHOOK_URL, TELEGRAM_WEBHOOK_SECRET and the bot's commands and texts. */
export async function registrationFingerprint(config, secret) {
  const wanted = { v: REGISTRATION_VERSION, calls: registrationCalls(config, secret) };
  return bytesToHex(await sha256(utf8(JSON.stringify(wanted)))).slice(0, 32);
}

/** Runs the registration calls; stops at the first failure. Returns { ok, meta } with the meta keys to write. */
async function register(config, api, { secret, fingerprint, now }) {
  let username = null;
  for (const [method, params] of registrationCalls(config, secret)) {
    const reply = await api(method, params);
    if (!reply.ok) {
      return { ok: false, meta: { register_retry_at: String(now + REGISTER_RETRY_MS), last_error: `${new Date(now).toISOString()} register ${method} ${reply.status || reply.error}` } };
    }
    if (method === 'getMe' && typeof reply.result?.username === 'string') username = reply.result.username;
  }
  return {
    ok: true,
    meta: { webhook_fp: fingerprint, webhook_checked_day: String(store.dayOf(now)), register_retry_at: '0', ...(username ? { bot_username: username } : {}) },
  };
}

const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * The daily getWebhookInfo check: { drift, notices }, or null when the call failed (the next tick tries again).
 * drift: Telegram holds a URL other than WEBHOOK_URL, or other update kinds than Watch asks for (the webhook is
 * then registered again). A delivery error Telegram reports from the last 24 h becomes a notice too.
 */
async function checkWebhook(config, api, now) {
  const reply = await api('getWebhookInfo', {});
  if (!reply.ok) return null;
  const info = reply.result ?? {};
  const url = info.url !== config.webhookUrl;
  const updates = Array.isArray(info.allowed_updates) && !sameSet(info.allowed_updates, ALLOWED_UPDATES);
  const notices = [];
  if (url || updates) notices.push({ code: 'webhook_drift', url, updates });
  const errorAt = Number(info.last_error_date) * 1000;
  if (errorAt > now - DAY_MS) notices.push({ code: 'webhook_error', at: errorAt, message: String(info.last_error_message ?? ''), pending: Number(info.pending_update_count) || 0 });
  return { drift: url || updates, notices };
}

// ---------------------------------------------------------------------------------------------------------------
// The tick

/**
 * One tick. config: loadConfig(env); now: the time (ms); minute: minutes since the epoch of the cron's scheduled
 * time; fetch: the Worker's fetch; clock: what measures the tick's own duration (Date.now). Returns a summary of
 * counts: { status: 'ok' | 'lease_lost' | 'paused' | 'migrated' | 'late', ... , spent (subrequests by kind), left,
 * overdraft }. overdraft counts D1 calls a tick cannot skip (the commit, the acknowledgement) that found the 45
 * spent; they still run, inside the 50 Workers allow, and the tests keep it at 0.
 */
export async function runTick(config, { now, minute = store.minuteOf(now), fetch, log = () => {}, clock = () => Date.now() }) {
  const { db, limits } = config;
  const started = clock();
  const deadline = started + TICK_WORK_MS;
  const inTime = () => clock() < deadline;
  const budget = createBudget();
  let overdraft = 0;
  const d1 = () => {
    if (!budget.take('d1')) overdraft++;
  };
  const summary = (status, extra = {}) => ({ status, minute, ...extra, spent: budget.spent(), left: budget.left(), overdraft });
  const links = linksOf(config);
  const day = store.dayOf(now);

  // 1. The lease and the reads, in one batch; the schema is created on the first run.
  const load = () => store.beginTick(db, { now, minute, outboxLimit: limits.outboxPerTick });
  d1();
  let begun;
  try {
    begun = await load();
  } catch (e) {
    if (!store.isSchemaBehind(e)) throw e;
    d1();
    d1();
    await store.migrate(db);
    d1();
    begun = await load();
  }
  if (begun.stale) {
    d1();
    d1();
    await store.migrate(db);
    return summary('migrated');
  }
  if (!begun.leased) return summary('lease_lost');
  const { meta } = begun;
  if (meta.paused === '1') return summary('paused');

  // 2. The canary and the due subjects.
  const chain = createChain(config, budget, meta, { now, fetch, clock, deadline });
  const [canary, polled] = await Promise.all([
    canaryTick(parseJson(meta.canary), { chain, config, now, minute, budget }),
    pollTick({ subjects: begun.subjects, chain, budget, db, maxCalls: limits.maxPollCalls, rotate: minute }),
  ]);

  // 3. The chats to tell, at most FANOUT_CHATS a tick, and one batch with everything the tick learned. An alert with
  //    more chats than that keeps its events in the fanout table, and later ticks reach the next chats, oldest alert
  //    first; while one waits there, this tick's events queue behind it. An alert that a newer version left waiting
  //    (before a rollback, or while a deploy replaces one version with the next) can hold events this version has no
  //    text for, of a type or with a value it does not know: those are dropped and counted, so the alert ends as usual
  //    and the ones behind it go out.
  const events = [...polled.events, ...canary.events];
  const pending = begun.fanoutDue;
  const fanouts = [];
  let fanoutUpdate = null;
  let fanned = [];
  const unknown = new Set();
  const page = async (list, afterChat, createdBefore, options = {}) => {
    if (list.length) d1();
    const p = await store.watchersPage(db, [...new Set(list.map((e) => e.subject))], { afterChat, limit: FANOUT_CHATS, createdBefore });
    fanned = fanOut(list, p.watchers, { links, ...options });
    return p;
  };
  if (pending) {
    if (events.length) fanouts.push({ events: eventsJson(events), afterChat: null, createdAt: now });
    const stored = JSON.parse(pending.events);
    for (const e of stored) if (!hasTemplate(e.type)) unknown.add(e);
    const p = await page(stored.filter((e) => !unknown.has(e)), pending.after_chat, pending.created_at, { unknown });
    fanoutUpdate = p.more ? { id: pending.id, afterChat: p.lastChat } : { id: pending.id, done: true };
  } else if (events.length) {
    const p = await page(events, null, null);
    if (p.more) fanouts.push({ events: eventsJson(events), afterChat: p.lastChat, createdAt: now });
  }
  const credits = chain.credits();
  const notices = [...polled.notices, ...chain.notices().map((n) => (n.code === 'rpc_cap' ? { ...n, used: credits.usedToday, cap: limits.dailyCreditCap } : n))];
  const outboxRows = [...fanned, ...canary.direct, ...adminRows(config, notices, links)];
  const tenth = minute % 10 === 0;
  const metaUpdates = { ...chain.metaUpdates({ includeSlot: tenth }) };
  const canaryText = JSON.stringify(canary.state);
  if (canary.dirty || (tenth && canaryText !== meta.canary)) metaUpdates.canary = canaryText;
  const counts = { head: Number(meta.count_head) || 0, full: Number(meta.count_full) || 0 };
  const stride = String(nextStride({ counts, maxPollCalls: limits.maxPollCalls, mode: credits.mode }));
  if (stride !== (meta.stride ?? '1')) metaUpdates.stride = stride;
  Object.assign(metaUpdates, weeklyStart(meta, now));
  if (tenth && String(polled.stats.calls) !== meta.calls_per_tick) metaUpdates.calls_per_tick = String(polled.stats.calls);
  const writing = polled.subjectUpdates.length > 0 || outboxRows.length > 0 || fanouts.length > 0 || fanoutUpdate !== null || Object.keys(metaUpdates).length > 0;
  // The claimed rows of beginTick wait out the claim if this tick stops here; nothing new is written.
  if (clock() - started > COMMIT_BY_MS) return summary('late', { subjects: begun.subjects.length, events: events.length });
  // One new message per chat that has nothing waiting goes out in this tick: it is queued claimed, like outboxDue.
  const waiting = new Set(begun.queuedChats.map(String));
  const claimUntil = now + store.CLAIM_MS;
  const firstOf = new Set();
  for (const r of outboxRows) {
    const chat = String(r.chatId);
    if (waiting.has(chat) || firstOf.has(chat)) continue;
    firstOf.add(chat);
    r.notBefore = claimUntil;
  }
  const committed = await store.commitTick(db, {
    subjectUpdates: polled.subjectUpdates,
    outboxRows,
    fanouts,
    fanoutUpdate,
    changes: polled.events,
    counts: { alerts: fanned.length },
    meta: metaUpdates,
    credits: creditsToCommit(credits.used, { minute, writing }),
    now,
  });
  if (committed.statements) d1();

  // 4. The due messages, and the ones just queued for chats with nothing else waiting.
  const due = [...begun.outboxDue, ...committed.outbox.filter((r) => r.id !== null && r.not_before === claimUntil)];
  const delivery = await flush(due, createApi(config, undefined, { fetch }), reserve(budget, 1), { now, perTick: limits.outboxPerTick, clock, deadline, topicOf: (chatId) => topicOf(config, chatId) });
  if (delivery.sent.length + delivery.dropped.length + delivery.retry.length + delivery.release.length + delivery.dropChats.length + delivery.moveChats.length) {
    d1();
    await store.ackOutbox(db, delivery);
  }

  // 5. Daily and rare jobs, with what is left.
  const jobs = { retention: false, weekly: 0, checked: false, registered: null };
  const minuteOfDay = Math.floor((now % DAY_MS) / 60000);
  if (meta.retention_day !== String(day) && minuteOfDay >= RETENTION_MINUTE && budget.left() >= 1 && inTime()) {
    d1();
    await store.runRetention(db, now);
    jobs.retention = true;
  }
  const secret = await expectedWebhookSecret(config);
  const fingerprint = await registrationFingerprint(config, secret);
  let registerDue = meta.webhook_fp !== fingerprint && now >= (Number(meta.register_retry_at) || 0);
  const lateMeta = {};
  const lateRows = [];
  if (!registerDue && meta.webhook_checked_day !== String(day) && budget.left() >= CHECK_COST && inTime()) {
    const check = await checkWebhook(config, createApi(config, reserve(budget, 1), { fetch }), now);
    if (check) {
      jobs.checked = true;
      lateMeta.webhook_checked_day = String(day);
      lateRows.push(...adminRows(config, check.notices, links));
      if (check.drift) {
        lateMeta.webhook_fp = '';
        registerDue = true;
      }
    }
  }
  if (registerDue && budget.left() >= REGISTER_COST && inTime()) {
    const r = await register(config, createApi(config, reserve(budget, 1), { fetch }), { secret, fingerprint, now });
    Object.assign(lateMeta, r.meta);
    jobs.registered = r.ok;
  }
  if (Object.keys(lateMeta).length || lateRows.length) {
    d1();
    await store.commitTick(db, { meta: lateMeta, outboxRows: lateRows, now });
  }
  const week = weeklyDue(meta, now, limits.weeklyUtcHour);
  if (week !== null && budget.left() >= WEEKLY_COST && inTime()) {
    d1();
    d1();
    jobs.weekly = await weeklyTick(db, { week, afterChat: meta.weekly_after, now });
  }

  return summary('ok', {
    subjects: begun.subjects.length,
    calls: polled.stats.calls,
    skipped: polled.stats.skipped,
    unknown: polled.stats.unknown,
    deferred: polled.stats.deferred,
    events: events.length,
    unknownEvents: unknown.size,
    queued: outboxRows.length + lateRows.length,
    fanout: fanouts.length + (fanoutUpdate && !fanoutUpdate.done ? 1 : 0),
    sent: delivery.sent.length,
    canary: canary.state?.status ?? null,
    mode: chain.credits().mode,
    ...jobs,
  });
}

// ---------------------------------------------------------------------------------------------------------------
// The Worker

/** GET /health: the time of the latest tick, from the lease (null before the first one). */
async function health(request, config) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return plain(405, 'Method not allowed', { allow: 'GET, HEAD' });
  let lease = null;
  try {
    lease = (await store.getMeta(config.db, ['lease'])).lease ?? null;
  } catch (e) {
    if (!store.isSchemaBehind(e)) throw e;
  }
  const last = store.lastTickFrom({ lease });
  return Response.json({ ok: true, lastTick: last ? new Date(last).toISOString() : null }, { headers: NO_STORE });
}

/**
 * The Worker's handlers. Options for tests: fetch (default: the global fetch), clock (default: Date.now) and
 * log(code, data) (default: one JSON line on the console).
 */
export function createWorker({ fetch: fetchImpl, clock = () => Date.now(), log = defaultLog } = {}) {
  const fetch = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  return {
    async fetch(request, env) {
      const { pathname } = new URL(request.url);
      if (pathname !== '/telegram' && pathname !== '/health') return plain(404, 'Not found');
      const config = loadConfig(env);
      if (!config) return Response.json({ ok: false, error: 'not configured' }, { status: 503, headers: NO_STORE });
      if (pathname === '/health') return health(request, config);
      const now = clock();
      const links = linksOf(config);
      return handleWebhook(request, {
        secret: await expectedWebhookSecret(config),
        maxBytes: config.limits.webhookMaxBytes,
        log,
        onUpdate: (update) =>
          handleUpdate(update, {
            db: config.db,
            config,
            now,
            links,
            log,
            decodeFingerprint,
            api: createApi(config, undefined, { fetch }),
            identify: makeIdentify({ db: config.db, config, now, fetch }),
            readProtocol: makeReadProtocol({ db: config.db, config, now, fetch }),
          }),
      });
    },

    async scheduled(controller, env) {
      const config = loadConfig(env);
      if (!config) {
        log('not_configured', { missing: missingSettings(env) });
        return { status: 'not_configured' };
      }
      const now = clock();
      const scheduledTime = Number(controller?.scheduledTime);
      const minute = store.minuteOf(Number.isFinite(scheduledTime) && scheduledTime > 0 ? scheduledTime : now);
      try {
        const result = await runTick(config, { now, minute, fetch, log, clock });
        log('tick', result);
        return result;
      } catch (e) {
        log('tick_failed', { minute, error: errorName(e) });
        try {
          await store.setMeta(config.db, { last_error: `${new Date(now).toISOString()} tick ${errorName(e)}` });
        } catch {
          // The error itself is what matters; it is rethrown below and shows in the Cron Events.
        }
        throw e;
      }
    },
  };
}

export default createWorker();
