import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  ALLOWED_UPDATES,
  betaCode,
  callApi,
  escapeHtml,
  expectedWebhookSecret,
  handleWebhook,
  parseUpdate,
  replyInBody,
  secretMatches,
  sendParams,
  webhookSecret,
  webhookSettings,
} from '../src/telegram.mjs';
import { blockNetwork, createFakeFetch, telegramErrors, telegramRoute } from './helpers/fake-fetch.mjs';
import { BOT_TOKEN, testBudget } from './helpers/world.mjs';
import { BOT_USERNAME, update } from './helpers/updates.mjs';

blockNetwork();

const config = { botToken: BOT_TOKEN, webhookSecretOverride: null, webhookUrl: 'https://watch.example.test/telegram' };
const hmac = (msg) => createHmac('sha256', BOT_TOKEN).update(msg).digest('hex');

describe('secrets', () => {
  it('derives the webhook secret as hex(HMAC-SHA256(token, "qanary-watch webhook v1"))', async () => {
    const secret = await webhookSecret(BOT_TOKEN);
    assert.equal(secret, hmac('qanary-watch webhook v1'));
    assert.match(secret, /^[0-9a-f]{64}$/);
    assert.notEqual(await webhookSecret(`${BOT_TOKEN}x`), secret, 'a new token rotates it');
    assert.equal(await expectedWebhookSecret(config), secret);
    assert.equal(await expectedWebhookSecret({ ...config, webhookSecretOverride: 'override_secret-1' }), 'override_secret-1');
  });

  it('derives the beta invite code from the token', async () => {
    assert.equal(await betaCode(BOT_TOKEN), hmac('beta v1').slice(0, 16));
  });

  it('compares secrets of any length without matching a wrong one', async () => {
    const secret = await webhookSecret(BOT_TOKEN);
    assert.equal(await secretMatches(secret, secret), true);
    const wrong = [
      `x${secret.slice(1)}`,
      `${secret.slice(0, -1)}x`,
      secret.slice(0, 63),
      `${secret}0`,
      '',
      'a',
      secret.toUpperCase(),
      'x'.repeat(10000),
    ];
    for (const given of wrong) assert.equal(await secretMatches(given, secret), false, given.slice(0, 20));
    assert.equal(await secretMatches(null, secret), false);
    assert.equal(await secretMatches(undefined, secret), false);
    assert.equal(await secretMatches('', ''), false, 'an empty expected secret never matches');
  });
});

describe('webhook', () => {
  const URL_BASE = 'https://watch.example.test';
  const post = (path, { secret, body = '{}', headers = {} } = {}) =>
    new Request(`${URL_BASE}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(secret === undefined ? {} : { 'x-telegram-bot-api-secret-token': secret }), ...headers },
      body,
    });
  const handler = (onUpdate) => {
    const seen = [];
    const run = async (request, maxBytes) =>
      handleWebhook(request, {
        secret: await webhookSecret(BOT_TOKEN),
        maxBytes,
        onUpdate: async (u) => {
          seen.push(u);
          return onUpdate ? onUpdate(u) : null;
        },
      });
    return { run, seen };
  };

  it('answers 404 off /telegram and 405 for other methods', async () => {
    const { run, seen } = handler();
    assert.equal((await run(new Request(`${URL_BASE}/`))).status, 404);
    assert.equal((await run(post('/other', { secret: await webhookSecret(BOT_TOKEN) }))).status, 404);
    const res = await run(new Request(`${URL_BASE}/telegram`));
    assert.equal(res.status, 405);
    assert.equal(res.headers.get('allow'), 'POST');
    assert.equal(seen.length, 0);
  });

  it('answers 401 to a missing or wrong secret, before the update is handled', async () => {
    const { run, seen } = handler();
    const secret = await webhookSecret(BOT_TOKEN);
    for (const given of [undefined, '', 'wrong', secret.slice(0, 32), `${secret}x`, secret.replace(/.$/, (c) => (c === '0' ? '1' : '0'))]) {
      assert.equal((await run(post('/telegram', { secret: given }))).status, 401, String(given).slice(0, 10));
    }
    assert.equal(seen.length, 0);
  });

  it('answers 413 to a body over the limit, declared or streamed', async () => {
    const { run, seen } = handler();
    const secret = await webhookSecret(BOT_TOKEN);
    const big = JSON.stringify({ pad: 'x'.repeat(70000) });
    assert.equal((await run(post('/telegram', { secret, body: big }))).status, 413);
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(big));
        c.close();
      },
    });
    const chunked = new Request(`${URL_BASE}/telegram`, { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': secret }, body: stream, duplex: 'half' });
    assert.equal(chunked.headers.get('content-length'), null);
    assert.equal((await run(chunked)).status, 413);
    assert.equal(seen.length, 0);
  });

  it('answers 400 to a body that is not JSON', async () => {
    const { run } = handler();
    assert.equal((await run(post('/telegram', { secret: await webhookSecret(BOT_TOKEN), body: '{not json' }))).status, 400);
  });

  it('answers 200 with the reply in the body, or empty, and 200 when handling fails', async () => {
    const secret = await webhookSecret(BOT_TOKEN);
    const withReply = handler(() => replyInBody(4242, 'hi'));
    const res = await withReply.run(post('/telegram', { secret, body: JSON.stringify({ update_id: 1 }) }));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { method: 'sendMessage', chat_id: 4242, text: 'hi', parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
    assert.deepEqual(withReply.seen, [{ update_id: 1 }]);

    const empty = await handler().run(post('/telegram', { secret }));
    assert.equal(empty.status, 200);
    assert.equal(await empty.text(), '');

    const logged = [];
    const failing = await handleWebhook(post('/telegram', { secret }), {
      secret,
      onUpdate: async () => {
        throw new TypeError('boom');
      },
      log: (code, data) => logged.push([code, data]),
    });
    assert.equal(failing.status, 200);
    assert.deepEqual(logged, [['webhook_failed', { error: 'TypeError' }]]);
  });
});

describe('parseUpdate', () => {
  const ADDRESS = 'So11111111111111111111111111111111111111112';

  it('reads a private command with its arguments', () => {
    assert.deepEqual(parseUpdate(update('private-command', { address: ADDRESS }), BOT_USERNAME), {
      kind: 'command',
      chatId: 4242,
      chatType: 'private',
      fromId: 4242,
      senderChat: null,
      messageId: 11,
      topicId: null,
      command: 'watch',
      args: [ADDRESS],
      rest: ADDRESS,
      addressed: false,
      target: null,
    });
  });

  it('reads /cmd@this_bot in a group, case-insensitively, and ignores /cmd@another_bot', () => {
    const p = parseUpdate(update('group-command-addressed', { address: ADDRESS }), BOT_USERNAME.toUpperCase());
    assert.equal(p.command, 'watch');
    assert.equal(p.addressed, true);
    assert.equal(p.chatType, 'supergroup');
    assert.deepEqual(p.args, [ADDRESS]);
    assert.equal(parseUpdate(update('group-command-other-bot', { address: ADDRESS }), BOT_USERNAME), null);
    const unknownOwn = parseUpdate(update('group-command-addressed', { address: ADDRESS }), undefined);
    assert.deepEqual([unknownOwn.command, unknownOwn.target], ['watch', BOT_USERNAME], 'without its own username, the caller compares the target');
    assert.equal(parseUpdate(update('private-command', { address: ADDRESS }), BOT_USERNAME).target, null);
  });

  it('keeps the sender chat of an anonymous admin', () => {
    const p = parseUpdate(update('group-anonymous-admin'), BOT_USERNAME);
    assert.equal(p.senderChat, p.chatId);
    assert.deepEqual([p.command, p.args], ['unwatch', ['all']]);
  });

  it('reads membership changes and group migrations', () => {
    assert.deepEqual(parseUpdate(update('membership-blocked'), BOT_USERNAME), { kind: 'membership', chatId: 4242, chatType: 'private', status: 'kicked' });
    assert.equal(parseUpdate(update('membership-added'), BOT_USERNAME).status, 'member');
    assert.deepEqual(parseUpdate(update('group-migrated'), BOT_USERNAME), { kind: 'migrate', chatId: -4001234567, toChatId: -1009876543210 });
  });

  it('ignores edits, plain text, junk and overlong text', () => {
    assert.equal(parseUpdate(update('edited-message'), BOT_USERNAME), null);
    assert.equal(parseUpdate(update('plain-text'), BOT_USERNAME), null);
    for (const junk of [null, 'x', 42, {}, { message: {} }, { message: { chat: { id: 'x' }, text: '/x' } }]) assert.equal(parseUpdate(junk, BOT_USERNAME), null);
    assert.equal(parseUpdate(update('private-command', { text: `/watch ${'a'.repeat(600)}` }), BOT_USERNAME), null);
    assert.equal(parseUpdate(update('private-command', { text: '/' }), BOT_USERNAME), null);
    assert.equal(parseUpdate(update('private-command', { text: '/watch,now' }), BOT_USERNAME), null);
  });

  it('lower-cases the command, splits arguments on any whitespace and keeps at most four', () => {
    const p = parseUpdate(update('private-command', { text: '/WATCH   a\tb\nc d e f' }), BOT_USERNAME);
    assert.equal(p.command, 'watch');
    assert.deepEqual(p.args, ['a', 'b', 'c', 'd']);
  });
});

describe('HTML and replies', () => {
  it('escapes hostile text so no tag or entity survives', () => {
    const hostile = '<b>x</b> & <a href="javascript:alert(1)">y</a> &amp; "q" \'s\' <tg-spoiler>';
    const out = escapeHtml(hostile);
    assert.equal(out, '&lt;b&gt;x&lt;/b&gt; &amp; &lt;a href=&quot;javascript:alert(1)&quot;&gt;y&lt;/a&gt; &amp;amp; &quot;q&quot; \'s\' &lt;tg-spoiler&gt;');
    assert.doesNotMatch(out, /[<>"]/);
    assert.equal(escapeHtml(123), '123');
  });

  it('replies in the body with HTML, no link preview, and a reply reference in groups', () => {
    assert.deepEqual(replyInBody(-100, 'x', 15), {
      method: 'sendMessage',
      chat_id: -100,
      text: 'x',
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      reply_parameters: { message_id: 15, allow_sending_without_reply: true },
    });
    assert.equal('reply_parameters' in replyInBody(1, 'x'), false);
    assert.equal(replyInBody(-100, 'x', 15, 7).message_thread_id, 7, 'in the topic of the command');
    assert.equal('message_thread_id' in replyInBody(-100, 'x', 15, null), false);
    assert.equal(sendParams(5, 't', { topicId: 7 }).message_thread_id, 7);
    assert.deepEqual(sendParams(5, 't', { silent: true }), { chat_id: 5, text: 't', parse_mode: 'HTML', link_preview_options: { is_disabled: true }, disable_notification: true });
  });

  it('registers the webhook with the derived secret, two update kinds and 10 connections', async () => {
    const secret = await webhookSecret(BOT_TOKEN);
    assert.deepEqual(webhookSettings(config, secret), { url: config.webhookUrl, secret_token: secret, allowed_updates: ['message', 'my_chat_member'], max_connections: 10 });
    assert.deepEqual([...ALLOWED_UPDATES], ['message', 'my_chat_member']);
  });
});

describe('callApi', () => {
  const run = (handlers, method = 'sendMessage', params = { chat_id: 1, text: 'x' }, budget) => {
    const fetch = createFakeFetch([telegramRoute(handlers)]);
    return callApi(config, method, params, budget, { fetch }).then((result) => ({ result, fetch }));
  };

  it('posts JSON to the method URL and returns the result', async () => {
    const { result, fetch } = await run({ sendMessage: (p) => ({ message_id: 9, echo: p.text }) });
    assert.deepEqual(result, { ok: true, result: { message_id: 9, echo: 'x' } });
    assert.equal(fetch.calls[0].method, 'POST');
    assert.equal(fetch.calls[0].url, `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`);
    assert.equal(fetch.calls[0].headers.get('content-type'), 'application/json');
  });

  it('sorts errors: 429 with retry_after, gone chats, migrations and the rest', async () => {
    const cases = [
      [telegramErrors.tooMany(17), { ok: false, status: 429, retryAfter: 17 }],
      [telegramErrors.blocked(), { ok: false, status: 403, gone: true }],
      [telegramErrors.kicked(), { ok: false, status: 403, gone: true }],
      [telegramErrors.chatNotFound(), { ok: false, status: 400, gone: true }],
      [telegramErrors.migrated(-1005), { ok: false, status: 400, migrateTo: -1005 }],
      [telegramErrors.badRequest(), { ok: false, status: 400, error: '400' }],
      // A group admin who restricts the bot, for a raid lockdown say, does not remove it: the send is retried.
      [telegramErrors.badRequest('have no rights to send a message'), { ok: false, status: 400, error: '400' }],
      [telegramErrors.badRequest('not enough rights to send text messages to the chat'), { ok: false, status: 400, error: '400' }],
      // The topic is gone, and the chat is not: the message can go there without one.
      [telegramErrors.badRequest('message thread not found'), { ok: false, status: 400, error: '400', noTopic: true }],
      [telegramErrors.badRequest('TOPIC_CLOSED'), { ok: false, status: 400, error: '400', noTopic: true }],
      [telegramErrors.server(), { ok: false, status: 502, error: '502' }],
    ];
    for (const [reply, expected] of cases) {
      const { result } = await run({ sendMessage: () => reply });
      const { description: _d, ...rest } = result;
      assert.deepEqual(rest, expected, JSON.stringify(reply.json ?? reply.text));
    }
  });

  it('reports network failures and timeouts without the URL', async () => {
    const failing = (error) => createFakeFetch([{ match: () => true, respond: () => Promise.reject(error) }]);
    const net = await callApi(config, 'getMe', {}, undefined, { fetch: failing(new TypeError(`fetch failed for https://api.telegram.org/bot${BOT_TOKEN}/getMe`)) });
    assert.deepEqual(net, { ok: false, status: 0, error: 'network' });
    const slow = await callApi(config, 'getMe', {}, undefined, { fetch: failing(new DOMException('The operation timed out.', 'TimeoutError')) });
    assert.deepEqual(slow, { ok: false, status: 0, error: 'timeout' });
    for (const r of [net, slow]) assert.doesNotMatch(JSON.stringify(r), /TEST_token/);
  });

  it('refuses methods Watch does not use, and stops when the budget is spent', async () => {
    const { result, fetch } = await run({}, 'deleteWebhook', {});
    assert.deepEqual(result, { ok: false, status: 0, error: 'refused' });
    assert.equal(fetch.count, 0);
    const budget = testBudget(1);
    assert.equal((await run({ getMe: () => ({ username: 'b' }) }, 'getMe', {}, budget)).result.ok, true);
    const spent = await run({ getMe: () => ({ username: 'b' }) }, 'getMe', {}, budget);
    assert.deepEqual(spent.result, { ok: false, status: 0, error: 'budget' });
    assert.equal(spent.fetch.count, 0);
    assert.deepEqual(budget.spent(), { telegram: 1 });
  });
});
