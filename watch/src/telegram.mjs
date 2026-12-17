// The Telegram side of Watch: the webhook (secret check, size cap, parsing), replies in the webhook body, and Bot
// API calls with their error handling. Secrets never appear in logs or errors: the token is only ever part of the
// request URL, and failures are reported as status codes.

import { bytesToHex, concatBytes, utf8 } from '../../app/src/lib/authority/bytes.mjs';
import { sha256 } from '../../app/src/lib/authority/keys.mjs';

const API = 'https://api.telegram.org';
const TIMEOUT_MS = 8000;

/** Bot API methods Watch calls; anything else is refused before a request. */
export const API_METHODS = Object.freeze(['sendMessage', 'getMe', 'setWebhook', 'getWebhookInfo', 'setMyCommands', 'setMyDescription', 'setMyShortDescription', 'getChatMember']);

/** Updates the webhook asks for: commands in messages, and the bot's own membership (added, removed, blocked). */
export const ALLOWED_UPDATES = Object.freeze(['message', 'my_chat_member']);

async function hmacHex(key, message) {
  const k = await crypto.subtle.importKey('raw', utf8(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return bytesToHex(new Uint8Array(await crypto.subtle.sign('HMAC', k, utf8(message))));
}

/** The webhook secret: hex(HMAC-SHA256(bot token, "qanary-watch webhook v1")), 64 characters of Telegram's
 *  secret_token alphabet. It changes with the token, so revoking a leaked token rotates it too. */
export function webhookSecret(botToken) {
  return hmacHex(botToken, 'qanary-watch webhook v1');
}

/** The secret the webhook expects: TELEGRAM_WEBHOOK_SECRET when it is set, else the derived one. */
export async function expectedWebhookSecret(config) {
  return config.webhookSecretOverride ?? webhookSecret(config.botToken);
}

/** The closed-beta invite code: the first 16 hex characters of HMAC-SHA256(bot token, "beta v1"). */
export async function betaCode(botToken) {
  return (await hmacHex(botToken, 'beta v1')).slice(0, 16);
}

/** Compares two secrets in time that does not depend on where they differ, or on their lengths: both are hashed
 *  first, and the 32-byte hashes are compared with XOR. */
export async function secretMatches(given, expected) {
  if (typeof given !== 'string' || typeof expected !== 'string' || expected === '') return false;
  const [a, b] = await Promise.all([sha256(utf8(given)), sha256(utf8(expected))]);
  let diff = 0;
  for (let i = 0; i < 32; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** Text for Telegram's HTML parse mode: &, <, > and " become entities (the last one matters inside href). */
export function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const COMMAND = /^\/([A-Za-z0-9_]{1,32})(?:@([A-Za-z0-9_]{1,64}))?(?=\s|$)/;
const MAX_COMMAND_TEXT = 512;
const MAX_ARGS = 4;

/**
 * The part of an update Watch acts on, or null for anything else:
 * - { kind: 'command', chatId, chatType, fromId, senderChat, messageId, command, args, rest, addressed, target } for a
 *   message that starts with a command. Command names are lower-cased; `rest` is the text after the command as it was sent. `target` is the lower-cased bot username of
 *   /cmd@bot (else null) and `addressed` says whether there was one. With `botUsername` given, /cmd@another_bot
 *   gives null; without it (not known yet), the caller compares `target` itself (commands.mjs does).
 * - { kind: 'membership', chatId, chatType, status } for the bot's own membership (my_chat_member): 'left' or
 *   'kicked' mean it was removed or blocked.
 * - { kind: 'migrate', chatId, toChatId } when a group became a supergroup under a new chat id.
 */
export function parseUpdate(update, botUsername) {
  if (!update || typeof update !== 'object') return null;
  const member = update.my_chat_member;
  if (member && Number.isSafeInteger(member.chat?.id)) {
    return { kind: 'membership', chatId: member.chat.id, chatType: String(member.chat.type ?? ''), status: member.new_chat_member?.status ?? null };
  }
  const m = update.message;
  if (!m || !Number.isSafeInteger(m.chat?.id)) return null;
  if (Number.isSafeInteger(m.migrate_to_chat_id)) return { kind: 'migrate', chatId: m.chat.id, toChatId: m.migrate_to_chat_id };
  const text = typeof m.text === 'string' ? m.text.trim() : '';
  if (!text.startsWith('/') || text.length > MAX_COMMAND_TEXT) return null;
  const match = COMMAND.exec(text);
  if (!match) return null;
  const [head, name, target] = match;
  if (target && botUsername && target.toLowerCase() !== String(botUsername).toLowerCase()) return null;
  const rest = text.slice(head.length).trim();
  return {
    kind: 'command',
    chatId: m.chat.id,
    chatType: String(m.chat.type ?? ''),
    fromId: Number.isSafeInteger(m.from?.id) ? m.from.id : null,
    senderChat: Number.isSafeInteger(m.sender_chat?.id) ? m.sender_chat.id : null,
    messageId: Number.isSafeInteger(m.message_id) ? m.message_id : null,
    // Outside a topic, message_thread_id can name a thread of replies, which takes no new messages.
    topicId: m.is_topic_message === true && Number.isSafeInteger(m.message_thread_id) ? m.message_thread_id : null,
    command: name.toLowerCase(),
    args: rest.split(/\s+/).filter(Boolean).slice(0, MAX_ARGS),
    rest,
    addressed: Boolean(target),
    target: target ? target.toLowerCase() : null,
  };
}

/** A sendMessage returned in the webhook's response body: Telegram runs it without a subrequest (and without
 *  telling Watch the result). In a group it replies to the command's message, in the same topic. */
export function replyInBody(chatId, text, replyTo, topicId) {
  return {
    method: 'sendMessage',
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    ...(Number.isSafeInteger(replyTo) ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
    ...(Number.isSafeInteger(topicId) ? { message_thread_id: topicId } : {}),
  };
}

/** sendMessage parameters for a message Watch sends itself (outbox, channel, admin), into a topic when one is given. */
export function sendParams(chatId, text, { silent = false, topicId = null } = {}) {
  return {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    ...(silent ? { disable_notification: true } : {}),
    ...(Number.isSafeInteger(topicId) ? { message_thread_id: topicId } : {}),
  };
}

/** setWebhook parameters: the derived secret, the two update kinds and at most 10 connections. */
export function webhookSettings(config, secret) {
  return { url: config.webhookUrl, secret_token: secret, allowed_updates: [...ALLOWED_UPDATES], max_connections: 10 };
}

/** 400 descriptions that mean the chat is gone for the bot, as a 403 does. A missing right to send ("have no rights
 *  to send a message", "not enough rights to send ...") is not one of them: a group admin can restrict the bot for a
 *  while, so that send is retried like any other error. */
const GONE = /chat not found|bot was blocked|bot was kicked|user is deactivated|bot is not a member|PEER_ID_INVALID/i;

/** 400 descriptions that mean the topic, and not the chat, takes no message: deleted, closed, or the group has no
 *  topics any more. The message then goes to the chat without a topic (outbox.mjs). */
const NO_TOPIC = /message thread not found|topic_(?:closed|deleted|id_invalid)/i;

/**
 * Calls a Bot API method and sorts the reply:
 * - { ok: true, result }
 * - { ok: false, status: 429, retryAfter } (seconds; flood control: stop sending for now)
 * - { ok: false, status, gone: true } for 403 and "chat not found" and the like: the chat's data should go (a
 *   missing right to send in a group is not gone: it is retried)
 * - { ok: false, status, migrateTo } when a group moved to a supergroup id
 * - { ok: false, status, error, noTopic: true } when the topic of the message is gone or closed
 * - { ok: false, status, error } otherwise ('timeout', 'network', 'refused', 'budget' or the HTTP status)
 * `budget.take('telegram')` is asked first when a budget is given. `description` is Telegram's text, for tests; logs
 * should keep to `status`.
 */
export async function callApi(config, method, params = {}, budget, { fetch = globalThis.fetch, timeoutMs = TIMEOUT_MS } = {}) {
  if (!API_METHODS.includes(method)) return { ok: false, status: 0, error: 'refused' };
  if (budget && !budget.take('telegram')) return { ok: false, status: 0, error: 'budget' };
  let res;
  let body = null;
  try {
    res = await fetch(`${API}/bot${config.botToken}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(timeoutMs),
    });
    body = await res.json().catch(() => null);
  } catch (e) {
    return { ok: false, status: 0, error: e?.name === 'TimeoutError' ? 'timeout' : 'network' };
  }
  if (res.ok && body?.ok === true) return { ok: true, result: body.result };
  const status = Number.isInteger(body?.error_code) ? body.error_code : res.status;
  const description = typeof body?.description === 'string' ? body.description : '';
  const p = body?.parameters ?? {};
  if (status === 429) return { ok: false, status, retryAfter: Number.isInteger(p.retry_after) && p.retry_after > 0 ? p.retry_after : 5, description };
  if (Number.isSafeInteger(p.migrate_to_chat_id)) return { ok: false, status, migrateTo: p.migrate_to_chat_id, description };
  if (status === 403 || (status === 400 && GONE.test(description))) return { ok: false, status, gone: true, description };
  return { ok: false, status, error: String(status), ...(status === 400 && NO_TOPIC.test(description) ? { noTopic: true } : {}), description };
}

/** callApi bound to a config: api(method, params). */
export function createApi(config, budget, options) {
  return (method, params) => callApi(config, method, params, budget, options);
}

async function readCapped(request, maxBytes) {
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return concatBytes(...chunks);
}

const plainResponse = (status, text, headers = {}) => new Response(text, { status, headers: { 'content-type': 'text/plain; charset=utf-8', ...headers } });

/**
 * The webhook: POST /telegram with Telegram's secret header.
 * - another path → 404; another method → 405; a wrong or missing secret → 401, before the body is read and before
 *   any D1 access; a body over `maxBytes` → 413; a body that is not JSON → 400;
 * - otherwise `onUpdate(update)` runs and the answer is 200, with its reply (a Bot API method) as the JSON body, or
 *   empty. A failure inside onUpdate still answers 200, since Telegram retries anything else; `log` gets its name.
 */
export async function handleWebhook(request, { secret, onUpdate, maxBytes = 65536, log = () => {} }) {
  if (new URL(request.url).pathname !== '/telegram') return plainResponse(404, 'Not found');
  if (request.method !== 'POST') return plainResponse(405, 'Method not allowed', { allow: 'POST' });
  if (!(await secretMatches(request.headers.get('x-telegram-bot-api-secret-token'), secret))) return plainResponse(401, 'Unauthorized');
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) return plainResponse(413, 'Payload too large');
  const body = await readCapped(request, maxBytes);
  if (body === null) return plainResponse(413, 'Payload too large');
  let update;
  try {
    update = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return plainResponse(400, 'Bad request');
  }
  let reply = null;
  try {
    reply = await onUpdate(update);
  } catch (e) {
    log('webhook_failed', { error: e?.name ?? 'Error' });
  }
  return reply ? Response.json(reply) : new Response(null, { status: 200 });
}
