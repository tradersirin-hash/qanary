import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bytesToBase64 } from './bytes.mjs';
import { anySignal, createReaders, createRpc, endpointOrigin, RpcBudgetError, RpcError } from './rpc.mjs';
import { KEYS } from './fixtures/vectors.mjs';

// A keyed endpoint: its path and query must never show up in a log line or an error.
const KEYED = 'https://keyed.example/rpc/v1?api-key=SECRET-KEY-123';
const PUBLIC = 'https://public.example';
const HISTORY = 'https://history.example';

/** A fetch that answers from `route(url, body)`: a reply object { status, body, headers } or a thrown error. */
function fakeFetch(route) {
  const calls = [];
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body, init });
    const reply = await route(url, body, calls.length);
    return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status ?? 200, headers: reply.headers ?? {} });
  };
  return { fetch, calls };
}
const ok = (result) => ({ body: { jsonrpc: '2.0', id: 1, result } });
const rpcError = (code, message = 'error') => ({ body: { jsonrpc: '2.0', id: 1, error: { code, message } } });

function setup(route, options = {}) {
  const { fetch, calls } = fakeFetch(route);
  const sleeps = [];
  const logs = [];
  const rpc = createRpc({
    endpoints: [KEYED, PUBLIC], fetch, sleep: async (ms) => void sleeps.push(ms), retryMs: [10, 20], minGapMs: 0, log: (line) => logs.push(line), ...options,
  });
  return { rpc, calls, sleeps, logs };
}

beforeEach(() => {
  // No test may reach the network: only the injected fake fetch answers.
  vi.stubGlobal('fetch', () => {
    throw new Error('network access in a test');
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('createRpc', () => {
  it('sends one JSON-RPC request and returns its result', async () => {
    const { rpc, calls } = setup(() => ok({ value: 42 }));
    expect(await rpc.call('getSlot', [{ commitment: 'finalized' }])).toEqual({ value: 42 });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(KEYED);
    expect(calls[0].body).toEqual({ jsonrpc: '2.0', id: 1, method: 'getSlot', params: [{ commitment: 'finalized' }] });
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.headers['content-type']).toBe('application/json');
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
    expect(rpc.stats).toEqual({ rpc_calls: 1, retries: 0, fallbacks: 0 });
    expect(rpc.lastEndpoint()).toBe('https://keyed.example');
  });

  it('refuses any method outside the read list before a request', async () => {
    const { rpc, calls } = setup(() => ok(null));
    for (const method of ['sendTransaction', 'requestAirdrop', 'simulateTransaction', 'getBalance']) {
      await expect(rpc.call(method, [])).rejects.toThrow(RpcError);
    }
    expect(calls).toHaveLength(0);
    expect(rpc.stats.rpc_calls).toBe(0);
  });

  it('retries 429 after the longer of its schedule and Retry-After', async () => {
    const { rpc, calls, sleeps } = setup((url, body, n) => (n === 1 ? { status: 429, headers: { 'retry-after': '3' } } : ok('done')));
    expect(await rpc.call('getSlot', [])).toBe('done');
    expect(calls.map((c) => c.url)).toEqual([KEYED, KEYED]);
    expect(sleeps).toEqual([3000]);
    expect(rpc.stats).toEqual({ rpc_calls: 2, retries: 1, fallbacks: 0 });
  });

  it('retries a retryable JSON-RPC code on the same endpoint, then falls back', async () => {
    const { rpc, calls, sleeps, logs } = setup((url) => (url === KEYED ? rpcError(-32005, 'node is behind') : ok('fallback')));
    expect(await rpc.call('getAccountInfo', [KEYS.pda, { encoding: 'base64' }])).toBe('fallback');
    expect(calls.map((c) => c.url)).toEqual([KEYED, KEYED, KEYED, PUBLIC]);
    expect(sleeps).toEqual([10, 20]);
    expect(rpc.stats).toEqual({ rpc_calls: 4, retries: 2, fallbacks: 1 });
    expect(rpc.lastEndpoint()).toBe(PUBLIC);
    expect(logs).toEqual(['getAccountInfo: falling back to https://public.example after: getAccountInfo on https://keyed.example: -32005 node is behind']);
  });

  it('falls back at once on an error that a retry cannot fix', async () => {
    for (const reply of [rpcError(-32602, 'invalid params'), { status: 403 }, { status: 400 }]) {
      const { rpc, calls, sleeps } = setup((url) => (url === KEYED ? reply : ok('fallback')));
      expect(await rpc.call('getTokenSupply', [KEYS.singleKey])).toBe('fallback');
      expect(calls.map((c) => c.url)).toEqual([KEYED, PUBLIC]);
      expect(sleeps).toEqual([]);
    }
  });

  it('throws the last error with its status or code when every endpoint fails', async () => {
    const { rpc } = setup((url) => (url === KEYED ? { status: 503 } : rpcError(-32602, 'invalid params')));
    const error = await rpc.call('getSlot', []).catch((e) => e);
    expect(error).toBeInstanceOf(RpcError);
    expect(error).toMatchObject({ method: 'getSlot', endpoint: PUBLIC, code: -32602, status: null });
    expect(error.message).toBe('getSlot on https://public.example: -32602 invalid params');
    const http = await setup(() => ({ status: 429 })).rpc.call('getSlot', []).catch((e) => e);
    expect(http).toMatchObject({ status: 429, endpoint: PUBLIC });
  });

  it('retries network errors and timeouts, and never shows a keyed URL', async () => {
    const leaks = [];
    const { rpc, logs } = setup((url) => {
      if (url === KEYED) throw new TypeError(`fetch failed for ${url}`);
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    }, { timeoutMs: 8000 });
    const error = await rpc.call('getMultipleAccounts', [[KEYS.pda]]).catch((e) => e);
    expect(error).toBeInstanceOf(RpcError);
    expect(error.message).toBe('getMultipleAccounts on https://public.example: timed out after 8000 ms');
    expect(rpc.stats).toEqual({ rpc_calls: 6, retries: 4, fallbacks: 1 });
    expect(logs[0]).toBe('getMultipleAccounts: falling back to https://public.example after: getMultipleAccounts on https://keyed.example: fetch failed for https://keyed.example');
    leaks.push(error.message, JSON.stringify(error), ...logs);
    // A JSON-RPC error message that echoes the URL is redacted too.
    const echo = setup((url) => rpcError(-32602, `bad request to ${url}`), { endpoints: [KEYED] });
    const echoed = await echo.rpc.call('getSlot', []).catch((e) => e);
    leaks.push(echoed.message);
    for (const text of leaks) {
      expect(text).not.toContain('SECRET-KEY-123');
      expect(text).not.toContain('/rpc/v1');
    }
  });

  it('retries a body that is not JSON', async () => {
    let n = 0;
    const rpc = createRpc({
      endpoints: [PUBLIC], retryMs: [0], minGapMs: 0, sleep: async () => {},
      fetch: async () => (++n === 1 ? new Response('<html>busy</html>', { status: 200 }) : new Response(JSON.stringify({ result: 7 }))),
    });
    expect(await rpc.call('getSlot', [])).toBe(7);
    expect(rpc.stats.retries).toBe(1);
  });

  it('stops at maxCalls HTTP requests, retries and fallbacks included', async () => {
    const { rpc, calls } = setup(() => ({ status: 500 }), { maxCalls: 4 });
    await expect(rpc.call('getSlot', [])).rejects.toThrow(RpcBudgetError);
    expect(calls).toHaveLength(4); // 3 on the keyed endpoint, 1 on the fallback
    await expect(rpc.call('getSlot', [])).rejects.toBeInstanceOf(RpcBudgetError);
    expect(calls).toHaveLength(4);
    expect(rpc.stats.rpc_calls).toBe(4);
  });

  it('reads history from the history endpoints', async () => {
    const { rpc, calls } = setup(() => ok([]), { historyEndpoints: [HISTORY, PUBLIC] });
    await rpc.call('getSignaturesForAddress', [KEYS.pda, { limit: 10 }], { history: true });
    await rpc.call('getAccountInfo', [KEYS.pda, {}]);
    expect(calls.map((c) => c.url)).toEqual([HISTORY, KEYED]);
  });

  it('spaces requests by minGapMs, which may depend on the endpoint', async () => {
    const gaps = [];
    const { rpc, sleeps } = setup(() => ok(1), {
      minGapMs: (url) => {
        gaps.push(endpointOrigin(url));
        return 60_000;
      },
    });
    await rpc.call('getSlot', []);
    await rpc.call('getSlot', []);
    expect(sleeps).toHaveLength(1);
    expect(sleeps[0]).toBeGreaterThan(59_000);
    expect(sleeps[0]).toBeLessThanOrEqual(60_000);
    expect(gaps).toEqual(['https://keyed.example', 'https://keyed.example']);
  });

  it('needs endpoints and keeps nothing between clients', async () => {
    expect(() => createRpc({ endpoints: [] })).toThrow(TypeError);
    expect(() => createRpc()).toThrow(TypeError);
    const first = setup(() => ok(1));
    const second = setup(() => ok(1));
    await first.rpc.call('getSlot', []);
    expect(second.rpc.stats.rpc_calls).toBe(0);
    expect(second.rpc.lastEndpoint()).toBeNull();
  });

  it('names an endpoint by its origin', () => {
    expect(endpointOrigin(KEYED)).toBe('https://keyed.example');
    expect(endpointOrigin('https://solana-rpc.publicnode.com')).toBe('https://solana-rpc.publicnode.com');
    expect(endpointOrigin('not a url')).toBe('an endpoint URL that does not parse');
  });
});

/** A fetch that never answers: it rejects with the reason of its init signal once that aborts. */
function hangingFetch(calls, onStart = () => {}) {
  return (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), init });
    onStart(calls.length);
    return new Promise((resolve, reject) => {
      if (init.signal.aborted) reject(init.signal.reason);
      init.signal.addEventListener('abort', () => reject(init.signal.reason));
    });
  };
}

describe('createRpc with a signal', () => {
  it('throws a cancelled RpcError and makes no request once the signal has aborted', async () => {
    const controller = new AbortController();
    controller.abort(new Error('the scan was replaced'));
    const { rpc, calls } = setup(() => ok(1), { signal: controller.signal });
    const error = await rpc.call('getSlot', []).catch((e) => e);
    expect(error).toBeInstanceOf(RpcError);
    expect(error).toMatchObject({ code: 'cancelled', method: 'getSlot', endpoint: 'https://keyed.example' });
    expect(error.message).toBe('getSlot on https://keyed.example: cancelled');
    expect(calls).toHaveLength(0);
    expect(rpc.stats).toEqual({ rpc_calls: 0, retries: 0, fallbacks: 0 });
  });

  it('aborts a request in flight and neither retries it nor falls back', async () => {
    const controller = new AbortController();
    const calls = [];
    const logs = [];
    const sleeps = [];
    const rpc = createRpc({
      endpoints: [KEYED, PUBLIC], retryMs: [10, 20], minGapMs: 0, sleep: async (ms) => void sleeps.push(ms), log: (line) => logs.push(line),
      fetch: hangingFetch(calls, () => queueMicrotask(() => controller.abort(new Error('cancelled by the page')))), signal: controller.signal,
    });
    const error = await rpc.call('getTransaction', ['sig', {}]).catch((e) => e);
    expect(error).toMatchObject({ name: 'RpcError', code: 'cancelled', endpoint: 'https://keyed.example' });
    expect(calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
    expect(logs).toEqual([]);
    expect(rpc.stats).toEqual({ rpc_calls: 1, retries: 0, fallbacks: 0 });
    // The request's own signal carried the abort.
    expect(calls[0].init.signal.aborted).toBe(true);
  });

  it('stops at a retry when the signal aborts during the wait, and after an error before falling back', async () => {
    const controller = new AbortController();
    const { rpc, calls, logs } = setup(() => ({ status: 503 }), { signal: controller.signal, sleep: async () => controller.abort() });
    await expect(rpc.call('getSlot', [])).rejects.toMatchObject({ code: 'cancelled' });
    expect(calls).toHaveLength(1);
    expect(logs).toEqual([]);

    const second = new AbortController();
    const refused = setup(() => {
      second.abort();
      return rpcError(-32602, 'invalid params');
    }, { signal: second.signal });
    await expect(refused.rpc.call('getSlot', [])).rejects.toMatchObject({ code: 'cancelled' });
    expect(refused.calls).toHaveLength(1);
    expect(refused.rpc.stats.fallbacks).toBe(0);
    expect(refused.logs).toEqual([]);
  });

  it('still retries a request that timed out on its own', async () => {
    const controller = new AbortController();
    const calls = [];
    const rpc = createRpc({ endpoints: [PUBLIC], retryMs: [0], minGapMs: 0, sleep: async () => {}, timeoutMs: 20, fetch: hangingFetch(calls), signal: controller.signal });
    const error = await rpc.call('getSlot', []).catch((e) => e);
    expect(error).toMatchObject({ name: 'RpcError', code: null });
    expect(error.message).toBe('getSlot on https://public.example: timed out after 20 ms');
    expect(calls).toHaveLength(2);
    expect(rpc.stats.retries).toBe(1);
    expect(controller.signal.aborted).toBe(false);
  });

  it('answers as before when the signal never aborts', async () => {
    const controller = new AbortController();
    const { rpc, calls } = setup(() => ok({ value: 1 }), { signal: controller.signal });
    expect(await rpc.call('getSlot', [])).toEqual({ value: 1 });
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
    expect(calls[0].init.signal).not.toBe(controller.signal);
    controller.abort();
    expect(calls[0].init.signal.aborted).toBe(true);
  });

  it('without a signal gives each request its own timeout signal, as before', async () => {
    const { rpc, calls } = setup(() => ok(1));
    await rpc.call('getSlot', []);
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
    expect(calls[0].init.signal.aborted).toBe(false);
    const hung = [];
    const timed = createRpc({ endpoints: [PUBLIC], retryMs: [], minGapMs: 0, timeoutMs: 20, fetch: hangingFetch(hung) });
    await expect(timed.call('getSlot', [])).rejects.toThrow('getSlot on https://public.example: timed out after 20 ms');
    expect(hung[0].init.signal.reason?.name).toBe('TimeoutError');
  });
});

describe('anySignal', () => {
  /** Runs `body` once with the runtime's AbortSignal.any and once without it. */
  async function bothWays(body) {
    expect(typeof AbortSignal.any).toBe('function');
    await body();
    const any = AbortSignal.any;
    AbortSignal.any = undefined;
    try {
      await body();
    } finally {
      AbortSignal.any = any;
    }
  }

  it('aborts with the reason of the first signal that aborts, skipping null and undefined', () =>
    bothWays(() => {
      const a = new AbortController();
      const b = new AbortController();
      const signal = anySignal([null, a.signal, undefined, b.signal]);
      expect(signal.aborted).toBe(false);
      const reason = new Error('b first');
      b.abort(reason);
      expect(signal.aborted).toBe(true);
      expect(signal.reason).toBe(reason);
      a.abort(new Error('a later'));
      expect(signal.reason).toBe(reason);
    }));

  it('is aborted at once when a signal already is, and never with no signals', () =>
    bothWays(() => {
      const done = new AbortController();
      done.abort('gone');
      const signal = anySignal([new AbortController().signal, done.signal]);
      expect(signal.aborted).toBe(true);
      expect(signal.reason).toBe('gone');
      expect(anySignal([]).aborted).toBe(false);
      expect(anySignal([null, undefined]).aborted).toBe(false);
    }));

  it('follows a timeout signal', () =>
    bothWays(async () => {
      const signal = anySignal([new AbortController().signal, AbortSignal.timeout(5)]);
      await new Promise((resolve) => signal.addEventListener('abort', resolve));
      expect(signal.reason?.name).toBe('TimeoutError');
    }));
});

describe('createReaders', () => {
  const bytes = Uint8Array.of(3, 0, 0, 0, 9);
  const value = (b = bytes, extra = {}) => ({ owner: KEYS.pda, executable: false, lamports: 1_000_000, space: 200, data: [bytesToBase64(b), 'base64'], rentEpoch: 0, ...extra });
  /** A fake rpc: `reply(method, params)` gives the result. */
  const fakeRpc = (reply) => {
    const calls = [];
    return { calls, call: async (method, params) => (calls.push({ method, params }), reply(method, params)) };
  };

  it('caches jsonParsed and whole-account reads per reader, and decodes base64', async () => {
    const rpc = fakeRpc((method, [, config]) => ({ context: { slot: 5 }, value: config.encoding === 'jsonParsed' ? { owner: KEYS.pda, data: { parsed: { type: 'mint' } } } : value() }));
    const readers = createReaders(rpc);
    expect(await readers.readParsed(KEYS.singleKey)).toEqual({ owner: KEYS.pda, data: { parsed: { type: 'mint' } } });
    await readers.readParsed(KEYS.singleKey);
    expect(await readers.readBytes(KEYS.singleKey)).toEqual({ owner: KEYS.pda, executable: false, lamports: 1_000_000, space: 200, bytes });
    await readers.readBytes(KEYS.singleKey);
    expect(rpc.calls).toEqual([
      { method: 'getAccountInfo', params: [KEYS.singleKey, { encoding: 'jsonParsed' }] },
      { method: 'getAccountInfo', params: [KEYS.singleKey, { encoding: 'base64' }] },
    ]);
    // Another reader, such as the next cron run's, reads again.
    await createReaders(rpc).readBytes(KEYS.singleKey);
    expect(rpc.calls).toHaveLength(3);
  });

  it('reads a head slice every time and returns null for no account', async () => {
    const rpc = fakeRpc((method, [a]) => ({ context: { slot: 5 }, value: a === KEYS.burned ? null : value(bytes, { space: undefined }) }));
    const readers = createReaders(rpc);
    expect(await readers.readHead(KEYS.pda, 45)).toMatchObject({ bytes, space: null });
    await readers.readHead(KEYS.pda, 45);
    expect(await readers.readHead(KEYS.burned, 45)).toBeNull();
    expect(rpc.calls[0]).toEqual({ method: 'getAccountInfo', params: [KEYS.pda, { encoding: 'base64', dataSlice: { offset: 0, length: 45 } }] });
    expect(rpc.calls).toHaveLength(3);
  });

  it('reads many accounts in one call, in order, with the slot', async () => {
    const rpc = fakeRpc(() => ({ context: { slot: 466_443_963 }, value: [value(), null] }));
    const { readMany } = createReaders(rpc);
    const read = await readMany([KEYS.pda, KEYS.singleKey], { dataSlice: { offset: 0, length: 82 } });
    expect(read).toEqual({ slot: 466_443_963, accounts: [{ owner: KEYS.pda, executable: false, lamports: 1_000_000, space: 200, bytes }, null] });
    expect(rpc.calls).toEqual([{ method: 'getMultipleAccounts', params: [[KEYS.pda, KEYS.singleKey], { encoding: 'base64', commitment: 'finalized', dataSlice: { offset: 0, length: 82 } }] }]);
  });

  it('passes jsonParsed values through and asks nothing for no addresses', async () => {
    const parsed = { owner: KEYS.pda, data: { parsed: { type: 'multisig' } } };
    const rpc = fakeRpc(() => ({ context: { slot: 1 }, value: [parsed] }));
    const { readMany } = createReaders(rpc);
    expect(await readMany([KEYS.pda], { encoding: 'jsonParsed', commitment: 'confirmed' })).toEqual({ slot: 1, accounts: [parsed] });
    expect(rpc.calls[0].params[1]).toEqual({ encoding: 'jsonParsed', commitment: 'confirmed' });
    expect(await readMany([])).toEqual({ slot: null, accounts: [] });
    expect(rpc.calls).toHaveLength(1);
  });

  it('fails the batch on a short reply, malformed data or more than 100 addresses', async () => {
    const short = createReaders(fakeRpc(() => ({ context: { slot: 1 }, value: [null] })));
    await expect(short.readMany([KEYS.pda, KEYS.singleKey])).rejects.toThrow(RpcError);
    const none = createReaders(fakeRpc(() => ({ context: { slot: 1 } })));
    await expect(none.readMany([KEYS.pda])).rejects.toThrow(RpcError);
    const malformed = createReaders(fakeRpc(() => ({ context: { slot: 1 }, value: [{ owner: KEYS.pda, data: { parsed: {} } }] })));
    await expect(malformed.readMany([KEYS.pda])).rejects.toThrow(RpcError);
    const rpc = fakeRpc(() => ({ context: { slot: 1 }, value: [] }));
    await expect(createReaders(rpc).readMany(Array.from({ length: 101 }, () => KEYS.pda))).rejects.toThrow(RangeError);
    expect(rpc.calls).toHaveLength(0);
  });

  it('works end to end on createRpc', async () => {
    const { rpc, calls } = setup((url, body) => ok({ context: { slot: 9 }, value: body.params[0].map(() => value()) }));
    const { readMany } = createReaders(rpc);
    expect((await readMany([KEYS.pda, KEYS.pda], { dataSlice: { offset: 0, length: 5 } })).accounts).toHaveLength(2);
    expect(calls[0].body.method).toBe('getMultipleAccounts');
  });
});
