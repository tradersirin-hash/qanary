// fetch for tests: nothing reaches the network. blockNetwork() makes globalThis.fetch throw, and createFakeFetch()
// answers only the requests a route matches, throws on any other, and records and counts every request (a Worker
// pays one subrequest for each).

/** The URL without its query and with a Telegram token cut out, for messages that may end up in a log. */
export function redactUrl(url) {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname.replace(/\/bot[^/]+/, '/bot<token>')}`;
  } catch {
    return '<an unparsable URL>';
  }
}

/** Replaces globalThis.fetch with one that throws, so a test that forgets a route fails instead of going online. */
export function blockNetwork() {
  globalThis.fetch = async (input) => {
    throw new Error(`network access in a test: ${redactUrl(typeof input === 'string' ? input : input?.url)}`);
  };
}

/** { fetch: 0, d1: 0, total } shared by a fake fetch and a D1 shim, to count a run's subrequests. */
export function createMeter() {
  return {
    fetch: 0,
    d1: 0,
    get total() {
      return this.fetch + this.d1;
    },
  };
}

const tryJson = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

function toResponse(reply) {
  if (reply instanceof Response) return reply;
  const { status = 200, json, text, headers = {} } = reply ?? {};
  const body = text ?? JSON.stringify(json ?? null);
  return new Response(body, { status, headers: { 'content-type': 'application/json', ...headers } });
}

function matches(route, call) {
  const { match } = route;
  if (typeof match === 'function') return match(call);
  if (match instanceof RegExp) return match.test(call.url);
  return call.url.startsWith(match);
}

/**
 * routes: [{ match, respond }], tried in order. `match` is a URL prefix, a RegExp on the URL or a function of the
 * call; `respond(call)` returns a Response, { status, json | text, headers }, or throws to act as a network error.
 * Each call is { url, method, headers, body, json }. The returned fetch has `.calls` and `.count`.
 */
export function createFakeFetch(routes = [], { meter } = {}) {
  const calls = [];
  async function fetch(input, init = {}) {
    const request = input instanceof Request ? input : null;
    const url = request ? request.url : String(input);
    const body = init.body ?? (request ? await request.text() : undefined);
    const call = { url, method: init.method ?? request?.method ?? 'GET', headers: new Headers(init.headers ?? request?.headers), body, json: typeof body === 'string' ? tryJson(body) : undefined };
    calls.push(call);
    if (meter) meter.fetch++;
    for (const route of routes) if (matches(route, call)) return toResponse(await route.respond(call));
    throw new Error(`unrouted fetch: ${call.method} ${redactUrl(url)}`);
  }
  fetch.calls = calls;
  Object.defineProperty(fetch, 'count', { get: () => calls.length });
  return fetch;
}

/** A route for the Telegram Bot API. `handlers[method](params, call)` returns the method's result, or
 *  { status, json | text } for an error reply; a method without a handler answers 404 as Telegram does. */
export function telegramRoute(handlers) {
  return {
    match: (call) => call.url.startsWith('https://api.telegram.org/bot'),
    async respond(call) {
      const method = new URL(call.url).pathname.split('/').pop();
      const handler = handlers[method];
      if (!handler) return { status: 404, json: { ok: false, error_code: 404, description: 'Not Found' } };
      const out = await handler(call.json ?? {}, call);
      if (out && typeof out === 'object' && 'status' in out && ('json' in out || 'text' in out)) return out;
      return { json: { ok: true, result: out ?? true } };
    },
  };
}

/** Telegram's error replies, as the Bot API sends them. */
export const telegramErrors = {
  tooMany: (retryAfter) => ({ status: 429, json: { ok: false, error_code: 429, description: `Too Many Requests: retry after ${retryAfter}`, parameters: { retry_after: retryAfter } } }),
  blocked: () => ({ status: 403, json: { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' } }),
  kicked: () => ({ status: 403, json: { ok: false, error_code: 403, description: 'Forbidden: bot was kicked from the group chat' } }),
  chatNotFound: () => ({ status: 400, json: { ok: false, error_code: 400, description: 'Bad Request: chat not found' } }),
  migrated: (to) => ({ status: 400, json: { ok: false, error_code: 400, description: 'Bad Request: group chat was upgraded to a supergroup chat', parameters: { migrate_to_chat_id: to } } }),
  badRequest: (what = "can't parse entities") => ({ status: 400, json: { ok: false, error_code: 400, description: `Bad Request: ${what}` } }),
  server: () => ({ status: 502, text: 'Bad Gateway' }),
};
