// What one invocation may spend, and how often each subject is read.
//
// - Subrequests: Cloudflare's free plan allows 50 per invocation, counting fetch, D1 and Bot API calls alike. Watch
//   caps itself at 45 and takes from one counter per invocation, by kind ('d1', 'rpc', 'telegram').
// - Curve checks: each costs about 0.07 ms of the 10 ms CPU limit, so an invocation does at most 40. A step that
//   would need more is left for the next tick.
// - Stride: the cron runs every minute and every subject sits in one of 64 random buckets. With stride S a tick reads
//   the buckets b with b % S == minute % S, so each subject is read every S minutes, with no cursor to store.

export const SUBREQUESTS = 45;
export const CURVE_CHECKS = 40;
export const BUCKETS = 64;
export const MAX_STRIDE = 64;

/** Accounts per getMultipleAccounts call: 'head' reads the first 82 bytes (ProgramData, loader-v4 programs, mints,
 *  wallets), 'full' the first 4096 (Squads v4, Squads v3 and Coral multisigs, whose member lists have no fixed
 *  length, and stake pools, whose stake deposit authority the head slice would cut in half). */
export const PER_CALL = Object.freeze({ head: 100, full: 50 });
export const DATA_SLICES = Object.freeze({ head: Object.freeze({ offset: 0, length: 82 }), full: Object.freeze({ offset: 0, length: 4096 }) });

/** Share of MAX_POLL_CALLS the stride plans for; the rest absorbs buckets that hold more than their share. */
const PLANNED_SHARE = 0.75;

/** Thrown when a step needs a subrequest or a curve check the invocation has no room for. */
export class BudgetError extends Error {
  constructor(kind) {
    super(`no ${kind} budget left in this invocation`);
    this.name = 'BudgetError';
    this.kind = kind;
  }
}

/**
 * A per-invocation budget.
 * - take(kind, n = 1, { keep = 0 }): spends n subrequests if at least `keep` stay left afterwards (room for later,
 *   higher-priority steps such as the D1 commit and the Telegram sends); false when it would not.
 * - curve(n = 1): spends n curve checks; false when fewer are left.
 * - left(), curvesLeft(), spent() (subrequests by kind).
 */
export function createBudget({ subrequests = SUBREQUESTS, curveChecks = CURVE_CHECKS } = {}) {
  let left = subrequests;
  let curves = curveChecks;
  const spent = {};
  return {
    take(kind, n = 1, { keep = 0 } = {}) {
      if (left - n < keep) return false;
      left -= n;
      spent[kind] = (spent[kind] ?? 0) + n;
      return true;
    },
    curve(n = 1) {
      if (curves < n) return false;
      curves -= n;
      return true;
    },
    left: () => left,
    curvesLeft: () => curves,
    spent: () => ({ ...spent }),
  };
}

/** Spends curve checks from a budget that has a curve counter (one without it allows every check). */
export function takeCurves(budget, n = 1) {
  return typeof budget?.curve === 'function' ? budget.curve(n) : true;
}

/** RPC calls one full pass needs per tick at stride S: ceil(head / 100S) + ceil(full / 50S). */
export function callsFor({ head = 0, full = 0 } = {}, S = 1) {
  return Math.ceil(head / (PER_CALL.head * S)) + Math.ceil(full / (PER_CALL.full * S));
}

const POWERS = Object.freeze([1, 2, 4, 8, 16, 32, 64]);

/** The smallest power of 2 S in 1..64 whose calls per tick fit 75% of maxPollCalls (64 when none does). */
export function strideFor(counts, maxPollCalls) {
  const planned = Math.max(1, Math.floor(PLANNED_SHARE * maxPollCalls));
  return POWERS.find((S) => callsFor(counts, S) <= planned) ?? MAX_STRIDE;
}

/** The stride Watch reads with: strideFor, doubled while mainnet reads go to the public RPCs (no Helius key, the
 *  daily credit cap reached, or the backoff after a 429), at most 64. */
export function nextStride({ counts, maxPollCalls, mode = 'helius' }) {
  return Math.min(MAX_STRIDE, strideFor(counts, maxPollCalls) * (mode === 'public' ? 2 : 1));
}

/** The buckets a tick reads at `minute` (minutes since the epoch) with stride S: { b in 0..63 : b % S == minute % S }. */
export function bucketsFor(minute, S) {
  const s = POWERS.includes(S) ? S : 1;
  const out = [];
  for (let b = ((minute % s) + s) % s; b < BUCKETS; b += s) out.push(b);
  return out;
}

/** Helius credits a day for polling alone: 1440 ticks times the calls per tick (each call costs 1 credit). */
export function dailyPollCredits(counts, S) {
  return 1440 * callsFor(counts, S);
}
