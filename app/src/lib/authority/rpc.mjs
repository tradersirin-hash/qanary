// Read-only JSON-RPC with injected endpoints, transport and budget, and account readers on top of it. Everything a
// run accumulates (stats, pacing, caches) lives in the objects these functions return, never in the module, so a
// Worker isolate that serves many cron runs starts each one fresh.

import { MAX_MULTIPLE_ACCOUNTS, READ_METHODS, RETRYABLE_RPC_CODES } from './constants.mjs';
import { base64ToBytes } from './bytes.mjs';

/** Thrown by a call once the run has spent its `maxCalls` HTTP requests. */
export class RpcBudgetError extends Error {
  constructor(maxCalls) {
    super(`RPC budget spent: ${maxCalls} requests`);
    this.name = 'RpcBudgetError';
    this.maxCalls = maxCalls;
  }
}

/** A refused method, an HTTP or JSON-RPC error, a network failure or a malformed reply. The message names the
 *  endpoint by its origin only, since a keyed RPC URL carries its key in the path or query. */
export class RpcError extends Error {
  constructor(message, { method = null, endpoint = null, status = null, code = null } = {}) {
    super(message);
    this.name = 'RpcError';
    this.method = method;
    this.endpoint = endpoint;
    this.status = status;
    this.code = code;
  }
}

/** The origin of an endpoint URL, which is all that logs and errors may show of it. */
export function endpointOrigin(url) {
  try {
    return new URL(url).origin;
  } catch {
    return 'an endpoint URL that does not parse';
  }
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** One AbortSignal that aborts when any of `signals` does (null and undefined are skipped), with that signal's
 *  reason: AbortSignal.any when the runtime has it, otherwise listeners on a new AbortController, which are removed
 *  once it aborts. */
export function anySignal(signals) {
  const list = (Array.isArray(signals) ? signals : []).filter((s) => s !== null && s !== undefined);
  if (typeof AbortSignal.any === 'function') return AbortSignal.any(list);
  const controller = new AbortController();
  const done = list.find((s) => s.aborted);
  if (done) {
    controller.abort(done.reason);
    return controller.signal;
  }
  const listeners = list.map((s) => {
    const listener = () => {
      for (const [other, l] of listeners) other.removeEventListener('abort', l);
      controller.abort(s.reason);
    };
    s.addEventListener('abort', listener);
    return [s, listener];
  });
  return controller.signal;
}

/**
 * A JSON-RPC client that only reads.
 * - `endpoints` are tried in order (fallbacks); `call(..., { history: true })` uses `historyEndpoints` instead.
 * - Each endpoint gets `retryMs.length` retries on network errors, timeouts, HTTP 429 and 5xx, and the JSON-RPC
 *   codes in RETRYABLE_RPC_CODES, waiting `retryMs[attempt]` or the server's Retry-After, whichever is longer.
 * - `minGapMs` (a number, or a function of the endpoint URL) spaces requests of this client apart.
 * - `maxCalls` caps the HTTP requests of the run, retries and fallbacks included; past it a call throws
 *   RpcBudgetError before any request.
 * - Methods outside READ_METHODS throw before any request. `log` receives one line per fallback, naming endpoints
 *   by origin only.
 * - `signal` (an AbortSignal, optional) cancels the client: once it aborts, a call throws an RpcError with code
 *   'cancelled' before any further request or retry, and a request in flight is aborted and not retried on any
 *   endpoint. Each request then aborts on `signal` or its own `timeoutMs`, whichever comes first; a request that
 *   timed out on its own is retried as before. Without `signal` each request aborts on `timeoutMs` alone.
 * Returns { call, stats: { rpc_calls, retries, fallbacks }, lastEndpoint() }, where lastEndpoint() is the origin of
 * the endpoint that answered the latest successful call (null before one).
 */
export function createRpc({
  endpoints,
  historyEndpoints = endpoints,
  fetch = globalThis.fetch,
  sleep = defaultSleep,
  retryMs = [1000, 2000, 4000, 8000, 15000],
  timeoutMs = 45000,
  minGapMs = 150,
  maxCalls = Infinity,
  headers = { 'content-type': 'application/json', accept: 'application/json' },
  log = () => {},
  signal = null,
} = {}) {
  if (!Array.isArray(endpoints) || endpoints.length === 0) throw new TypeError('createRpc needs at least one endpoint');
  if (!Array.isArray(historyEndpoints) || historyEndpoints.length === 0) throw new TypeError('createRpc needs at least one history endpoint');
  const stats = { rpc_calls: 0, retries: 0, fallbacks: 0 };
  const gap = typeof minGapMs === 'function' ? minGapMs : () => minGapMs;
  let lastAt = -Infinity;
  let last = null;

  async function call(method, params, { history = false } = {}) {
    if (!READ_METHODS.has(method)) throw new RpcError(`refusing ${method}: the engine only reads`, { method });
    const list = history ? historyEndpoints : endpoints;
    let lastError;
    for (const [n, url] of list.entries()) {
      const where = endpointOrigin(url);
      // Whatever a runtime puts in an error message, the full URL never leaves this function.
      const redact = (text) => String(text).split(url).join(where);
      const cancelled = () => new RpcError(`${method} on ${where}: cancelled`, { method, endpoint: where, code: 'cancelled' });
      if (signal?.aborted) throw cancelled();
      if (n > 0) {
        stats.fallbacks++;
        log(`${method}: falling back to ${where} after: ${lastError?.message ?? lastError}`);
      }
      for (let attempt = 0; ; attempt++) {
        if (signal?.aborted) throw cancelled();
        if (stats.rpc_calls >= maxCalls) throw new RpcBudgetError(maxCalls);
        const pause = lastAt + gap(url) - Date.now();
        if (pause > 0) await sleep(pause);
        if (signal?.aborted) throw cancelled();
        lastAt = Date.now();
        stats.rpc_calls++;
        let retryAfter = 0;
        let retryable = true;
        try {
          const res = await fetch(url, {
            method: 'POST',
            headers,
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
            signal: signal ? anySignal([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
          });
          if (res.ok) {
            const json = await res.json();
            if (!json?.error) {
              last = where;
              return json?.result;
            }
            const { code, message } = json.error;
            lastError = new RpcError(redact(`${method} on ${where}: ${code} ${message}`), { method, endpoint: where, code });
            retryable = RETRYABLE_RPC_CODES.has(code);
          } else {
            lastError = new RpcError(`${method} on ${where}: HTTP ${res.status}`, { method, endpoint: where, status: res.status });
            retryable = res.status === 429 || res.status >= 500;
            retryAfter = Number(res.headers?.get?.('retry-after')) * 1000 || 0;
          }
        } catch (e) {
          // Cancelled by the caller: no retry and no fallback.
          if (signal?.aborted) throw cancelled();
          // A network error, a timeout or a body that is not JSON: retried.
          const what = e?.name === 'TimeoutError' ? `timed out after ${timeoutMs} ms` : redact(e?.message ?? e);
          lastError = new RpcError(`${method} on ${where}: ${what}`, { method, endpoint: where });
        }
        if (!retryable || attempt >= retryMs.length) break;
        if (signal?.aborted) throw cancelled();
        stats.retries++;
        await sleep(Math.max(retryMs[attempt], retryAfter));
      }
    }
    throw lastError;
  }

  return { call, stats, lastEndpoint: () => last };
}

/** An account of a base64 reply as { owner, executable, lamports, space, bytes } (space: the full data length, which
 *  a dataSlice read does not shorten; null if the RPC leaves it out). */
function toAccount(value, method) {
  if (value === null) return null;
  if (!value || !Array.isArray(value.data) || typeof value.data[0] !== 'string') {
    throw new RpcError(`${method}: an account in the reply has no base64 data`, { method });
  }
  return { owner: value.owner, executable: value.executable, lamports: value.lamports, space: value.space ?? null, bytes: base64ToBytes(value.data[0]) };
}

/**
 * Account readers on an rpc from createRpc (or anything with the same `call`). readParsed and readBytes are cached
 * per address for the life of the returned object, as readiness.mjs does within one census run; readHead and
 * readMany always read.
 * - readParsed(a): the jsonParsed getAccountInfo value, or null.
 * - readBytes(a) / readHead(a, len): { owner, executable, lamports, space, bytes } of the whole data or its first
 *   `len` bytes, or null.
 * - readMany(addrs, { encoding, dataSlice, commitment }): one getMultipleAccounts of at most 100 addresses →
 *   { slot, accounts }, accounts in the order asked (decoded as above for base64, raw values otherwise). A reply that
 *   does not hold exactly one entry per address throws.
 */
export function createReaders(rpc) {
  const parsedCache = new Map();
  const bytesCache = new Map();
  const cached = (cache, key, read) => {
    if (!cache.has(key)) cache.set(key, read());
    return cache.get(key);
  };
  const info = async (a, config) => (await rpc.call('getAccountInfo', [a, config])).value;

  return {
    readParsed: (a) => cached(parsedCache, a, () => info(a, { encoding: 'jsonParsed' })),
    readBytes: (a) => cached(bytesCache, a, async () => toAccount(await info(a, { encoding: 'base64' }), 'getAccountInfo')),
    readHead: async (a, len) => toAccount(await info(a, { encoding: 'base64', dataSlice: { offset: 0, length: len } }), 'getAccountInfo'),
    async readMany(addrs, { encoding = 'base64', dataSlice, commitment = 'finalized' } = {}) {
      if (addrs.length > MAX_MULTIPLE_ACCOUNTS) throw new RangeError(`getMultipleAccounts takes at most ${MAX_MULTIPLE_ACCOUNTS} addresses`);
      if (addrs.length === 0) return { slot: null, accounts: [] };
      const result = await rpc.call('getMultipleAccounts', [addrs, { encoding, commitment, ...(dataSlice ? { dataSlice } : {}) }]);
      const value = result?.value;
      if (!Array.isArray(value) || value.length !== addrs.length) {
        throw new RpcError(`getMultipleAccounts: the reply holds ${Array.isArray(value) ? value.length : 'no'} entries for ${addrs.length} addresses`, { method: 'getMultipleAccounts' });
      }
      const slot = Number.isInteger(result.context?.slot) ? result.context.slot : null;
      return { slot, accounts: encoding === 'base64' ? value.map((v) => toAccount(v, 'getMultipleAccounts')) : value };
    },
  };
}
