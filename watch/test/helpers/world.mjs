// Shared test setup: synthetic addresses of a chosen key kind, a migrated D1 shim, a config, a budget and a fake
// Bot API. Addresses are derived from role names, never taken from a protocol or token.

import { createHash } from 'node:crypto';
import { base58Encode, keyKind } from '../../../app/src/lib/authority/keys.mjs';
import { loadConfig } from '../../src/config.mjs';
import * as store from '../../src/store.mjs';
import { createD1 } from './d1-sqlite.mjs';

/** A test token in the bot-token format; it is not a real token. */
export const BOT_TOKEN = '1234567890:TEST_token_for_watch_unit_tests_0000';
export const ADMIN_CHAT = 1000;

const cache = new Map();
/** A stable address for `label` whose keyKind is `kind` ('single_key' or 'pda'). */
export function addr(label, kind = 'single_key') {
  const id = `${kind}|${label}`;
  if (!cache.has(id)) {
    for (let i = 0; ; i++) {
      const a = base58Encode(createHash('sha256').update(`${label}#${i}`).digest());
      if (keyKind(a) === kind) {
        cache.set(id, a);
        break;
      }
    }
  }
  return cache.get(id);
}

/** A migrated D1 shim. */
export async function freshDb(options) {
  const db = createD1(options);
  await store.migrate(db);
  return db;
}

/** The chat row that commandContext creates before a command adds anything. */
export const createChat = (db, chatId, { type = 'private', now = 0 } = {}) => db.sqlite.prepare('INSERT OR IGNORE INTO chats (chat_id, type, created_at) VALUES (?, ?, ?)').run(chatId, type, now);

/** store.addWatch for a chat that sent a command, which is every chat that can add a watch. */
export function addWatch(db, chatId, subject, extras = {}) {
  createChat(db, chatId, extras);
  return store.addWatch(db, chatId, subject, extras);
}

export function testConfig(db, env = {}) {
  return loadConfig({ TELEGRAM_BOT_TOKEN: BOT_TOKEN, WEBHOOK_URL: 'https://watch.example.test/telegram', ADMIN_CHAT_ID: String(ADMIN_CHAT), DB: db, ...env });
}

/** A budget of `n` subrequests in all, counting what was taken by kind. */
export function testBudget(n = 45) {
  const spent = {};
  let left = n;
  return {
    take(kind, k = 1) {
      if (left < k) return false;
      left -= k;
      spent[kind] = (spent[kind] ?? 0) + k;
      return true;
    },
    left: () => left,
    spent: () => ({ ...spent }),
  };
}

/** An api(method, params) that records calls and answers from `handlers[method](params)` (default ok: true). */
export function fakeApi(handlers = {}) {
  const calls = [];
  const api = async (method, params) => {
    calls.push({ method, params });
    const h = handlers[method];
    return h ? h(params, calls.length) : { ok: true, result: true };
  };
  api.calls = calls;
  return api;
}
