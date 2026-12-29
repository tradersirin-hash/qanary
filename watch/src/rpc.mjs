// Watch's RPC endpoints on top of the engine's read-only client (app/src/lib/authority/rpc.mjs): Helius first on
// mainnet while the daily credit cap and the backoff allow, the public RPCs otherwise, one retry of a failed call on
// the next endpoint, an 8 s timeout and no retries on the same endpoint. A request is not started once the tick's
// deadline has passed (see index.mjs), so a tick ends inside its lease.
// Every request takes one subrequest from the invocation's budget. Endpoint URLs carry the Helius key, so nothing
// here logs or returns a URL: errors name origins only (the engine redacts them).

import { MAX_MULTIPLE_ACCOUNTS } from '../../app/src/lib/authority/constants.mjs';
import { createReaders, createRpc, RpcError } from '../../app/src/lib/authority/rpc.mjs';
import { TYPED_TX_VERSION } from '../../app/src/lib/authority/typedSigner.mjs';
import { BudgetError } from './budget.mjs';

export const RPC_TIMEOUT_MS = 8000;
/** How long mainnet reads stay off Helius after it answers 429 or -32005, or refuses the key (401, 402, 403). */
export const BACKOFF_MS = 3600000;
/** A mainnet reply more than this many slots below the highest slot seen comes from a node that is behind. */
export const SLOT_LAG = 150;
/** Mainnet retries on the next endpoint per invocation (the subrequest plan holds 2). */
export const MAX_FALLBACKS = 2;
/** meta keys the chain reads. */
export const RPC_META_KEYS = Object.freeze(['rpc_day', 'rpc_credits', 'rpc_mode', 'backoff_until', 'max_slot']);

const DAY_MS = 86400000;
const dayOf = (now) => Math.floor(now / DAY_MS);
/** Rate limits: HTTP 429, Helius's -32005, and the JSON-RPC code 429 some public nodes send. */
const isRateLimit = (e) => e instanceof RpcError && (e.status === 429 || e.code === -32005 || e.code === 429);
/** A refused key: HTTP 401, 402 or 403 (revoked or rotated, restricted to other domains, or a suspended account).
 *  It does not pass on its own, so it is treated like a rate limit, with its own notice. */
const isRefused = (e) => e instanceof RpcError && (e.status === 401 || e.status === 402 || e.status === 403);
/** Errors of Watch's own making (an oversized request, a bug): thrown at once, never retried on another endpoint. */
const isOwnError = (e) => e instanceof RangeError || e instanceof TypeError;

/**
 * Where mainnet reads go: { mode: 'helius' | 'public', reason: null | 'no_key' | 'cap' | 'backoff', usedToday } (a
 * refused key stores a backoff too, so later ticks read 'backoff').
 * usedToday is meta.rpc_credits when meta.rpc_day is today (UTC), else 0.
 */
export function rpcMode(meta, config, now) {
  const usedToday = Number(meta?.rpc_day) === dayOf(now) ? Number(meta?.rpc_credits ?? 0) || 0 : 0;
  if (!config.heliusKey) return { mode: 'public', reason: 'no_key', usedToday };
  if (Number(meta?.backoff_until ?? 0) > now) return { mode: 'public', reason: 'backoff', usedToday };
  if (usedToday >= config.limits.dailyCreditCap) return { mode: 'public', reason: 'cap', usedToday };
  return { mode: 'helius', reason: null, usedToday };
}

/**
 * The Helius credits a tick adds to today's count (store.commitTick's `credits`), so that an idle tick still writes
 * only its lease row: a tick that writes anyway adds what it spent; an idle tick adds nothing, except every 10th
 * minute, when it adds 10 times what it spent, since the idle ticks before it read the same buckets' worth. The
 * count can run a little high (a writing tick inside the 10 minutes is counted twice), never far low; the webhook's
 * /watch reads are counted exactly (store.recordCredits).
 */
export function creditsToCommit(used, { minute, writing = false }) {
  if (!(used > 0)) return 0;
  if (minute % 10 === 0) return used * 10;
  return writing ? used : 0;
}

/**
 * The RPC sides of one invocation.
 * - mainnet: { getMultiple(addrs, { dataSlice, keep }), signatures(addr, { until, limit, keep }),
 *   transaction(sig, { keep }) }, with the fallback and the slot-lag check (a reply below max_slot − 150 is tried on
 *   the next endpoint).
 * - devnet: the same methods on Helius devnet; devnetConfirm: on DEVNET_PUBLIC_RPC. Without a key, devnet is on
 *   DEVNET_PUBLIC_RPC and devnetConfirm is null.
 * getMultiple returns { slot, accounts } (accounts as the engine's readMany decodes them, null for none), signatures
 * the getSignaturesForAddress entries, transaction the getTransaction reply ('json', up to version 2) or null. All read
 * at finalized commitment. `keep` is passed to budget.take: a call that would leave fewer subrequests throws
 * BudgetError instead of spending one.
 * - credits(): { usedToday, used, mode, reason }; `used` counts Helius requests of this invocation (devnet ones too,
 *   since it is not documented whether they cost credits).
 * - metaUpdates({ includeSlot }): meta keys to commit (rpc_mode when it changed, backoff_until when set, max_slot
 *   when includeSlot and it rose); credits go through store.creditStatements.
 * - notices(): [{ code: 'rpc_cap' | 'rpc_backoff' | 'rpc_refused' }] when this invocation moved mainnet reads off
 *   Helius.
 * Off Helius: a rate limit or a refused key moves mainnet reads to the public RPCs for BACKOFF_MS (stored, with a
 * notice); any other failed Helius request moves the rest of this invocation's mainnet reads there, so the fallback
 * allowance is not spent batch after batch on an endpoint that is failing. options.deadline and options.clock: no
 * request starts once clock() reaches the deadline (it throws BudgetError('time') instead).
 */
export function createChain(config, budget, meta = {}, { now = Date.now(), fetch = globalThis.fetch, log = () => {}, maxFallbacks = MAX_FALLBACKS, deadline = Infinity, clock = () => Date.now() } = {}) {
  const start = rpcMode(meta, config, now);
  let mode = start.mode;
  let reason = start.reason;
  const cap = config.limits.dailyCreditCap;
  const helius = config.heliusKey ? config.mainnet[0] : null;
  const heliusDevnet = config.heliusKey ? config.devnet.primary : null;
  const confirmUrl = config.devnet.confirm ?? null;
  const publicMainnet = config.mainnetPublic ?? config.mainnet;
  let used = 0;
  let backoffUntil = null;
  let refusedStatus = null;
  let heliusFailed = false;
  let fallbacks = 0;
  const startSlot = Number(meta?.max_slot) || 0;
  let maxSlot = startSlot;
  const clients = new Map();

  function client(url) {
    if (!clients.has(url)) {
      const rpc = createRpc({ endpoints: [url], retryMs: [], timeoutMs: RPC_TIMEOUT_MS, minGapMs: 0, fetch, log });
      clients.set(url, { rpc, readers: createReaders(rpc) });
    }
    return clients.get(url);
  }

  function spend(keep) {
    if (deadline !== Infinity && clock() >= deadline) throw new BudgetError('time');
    if (budget && !budget.take('rpc', 1, { keep })) throw new BudgetError('rpc');
  }

  function offHelius(why) {
    if (mode === 'public') return;
    mode = 'public';
    reason = why;
  }

  /** Runs `fn(client)` on each endpoint in turn until one answers and `check` accepts the answer. */
  async function run(urls, fn, { keep = 0, check = null, fallbackLimit = Infinity } = {}) {
    let lastError = null;
    let tried = 0;
    for (const url of urls) {
      if (url === helius && mode !== 'helius') continue;
      if (url === helius && start.usedToday + used >= cap) {
        offHelius('cap');
        continue;
      }
      if (tried > 0) {
        if (fallbacks >= fallbackLimit) break;
        fallbacks++;
      }
      tried++;
      spend(keep);
      if (url === helius || url === heliusDevnet) used++;
      try {
        const result = await fn(client(url));
        const problem = check?.(result);
        if (!problem) return result;
        lastError = new RpcError(problem, { method: 'getMultipleAccounts' });
      } catch (e) {
        if (e instanceof BudgetError || isOwnError(e)) throw e;
        lastError = e;
        if (url === helius) {
          if (isRateLimit(e) || isRefused(e)) {
            backoffUntil = now + BACKOFF_MS;
            if (isRefused(e)) refusedStatus = e.status;
            offHelius(isRefused(e) ? 'refused' : 'backoff');
          } else heliusFailed = true;
        }
      }
    }
    throw lastError ?? new RpcError('no endpoint left to read from');
  }

  const multiple = (addrs, dataSlice) => (c) => c.readers.readMany(addrs, { dataSlice, commitment: 'finalized' });
  const sigs = (addr, until, limit) => (c) => c.rpc.call('getSignaturesForAddress', [addr, { limit, commitment: 'finalized', ...(until ? { until } : {}) }]);
  const tx = (sig) => (c) => c.rpc.call('getTransaction', [sig, { encoding: 'json', commitment: 'finalized', maxSupportedTransactionVersion: TYPED_TX_VERSION }]);

  /** A side over fixed endpoints (devnet) or over the endpoints of the current mode (mainnet). */
  function side(endpoints, { lagCheck = false, fallbackLimit = Infinity } = {}) {
    const urls = typeof endpoints === 'function' ? endpoints : () => endpoints;
    return {
      async getMultiple(addrs, { dataSlice, keep = 0 } = {}) {
        if (addrs.length > MAX_MULTIPLE_ACCOUNTS) throw new RangeError(`getMultipleAccounts takes at most ${MAX_MULTIPLE_ACCOUNTS} addresses`);
        const check = lagCheck
          ? (r) => (maxSlot > 0 && r.slot !== null && r.slot < maxSlot - SLOT_LAG ? `reply at slot ${r.slot} is more than ${SLOT_LAG} slots below ${maxSlot}` : null)
          : null;
        const result = await run(urls(), multiple(addrs, dataSlice), { keep, check, fallbackLimit });
        if (lagCheck && result.slot !== null && result.slot > maxSlot) maxSlot = result.slot;
        return result;
      },
      signatures: (addr, { until = null, limit = 21, keep = 0 } = {}) => run(urls(), sigs(addr, until, limit), { keep, fallbackLimit }),
      transaction: (sig, { keep = 0 } = {}) => run(urls(), tx(sig), { keep, fallbackLimit }),
    };
  }

  const mainnetUrls = () => (mode === 'helius' && !heliusFailed ? [helius, publicMainnet[0]] : [...publicMainnet]);

  return {
    mainnet: side(mainnetUrls, { lagCheck: true, fallbackLimit: maxFallbacks }),
    devnet: side([config.devnet.primary]),
    devnetConfirm: confirmUrl ? side([confirmUrl]) : null,
    credits: () => ({ usedToday: start.usedToday + used, used, mode, reason }),
    maxSlot: () => maxSlot,
    metaUpdates({ includeSlot = false } = {}) {
      const out = {};
      if (meta?.rpc_mode !== mode) out.rpc_mode = mode;
      if (backoffUntil !== null) out.backoff_until = String(backoffUntil);
      if (includeSlot && maxSlot > startSlot) out.max_slot = String(maxSlot);
      return out;
    },
    notices() {
      if (mode !== 'public' || meta?.rpc_mode === 'public' || !['cap', 'backoff', 'refused'].includes(reason)) return [];
      if (reason === 'cap') return [{ code: 'rpc_cap' }];
      const until = backoffUntil ?? Number(meta?.backoff_until ?? 0);
      return [reason === 'refused' ? { code: 'rpc_refused', status: refusedStatus, until } : { code: 'rpc_backoff', until }];
    },
  };
}
