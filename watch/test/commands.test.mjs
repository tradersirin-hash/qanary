import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SYSTEM_PROGRAM, TOKEN_PROGRAM } from '../../app/src/lib/authority/constants.mjs';
import { followable, handleCommand, handleUpdate, inviteLink } from '../src/commands.mjs';
import { DEFAULT_LIMITS } from '../src/config.mjs';
import { decodeFingerprint, fingerprint } from '../src/detectors.mjs';
import { FOLLOW_LIST } from '../src/followList.mjs';
import { FOLLOW_TEXT, MAX_MESSAGE, REPLIES, REQUEST_TEXT } from '../src/messages.mjs';
import { readProtocol } from '../src/resolve.mjs';
import * as store from '../src/store.mjs';
import { betaCode, parseUpdate } from '../src/telegram.mjs';
import { squadsV4, stakePool } from './helpers/accounts.mjs';
import { createD1 } from './helpers/d1-sqlite.mjs';
import { blockNetwork } from './helpers/fake-fetch.mjs';
import { chainOf, createProtocols, listedAccounts, listedMultisig } from './helpers/follow.mjs';
import { BOT_USERNAME, message, update } from './helpers/updates.mjs';
import { ADMIN_CHAT, addr, addWatch, BOT_TOKEN, fakeApi, freshDb, testConfig } from './helpers/world.mjs';

blockNetwork();

const NOW = Date.UTC(2026, 10, 20, 0, 30, 0);
const GROUP = -1001234567890;
const KEY = addr('upgrade-key');

const programFound = (a) => ({
  subject: { address: a, kind: 'program', poll_address: addr(`programdata-of-${a}`, 'pda'), slice: 'head', fp: `fp-${a}`, slot: 100, authority: KEY },
  baselineFacts: { loader: 'upgradeable', deploySlot: 99, authority: { address: KEY, kind: 'single_key' }, slot: 100 },
});
const walletFound = (a) => ({ subject: { address: a, kind: 'wallet', poll_address: a, slice: 'head', fp: '-', slot: 100, authority: null }, baselineFacts: { exists: false, slot: 100 } });

/** When the i-th of many /watch is sent: 61 s after the one before, and on the next day once a chat has sent the most a
 *  UTC day allows. */
const spread = (i) => NOW + Math.floor(i / DEFAULT_LIMITS.addsPerChatPerDay) * 86400000 + (i % DEFAULT_LIMITS.addsPerChatPerDay) * 61000;

/**
 * A Watch with a migrated D1 shim. `send(text, opts)` runs a message update through handleUpdate with a clock that
 * moves 61 s per update (so the per-minute limit stays out of the way unless a test pins `at`). `identify` answers
 * from `found` by address, else a program; every address it is asked about is recorded. `protocols` (helpers/follow.mjs:
 * { list, chain }) replaces the list /follow knows.
 */
async function world({ open = false, env = {}, found = {}, chatAdmins = [], schema = null, protocols = null } = {}) {
  const db = schema === null ? await freshDb() : createD1();
  if (schema !== null) await store.migrate(db, { to: schema });
  const config = testConfig(db, env);
  if (open) await store.setMeta(db, { open: '1' });
  const identified = [];
  let clock = NOW;
  const api = fakeApi({
    getChatMember: (p) => ({ ok: true, result: { status: chatAdmins.includes(p.user_id) ? 'administrator' : 'member', user: { id: p.user_id } } }),
  });
  const deps = (at) => ({
    db,
    config,
    now: at ?? (clock += 61000),
    botUsername: BOT_USERNAME,
    api,
    identify: async (a) => {
      identified.push(a);
      const f = found[a];
      if (typeof f === 'function') return f(a);
      return f ?? programFound(a);
    },
    ...(protocols ? { list: protocols.list } : {}),
    readProtocol: (entry, list) => readProtocol(entry, list, protocols.chain),
    decodeFingerprint: (kind, fp) => (fp?.startsWith('fp-') ? { deploySlot: 99, authority: KEY } : decodeFingerprint(kind, fp)),
  });
  const run = (u, at) => handleUpdate(u, deps(at));
  const send = (text, opts = {}) => run(message(text, opts), opts.at);
  const textOf = (r) => r?.text ?? null;
  const watches = (chatId) => db.peek('SELECT subject FROM watches WHERE chat_id = ?1 ORDER BY subject', chatId).map((r) => r.subject);
  return { db, config, api, identified, run, send, textOf, watches, deps };
}

describe('beta gate', () => {
  it('refuses /watch in a closed beta before any read', async () => {
    const w = await world();
    const r = await w.send(`/watch ${addr('p1')}`);
    assert.equal(r.text, REPLIES.closedBeta());
    assert.deepEqual(w.identified, []);
    assert.deepEqual(w.watches(4242), []);
  });

  it('lets the admin chat watch in a closed beta', async () => {
    const w = await world();
    const r = await w.send(`/watch ${addr('p1')}`, { chatId: ADMIN_CHAT });
    assert.match(r.text, /^<b>Now watching<\/b> program/);
    assert.deepEqual(w.watches(ADMIN_CHAT), [addr('p1')]);
  });

  it('accepts the derived invite code, refuses another, and says none is needed once open', async () => {
    const w = await world();
    const code = await betaCode(BOT_TOKEN);
    assert.equal(w.textOf(await w.send('/start beta_0000000000000000')), REPLIES.inviteInvalid());
    assert.equal(w.textOf(await w.send(`/start beta_${code}`)), REPLIES.inviteAccepted());
    assert.equal(w.textOf(await w.send(`/start beta_${code}`)), REPLIES.inviteAccepted(), 'idempotent');
    assert.match(w.textOf(await w.send(`/watch ${addr('p1')}`)), /Now watching/);
    assert.equal(w.textOf(await w.send(`/watch ${addr('p2')}`, { chatId: 5555 })), REPLIES.closedBeta(), 'per chat');
    await w.send('/open', { chatId: ADMIN_CHAT });
    assert.equal(w.textOf(await w.send(`/start beta_${code}`, { chatId: 5555 })), REPLIES.inviteNotNeeded());
    assert.match(w.textOf(await w.send(`/watch ${addr('p2')}`, { chatId: 5555 })), /Now watching/);
    await w.send('/close', { chatId: ADMIN_CHAT });
    assert.equal(w.textOf(await w.send(`/watch ${addr('p3')}`, { chatId: 6666 })), REPLIES.closedBeta());
  });

  it('builds the invite link from the bot username', async () => {
    assert.equal(await inviteLink(BOT_TOKEN, 'qanary_watch_test_bot'), `https://t.me/qanary_watch_test_bot?start=beta_${await betaCode(BOT_TOKEN)}`);
    assert.equal(await inviteLink(BOT_TOKEN, null), null);
  });
});

describe('requests for access', () => {
  const queued = (w, chatId) => w.db.peek('SELECT chat_id, text FROM outbox ORDER BY id').filter((r) => r.chat_id === chatId).map((r) => r.text);
  const waiting = (w) => w.db.peek('SELECT chat_id, asked_no, asked_for FROM chats WHERE asked_no IS NOT NULL');

  it('come from the link on the site or from /request, and the admin hears of each', async () => {
    const w = await world();
    assert.equal(w.textOf(await w.send('/start request')), REQUEST_TEXT.sent(null));
    assert.equal(w.textOf(await w.send('/request  Example\n DAO & Co ', { chatId: 5555 })), REQUEST_TEXT.sent('Example DAO & Co'));
    assert.deepEqual(waiting(w), [{ chat_id: 4242, asked_no: 1, asked_for: null }, { chat_id: 5555, asked_no: 2, asked_for: 'Example DAO & Co' }]);
    const [first, second] = queued(w, ADMIN_CHAT);
    assert.match(first, /Request for access 1.*\nFrom a private chat: no text yet\nAnswer with \/approve_1 or \/decline_1\./);
    assert.match(second, /Example DAO &amp; Co\n/);
  });

  it('take their text later, once, and say what waits after that', async () => {
    const w = await world();
    await w.send('/request');
    assert.match(w.textOf(await w.send('/request')), /^This chat asked for access on 20 November 2026/);
    assert.equal(w.textOf(await w.send(`/request ${'x'.repeat(150)}`)), REQUEST_TEXT.noted('x'.repeat(100)));
    assert.match(w.textOf(await w.send('/request another text')), /It says: x{100}$/);
    assert.equal(queued(w, ADMIN_CHAT).length, 2, 'the request, and its text');
    assert.match(w.textOf(await w.send('/follow jupiter')), /the request waits for an answer/, 'a refused /follow says so too');
  });

  it('open the beta to the chat when the admin taps the answer, and tell the chat', async () => {
    const w = await world();
    const slug = Object.keys(FOLLOW_LIST.protocols)[0];
    await w.send(`/request ${slug}`);
    await w.send('/request', { chatId: 5555 });
    assert.match(w.textOf(await w.send('/requests', { chatId: ADMIN_CHAT })), /Requests for access: 2.*\n1\. .*\/approve_1 or \/decline_1\n2\. .*no text/);
    assert.equal(w.textOf(await w.send('/approve_1', { chatId: ADMIN_CHAT })), REQUEST_TEXT.answered(1, true));
    assert.equal(w.textOf(await w.send('/decline 2', { chatId: ADMIN_CHAT })), REQUEST_TEXT.answered(2, false));
    assert.match(queued(w, 4242)[0], new RegExp(`<code>/follow ${slug}</code>`));
    assert.deepEqual(queued(w, 5555), [REQUEST_TEXT.declined()]);
    assert.deepEqual(waiting(w), []);
    assert.match(w.textOf(await w.send(`/watch ${addr('p1')}`)), /Now watching/);
    assert.equal(w.textOf(await w.send(`/watch ${addr('p1')}`, { chatId: 5555 })), REPLIES.closedBeta());
    assert.equal(w.textOf(await w.send('/approve_1', { chatId: ADMIN_CHAT })), REQUEST_TEXT.unknown(1), 'an answered one is gone');
    assert.equal(w.textOf(await w.send('/approve', { chatId: ADMIN_CHAT })), REQUEST_TEXT.unknown(null));
  });

  it('are answered by the admin chat alone', async () => {
    const w = await world();
    await w.send('/request');
    for (const command of ['/approve_1', '/approve 1', '/decline_1', '/requests']) assert.equal(w.textOf(await w.send(command)), REPLIES.unknown(), command);
    assert.equal(waiting(w).length, 1);
  });

  it('are not needed with access, need a chat admin in a group, and stop when too many wait', async () => {
    const w = await world({ env: { MAX_REQUESTS: '1' }, chatAdmins: [7] });
    assert.equal(w.textOf(await w.send('/request', { chatId: ADMIN_CHAT })), REQUEST_TEXT.hasAccess());
    const group = { chatId: GROUP, chatType: 'supergroup' };
    assert.equal(w.textOf(await w.send('/request Team A', { ...group, fromId: 8 })), REPLIES.groupAdmin());
    assert.equal(w.textOf(await w.send('/request Team A', { ...group, fromId: 7 })), REQUEST_TEXT.sent('Team A'));
    assert.equal(w.textOf(await w.send('/request Team B')), REQUEST_TEXT.full());
    await w.send('/open', { chatId: ADMIN_CHAT });
    assert.equal(w.textOf(await w.send('/request')), REQUEST_TEXT.hasAccess());
  });
});

describe('/weekly', () => {
  it('turns the summary off and on, and says how it stands', async () => {
    const w = await world({ chatAdmins: [7] });
    assert.equal(w.textOf(await w.send('/weekly')), REPLIES.weekly(true), 'on at the start');
    assert.equal(w.textOf(await w.send('/weekly off')), REPLIES.weekly(false));
    assert.equal(w.textOf(await w.send('/weekly')), REPLIES.weekly(false));
    assert.equal(w.textOf(await w.send('/weekly ON')), REPLIES.weekly(true));
    assert.equal(w.textOf(await w.send('/weekly off', { chatId: GROUP, chatType: 'supergroup', fromId: 8 })), REPLIES.groupAdmin());
  });
});

describe('/watch and /unwatch', () => {
  it('adds a watch and answers with the baseline, in the body, without a reply reference in a private chat', async () => {
    const w = await world({ open: true });
    const p = addr('p1');
    const r = await w.send(`/watch ${p}`);
    assert.equal(r.method, 'sendMessage');
    assert.equal(r.chat_id, 4242);
    assert.equal(r.parse_mode, 'HTML');
    assert.deepEqual(r.link_preview_options, { is_disabled: true });
    assert.equal('reply_parameters' in r, false);
    assert.match(r.text, new RegExp(`^<b>Now watching</b> program <code>${p}</code> \\(upgradeable loader\\)\\nLast deployed at slot 99`));
    assert.deepEqual(w.db.peek('SELECT kind, slice, fp, slot, authority FROM subjects'), [{ kind: 'program', slice: 'head', fp: `fp-${p}`, slot: 100, authority: KEY }]);
    assert.deepEqual(w.watches(4242), [p]);
  });

  it('upgrades a schema the tick has not upgraded yet before a command writes to it', async () => {
    const w = await world({ open: true, schema: 1 });
    const p = addr('p1');
    assert.match(w.textOf(await w.send(`/watch ${p}`)), /^<b>Now watching<\/b> program/);
    assert.equal(w.db.peek("SELECT v FROM meta WHERE k = 'schema_version'")[0].v, String(store.SCHEMA_VERSION));
    assert.deepEqual(w.watches(4242), [p]);
    const calls = w.db.calls;
    await w.send('/list');
    assert.equal(w.db.calls - calls, 2, 'no migration once the schema is current: the context batch and the list');
  });

  it('is idempotent: a second /watch reads nothing, a second /unwatch changes nothing', async () => {
    const w = await world({ open: true });
    const p = addr('p1');
    await w.send(`/watch ${p}`);
    assert.equal(w.textOf(await w.send(`/watch ${p}`)), REPLIES.alreadyWatching(p));
    assert.deepEqual(w.identified, [p]);
    assert.equal(w.textOf(await w.send(`/unwatch ${p}`)), REPLIES.removed(p));
    assert.equal(w.textOf(await w.send(`/unwatch ${p}`)), REPLIES.notWatching(p));
    assert.deepEqual(w.watches(4242), []);
    assert.equal(w.db.peek('SELECT COUNT(*) AS n FROM subjects')[0].n, 0);
  });

  it('refuses addresses Watch cannot follow without reading the chain', async () => {
    const w = await world({ open: true });
    for (const a of ['hello', SYSTEM_PROGRAM, TOKEN_PROGRAM, '1'.repeat(44), `${addr('p1')}0`]) assert.equal(w.textOf(await w.send(`/watch ${a}`)), REPLIES.nothing(), a);
    assert.deepEqual(w.identified, []);
    assert.equal(w.textOf(await w.send('/watch')), REPLIES.usageWatch());
    assert.equal(w.textOf(await w.send('/unwatch')), REPLIES.usageUnwatch());
    assert.equal(w.textOf(await w.send('/unwatch hello')), REPLIES.usageUnwatch());
  });

  it('shows the resolver refusal, and counts the read against the daily limits', async () => {
    const p = addr('nonce-account');
    const w = await world({ open: true, found: { [p]: { refusal: { code: 'nonce' } } } });
    const r = await w.send(`/watch ${p}`);
    assert.match(r.text, /is a nonce account; Watch does not follow nonce accounts/);
    assert.deepEqual(w.watches(4242), []);
    const ctx = await store.commandContext(w.db, { chatId: 4242, type: 'private', now: NOW + 3600000 });
    assert.equal(ctx.chat.add_count, 1);
    assert.equal(ctx.meta.onboard_count, '1');
  });

  it('answers a failed read with a retry hint, and counts it', async () => {
    const p = addr('unreadable');
    const w = await world({ open: true, found: { [p]: () => Promise.reject(new Error('RPC budget spent')) } });
    assert.equal(w.textOf(await w.send(`/watch ${p}`)), REPLIES.readFailed());
    assert.equal(w.db.peek('SELECT add_count FROM chats WHERE chat_id = 4242')[0].add_count, 1);
  });

  it('a /watch that a /stop of the chat overtakes adds nothing and answers nothing', async () => {
    const p = addr('p1');
    const w = await world({
      open: true,
      found: {
        [p]: async (a) => {
          assert.equal(w.textOf(await w.send('/stop')), REPLIES.stopped());
          return programFound(a);
        },
      },
    });
    assert.equal(await w.send(`/watch ${p}`), null);
    assert.deepEqual([w.watches(4242), w.db.peek('SELECT chat_id FROM chats')], [[], []]);
  });

  it('/stop and /unwatch all delete the chat and everything it had', async () => {
    const w = await world({ open: true });
    await w.send(`/watch ${addr('p1')}`);
    await w.send('/watch canary');
    assert.equal(w.textOf(await w.send('/stop')), REPLIES.stopped());
    assert.deepEqual(w.watches(4242), []);
    assert.equal(w.db.peek('SELECT COUNT(*) AS n FROM chats')[0].n, 0);
    await w.send(`/watch ${addr('p2')}`);
    assert.equal(w.textOf(await w.send('/unwatch all')), REPLIES.stopped());
    assert.equal(w.db.peek('SELECT COUNT(*) AS n FROM subjects')[0].n, 0);
  });

  it('follows the canary without a read and without using a watch slot', async () => {
    const w = await world({ open: true });
    await store.setMeta(w.db, { canary: { status: 'alive', slot: 5, balance: '1000000000', baseline: '1000000000', pd_slot: 4 } });
    const r = await w.send('/watch canary');
    assert.match(r.text, /^<b>Canary \(devnet\)<\/b>\nTripped flag not set/);
    assert.match(r.text, /Watch sends this chat the canary's status changes once two providers read the same \(the tripped flag set, a signature by the canary key, the honeypot below or back at its baseline\) and changes to the bounty program\./);
    assert.equal(w.textOf(await w.send('/watch canary')), REPLIES.canaryAlready());
    assert.deepEqual(w.identified, []);
    assert.equal(w.textOf(await w.send('/unwatch canary')), REPLIES.removed('canary'));
  });
});

describe('limits', () => {
  it('refuses one watch more than a chat may have, before reading the chain', async () => {
    const w = await world({ open: true });
    const limit = DEFAULT_LIMITS.maxWatchesPerChat;
    for (let i = 0; i < limit; i++) assert.match(w.textOf(await w.send(`/watch ${addr(`p${i}`)}`, { at: spread(i) })), /Now watching/);
    assert.equal(w.textOf(await w.send(`/watch ${addr(`p${limit}`)}`, { at: spread(limit) })), REPLIES.limitWatches(limit, limit));
    assert.equal(w.identified.length, limit);
    assert.match(w.textOf(await w.send('/watch canary')), /Canary/, 'the canary does not count');
  });

  it('refuses the 6th wallet of a chat, read or not', async () => {
    const wallets = Array.from({ length: 7 }, (_, i) => addr(`wallet-${i}`));
    const w = await world({ open: true, found: Object.fromEntries(wallets.map((a) => [a, walletFound(a)])) });
    for (const a of wallets.slice(0, 5)) assert.match(w.textOf(await w.send(`/watch ${a}`)), /Now watching<\/b> account/);
    assert.equal(w.textOf(await w.send(`/watch ${wallets[5]}`)), REPLIES.limitWallets(5));
    assert.deepEqual(w.watches(4242).length, 5);
    assert.equal(w.identified.length, 6, 'a new wallet is known as one only after the read');
    await w.send(`/watch ${wallets[6]}`, { chatId: 7777 });
    assert.equal(w.textOf(await w.send(`/watch ${wallets[6]}`)), REPLIES.limitWallets(5));
    assert.equal(w.identified.length, 7, 'an existing wallet subject is refused without a read');
  });

  it('refuses the 31st /watch of a chat in a UTC day, and allows it the next day', async () => {
    const refused = (a) => ({ refusal: { code: 'nonce', address: a } });
    const many = Array.from({ length: 31 }, (_, i) => addr(`n${i}`));
    const w = await world({ open: true, found: Object.fromEntries(many.map((a) => [a, refused])) });
    for (const a of many.slice(0, 30)) await w.send(`/watch ${a}`);
    assert.equal(w.textOf(await w.send(`/watch ${many[30]}`)), REPLIES.limitDaily(30));
    assert.equal(w.identified.length, 30);
    const tomorrow = Date.UTC(2026, 10, 21, 0, 10);
    assert.match(w.textOf(await w.send(`/watch ${many[30]}`, { at: tomorrow })), /nonce account/);
  });

  it('stops onboarding at the daily cap and at the subject cap', async () => {
    const w = await world({ open: true, env: { ONBOARDING_PER_DAY: '2', MAX_SUBJECTS: '2' } });
    await w.send(`/watch ${addr('p1')}`);
    await w.send(`/watch ${addr('p2')}`, { chatId: 2 });
    assert.equal(w.textOf(await w.send(`/watch ${addr('p3')}`, { chatId: 3 })), REPLIES.capacityToday());

    const v = await world({ open: true, env: { MAX_SUBJECTS: '1' } });
    await v.send(`/watch ${addr('p1')}`);
    assert.equal(v.textOf(await v.send(`/watch ${addr('p2')}`, { chatId: 2 })), REPLIES.capacityTotal());
    assert.match(v.textOf(await v.send(`/watch ${addr('p1')}`, { chatId: 2 })), /Now watching/, 'an existing subject still works');
  });

  it('answers the 11th command of a minute once, then nothing, and counts per chat', async () => {
    const w = await world({ open: true });
    for (let i = 0; i < 10; i++) assert.ok(await w.send('/id', { at: NOW + i }));
    assert.equal(w.textOf(await w.send('/id', { at: NOW + 10 })), REPLIES.tooMany());
    assert.equal(await w.send('/id', { at: NOW + 11 }), null);
    assert.ok(await w.send('/id', { chatId: 9, at: NOW + 12 }));
    assert.ok(await w.send('/id', { at: NOW + 60000 }), 'a new minute');
  });
});

describe('groups', () => {
  const inGroup = (fromId) => ({ chatId: GROUP, chatType: 'supergroup', fromId });

  it('needs a chat admin for /watch, /unwatch and /stop, asked with getChatMember', async () => {
    const w = await world({ open: true, chatAdmins: [77] });
    const p = addr('p1');
    assert.equal(w.textOf(await w.send(`/watch ${p}`, inGroup(55))), REPLIES.groupAdmin());
    assert.deepEqual(w.identified, []);
    const r = await w.send(`/watch ${p}`, inGroup(77));
    assert.match(r.text, /Now watching/);
    assert.equal(typeof r.reply_parameters.message_id, 'number');
    assert.deepEqual(w.api.calls.map((c) => [c.method, c.params]), [
      ['getChatMember', { chat_id: GROUP, user_id: 55 }],
      ['getChatMember', { chat_id: GROUP, user_id: 77 }],
    ]);
    assert.equal(w.textOf(await w.send('/stop', inGroup(55))), REPLIES.groupAdmin());
    assert.match(w.textOf(await w.send('/list', inGroup(55))), /This chat follows 1 of 100 addresses/, '/list needs no admin');
  });

  it('answers in the topic of the command, and in no topic when the thread is one of replies', async () => {
    const w = await world({ open: true });
    const r = await w.send('/id', { ...inGroup(55), topicId: 12 });
    assert.equal(r.message_thread_id, 12);
    assert.equal(typeof r.reply_parameters.message_id, 'number');
    const inReplies = message('/id', inGroup(55));
    inReplies.message.message_thread_id = 31;
    assert.equal('message_thread_id' in (await w.run(inReplies)), false);
    assert.equal('message_thread_id' in (await w.send('/id', inGroup(55))), false);
  });

  it('counts an anonymous admin (sender_chat is the group) without asking Telegram', async () => {
    const w = await world({ open: true });
    await w.send(`/watch ${addr('p1')}`, { ...inGroup(1087968824), senderChat: GROUP });
    assert.deepEqual(w.watches(GROUP), [addr('p1')]);
    assert.equal(w.textOf(await w.run(update('group-anonymous-admin'))), REPLIES.stopped());
    assert.deepEqual(w.watches(GROUP), []);
    assert.equal(w.api.calls.length, 0);
  });

  it('ignores commands for other bots and unknown plain commands, and answers unknown ones addressed to Watch', async () => {
    const w = await world({ open: true });
    assert.equal(await w.run(update('group-command-other-bot', { address: addr('p1') })), null);
    assert.equal(await w.send('/roll', inGroup(55)), null);
    assert.equal(w.textOf(await w.send(`/roll@${BOT_USERNAME}`, inGroup(55))), REPLIES.unknown());
    assert.equal(w.textOf(await w.send('/roll')), REPLIES.unknown(), 'in a private chat');
  });

  it('without a username from the caller, compares /cmd@bot with the one getMe stored', async () => {
    const w = await world({ open: true });
    const deps = (at) => ({ ...w.deps(at), botUsername: undefined });
    assert.equal(await handleUpdate(message(`/id@${BOT_USERNAME}`, inGroup(55)), deps(NOW)), null, 'unknown username: nothing is answered');
    await store.setMeta(w.db, { bot_username: BOT_USERNAME });
    assert.equal((await handleUpdate(message(`/id@${BOT_USERNAME.toUpperCase()}`, inGroup(55)), deps(NOW + 61000))).text, REPLIES.id(GROUP));
    assert.equal(await handleUpdate(message('/id@another_test_bot', inGroup(55)), deps(NOW + 122000)), null);
  });

  it('deletes a chat\'s data when the bot is removed or blocked, and moves it when the group migrates', async () => {
    const w = await world({ open: true });
    await w.send(`/watch ${addr('p1')}`);
    await w.run(update('membership-added'));
    assert.deepEqual(w.watches(4242), [addr('p1')]);
    assert.equal(await w.run(update('membership-blocked')), null);
    assert.deepEqual(w.watches(4242), []);
    assert.equal(w.db.peek('SELECT COUNT(*) AS n FROM chats WHERE chat_id = 4242')[0].n, 0);

    await w.send(`/watch ${addr('p2')}`, { chatId: -4001234567, chatType: 'group', senderChat: -4001234567 });
    await w.run(update('group-migrated'));
    assert.deepEqual(w.watches(-4001234567), []);
    assert.deepEqual(w.watches(-1009876543210), [addr('p2')]);
  });
});

describe('deep links and other commands', () => {
  it('/start w_<address> watches it, /start canary follows the canary, /start alone welcomes', async () => {
    const w = await world({ open: true });
    assert.match(w.textOf(await w.send(`/start w_${addr('p1')}`)), /Now watching/);
    assert.deepEqual(w.watches(4242), [addr('p1')]);
    assert.match(w.textOf(await w.send('/start canary')), /Canary \(devnet\)/);
    assert.equal(w.textOf(await w.send('/start')), REPLIES.welcome(true));
    assert.equal(w.textOf(await w.send(`/start ${'x'.repeat(47)}`)), REPLIES.welcome(true));
    assert.equal(w.textOf(await w.send('/start something')), REPLIES.welcome(true));
  });

  it('/start shows the closed-beta line to a chat without the invite', async () => {
    const w = await world();
    assert.equal(w.textOf(await w.send('/start')), REPLIES.welcome(false));
    assert.equal(w.textOf(await w.send('/start', { chatId: ADMIN_CHAT })), REPLIES.welcome(true));
  });

  it('/id answers any chat, in or out of the beta', async () => {
    const w = await world();
    assert.equal(w.textOf(await w.send('/id', { chatId: 31337 })), REPLIES.id(31337));
  });

  it('/help states the limits from the config', async () => {
    const w = await world({ env: { MAX_WATCHES_PER_CHAT: '15' } });
    assert.match(w.textOf(await w.send('/help')), /Limits: 15 addresses per chat, 5 of them wallets; an address counts once, however many protocols and watches need it; 30 \/watch and \/follow per chat per UTC day; 10 commands per minute\./);
  });

  it('/list shows facts from the stored fingerprints, "not read" without a decoder, and the canary', async () => {
    const w = await world({ open: true });
    await w.send(`/watch ${addr('p1')}`);
    await w.send('/watch canary');
    const text = w.textOf(await w.send('/list'));
    assert.match(text, new RegExp(`^Program <code>${addr('p1')}</code>: last deployed at slot 99; upgrade authority <code>${KEY}</code>; no change seen since slot 100 \\(verified on-chain\\)$`, 'm'));
    assert.match(text, /^Canary \(devnet\): \/canary shows its status$/m);
    const bare = await handleCommand(parseUpdate(message('/list'), BOT_USERNAME), { ...w.deps(), decodeFingerprint: undefined });
    assert.match(bare.text, /: not read$/m);
  });

  it('/list sends a list longer than one message in parts of whole lines, each on request, and queues nothing', async () => {
    // The longest list a chat can have: the most watches allowed, all stake pools, and through each a multisig.
    const n = DEFAULT_LIMITS.maxWatchesPerChat;
    const pools = Array.from({ length: n }, (_, i) => addr(`list-pool-${i}`));
    const multisigs = pools.map((_, i) => addr(`list-multisig-${i}`));
    const found = {};
    pools.forEach((pool, i) => {
      const key = (role, kind) => addr(`list-${role}-${i}`, kind);
      const account = stakePool({ manager: key('manager', 'pda'), staker: key('staker'), stakeDeposit: key('deposit', 'pda'), validatorList: key('validators'), reserveStake: key('reserve'), poolMint: key('mint'), feeAccount: key('fees') });
      const authority = (role, kind) => ({ address: key(role, kind), kind: kind ?? 'single_key' });
      found[pool] = {
        subject: { address: pool, kind: 'stake_pool', poll_address: pool, slice: 'full', fp: fingerprint('stake_pool', account), slot: 400000000, authority: null, follows: [{ from: pool, to: multisigs[i], role: 'manager' }] },
        baselineFacts: { program: account.owner, poolMint: key('mint'), manager: authority('manager', 'pda'), staker: authority('staker'), stakeDepositAuthority: authority('deposit', 'pda'), slot: 400000000 },
      };
    });
    const w = await world({ open: true, found });
    for (const [i, ms] of multisigs.entries()) {
      const account = squadsV4({ createKey: addr('list-create-key'), threshold: 1, configAuthority: addr(`list-config-${i}`), members: [{ key: KEY, mask: 7 }] });
      await addWatch(w.db, 99, ms, { now: NOW, row: { kind: 'squads_v4', poll_address: ms, slice: 'full', fp: fingerprint('squads_v4', account), slot: 400000000, authority: null } });
    }
    for (const [i, pool] of pools.entries()) assert.match(w.textOf(await w.send(`/watch ${pool}`, { at: spread(i) })), /Now watching/);
    await w.send('/watch canary');
    const list = async (text) => (await handleUpdate(message(text), { ...w.deps(), decodeFingerprint })).text;

    const parts = [await list('/list')];
    for (let next; (next = /^Part (\d+) of \d+\. Send (\/list \d+) for the next part\.$/m.exec(parts.at(-1))); ) {
      assert.equal(Number(next[1]), parts.length);
      parts.push(await list(next[2]));
    }
    assert.ok(parts.length > 2, `${parts.length} parts`);
    const footer = 'Facts are from the latest finalized read. Scan: https://qanary.xyz/#a=&lt;address&gt;';
    for (const [i, text] of parts.entries()) {
      assert.ok(text.length <= MAX_MESSAGE, `part ${i + 1}: ${text.length} characters`);
      assert.deepEqual(text.split('\n').slice(-3), ['', `Part ${i + 1} of ${parts.length}.${i + 1 < parts.length ? ` Send /list ${i + 2} for the next part.` : ''}`, footer]);
      assert.equal(text.split('<code>').length, text.split('</code>').length);
    }
    const lines = parts.flatMap((text) => text.split('\n').slice(0, -3).filter(Boolean));
    assert.equal(lines[0], `<b>This chat follows ${n} of ${n} addresses</b> and the canary`);
    assert.deepEqual(lines.filter((l) => l.startsWith('Stake pool ')).map((l) => l.slice(17, l.indexOf('</code>'))), pools, 'every pool once, in the order they were added');
    assert.deepEqual(lines.filter((l) => l.startsWith('Squads v4 multisig ')).map((l) => l.slice(25, l.indexOf('</code>'))).sort(), [...multisigs].sort(), 'every multisig once');
    for (const l of lines.filter((x) => /^(Stake pool|Squads)/.test(x))) assert.match(l, /; no change seen since slot 400000000 \(verified on-chain\)$/, 'no line is cut');
    assert.equal(lines.length, 2 * n + 3, 'the two headings and the canary line besides');

    assert.equal(await list('/list 99'), parts.at(-1), 'past the end: the last part');
    for (const other of ['/list 0', '/list two', '/list 1.5']) assert.equal(await list(other), parts[0], other);
    assert.equal(w.db.peek('SELECT COUNT(*) AS n FROM outbox')[0].n, 0);
  });

  it('/list of one message says nothing about parts, whatever part is asked for', async () => {
    const w = await world({ open: true });
    await w.send(`/watch ${addr('p1')}`);
    const text = w.textOf(await w.send('/list'));
    assert.doesNotMatch(text, /Part /);
    assert.equal(w.textOf(await w.send('/list 2')), text);
  });

  it('/canary reads the stored state, without RPC', async () => {
    const w = await world();
    assert.match(w.textOf(await w.send('/canary')), /Watch has not read the canary yet/);
    await store.setMeta(w.db, { canary: { status: 'tripped', slot: 9, trippedSlot: 8, claimer: null, balance: '0', baseline: '5' } });
    assert.match(w.textOf(await w.send('/canary')), /Tripped flag set at slot 8; no claimer/);
  });
});

describe('/follow and /unfollow', () => {
  const V4 = listedMultisig('listed-v4');
  const CORAL = listedMultisig('listed-coral', 'coral_multisig');
  /** proto-a has 4 addresses behind 2 multisigs, proto-b 2; they share one program. */
  const protocols = () =>
    createProtocols({
      programs: { own1: V4.signers[0], keyed: addr('some-key'), shared: V4.signers[1], onlyB: CORAL.signers[0] },
      pools: { pool: { manager: CORAL.signers[0] } },
      multisigs: [V4, CORAL],
      protocols: { 'proto-a': ['own1', 'keyed', 'shared', 'pool'], 'proto-b': ['shared', 'onlyB'] },
    });
  const A = { slug: 'proto-a', name: 'Proto A' };
  const B = { slug: 'proto-b', name: 'Proto B' };
  async function following(options) {
    const p = options?.protocols ?? protocols();
    const w = await world({ open: true, ...options, protocols: p });
    const say = async (text, opts) => w.textOf(await w.send(text, opts));
    const counted = (chatId = 4242) => w.db.peek('SELECT add_count FROM chats WHERE chat_id = ?1', chatId)[0]?.add_count ?? 0;
    return { ...w, p, say, counted, reads: p.chain.reads };
  }

  it('/follow alone lists the protocols, marks those followed, and gives the places taken', async () => {
    const w = await following();
    const guide = (followed, total) => FOLLOW_TEXT.guide({ date: w.p.list.date, protocols: [{ ...A, addresses: 4, followed }, { ...B, addresses: 2, followed: false }] }, { total, limit: 100 });
    assert.equal(await w.say('/follow'), guide(false, 0));
    await w.say('/follow proto-a');
    assert.equal(await w.say('/follow'), guide(true, 4));
    assert.equal(w.reads.length, 1);
  });

  it('follows a protocol by command, in capitals, and by deep link, with one read each', async () => {
    const w = await following();
    const text = await w.say('/follow proto-a');
    assert.equal(text, [
      '<b>Now following Proto A</b>',
      '3 programs and 1 stake pool (verified on-chain)',
      '2 multisigs behind them (verified on-chain). They do not count to the limit.',
      'For 1 of the 3 programs Watch names no multisig: the upgrade authority is one key, a governance program or an address it could not identify. A change of that authority is still reported.',
      'A stake pool has three authorities: a manager, a staker and a stake deposit authority. For 2 of the 3 here Watch names no multisig. A change of them is still reported, and <code>/list proto-a</code> shows each one.',
      'This chat follows 4 of 100 addresses.',
      'Watch reads finalized state about once a minute and reports changes after they execute.',
      'Read at slot 1000 (finalized).',
      '<code>/unfollow proto-a</code> stops it.',
    ].join('\n'));
    assert.deepEqual(w.watches(4242), w.p.addresses('proto-a').sort());
    assert.deepEqual(w.identified, []);
    for (const [chatId, sent] of [[5, '/follow PROTO-A'], [6, '/start p_proto-a']]) assert.equal(await w.say(sent, { chatId }), text, sent);
    assert.equal(w.reads.length, 3);
    assert.match(await w.say('/follow proto-b'), /\n1 of these addresses is also followed for another protocol or by a \/watch of this chat, so it counts once\.\nThis chat follows 5 of 100 addresses\./);
  });

  it('answers an update that Telegram delivers twice in the same words, with nothing added', async () => {
    const w = await following();
    const u = message('/start p_proto-a');
    const replies = [w.textOf(await w.run(u)), w.textOf(await w.run(u))];
    assert.match(replies[0], /^<b>Now following Proto A<\/b>/);
    assert.equal(replies[1], replies[0]);
    assert.deepEqual(w.watches(4242), w.p.addresses('proto-a').sort());
    const stop = message('/unfollow proto-a');
    assert.equal(w.textOf(await w.run(stop)), FOLLOW_TEXT.stopped(A, { removed: 4, stayed: 0, total: 0 }, 100));
    assert.equal(w.textOf(await w.run(stop)), FOLLOW_TEXT.notFollowing(A));
  });

  it('answers a name that is on no list without a read, and a payload it does not know with the welcome', async () => {
    const w = await following();
    for (const name of ['proto-c', 'constructor', '__proto__', 'proto.a', addr('p1')]) {
      assert.equal(await w.say(`/follow ${name}`), FOLLOW_TEXT.unknown(), name);
      assert.equal(await w.say(`/unfollow ${name}`), FOLLOW_TEXT.unknown(), name);
    }
    assert.equal(await w.say('/start p_proto-c'), FOLLOW_TEXT.unknown());
    for (const payload of [`p_${'a'.repeat(45)}`, 'p_', 'p_Proto']) assert.equal(await w.say(`/start ${payload}`), REPLIES.welcome(true), payload);
    assert.deepEqual([w.reads, w.watches(4242), w.counted()], [[], [], 0]);
  });

  it('asks every gate before it reads the chain', async () => {
    const shut = async (options, meta, expected, send = {}) => {
      const w = await following(options);
      await store.setMeta(w.db, meta);
      assert.equal(await w.say('/follow proto-a', send), expected);
      assert.deepEqual([w.reads, w.watches(send.chatId ?? 4242)], [[], []], expected);
    };
    await shut({}, { paused: '1' }, REPLIES.paused());
    await shut({}, { open: '0' }, REPLIES.closedBeta('proto-a'));
    await shut({}, {}, REPLIES.groupAdmin(), { chatId: GROUP, chatType: 'supergroup', fromId: 55 });
    await shut({ env: { ONBOARDING_PER_DAY: '0' } }, {}, REPLIES.capacityToday());
    await shut({ env: { MAX_SUBJECTS: '3' } }, {}, REPLIES.capacityTotal());

    const w = await following({ env: { ADDS_PER_CHAT_PER_DAY: '1' } });
    await w.say('/follow proto-a');
    assert.equal(await w.say('/follow proto-b'), REPLIES.limitDaily(1), 'a /follow counts as one /watch');
    assert.equal(await w.say(`/watch ${addr('p1')}`), REPLIES.limitDaily(1));
    assert.equal(w.reads.length, 1);

    const v = await following();
    for (let i = 0; i < 10; i++) await v.send('/id', { at: NOW + i });
    assert.equal(await v.say('/follow proto-a', { at: NOW + 10 }), REPLIES.tooMany());
    assert.deepEqual(v.reads, []);
  });

  it('counts only the addresses that are new to Watch against the number it can poll', async () => {
    const w = await following({ env: { MAX_SUBJECTS: '6' } });
    assert.match(await w.say('/follow proto-a'), /Now following/, '4 addresses and 2 multisigs');
    assert.match(await w.say('/follow proto-a', { chatId: 5 }), /Now following/);
    assert.equal(await w.say('/follow proto-b', { chatId: 5 }), REPLIES.capacityTotal());
  });

  it('refuses a follow that does not fit, with the numbers, before any read, and counts nothing', async () => {
    const w = await following({ env: { MAX_WATCHES_PER_CHAT: '5' } });
    await w.say(`/watch ${w.p.at('shared')}`);
    await w.say(`/watch ${addr('p1')}`);
    await w.say(`/watch ${addr('p2')}`);
    const before = w.watches(4242);
    const refusal = 'Following Proto A needs 3 more addresses, and this chat has 2 left: it follows 3 of 5. Nothing was added. /unwatch &lt;address&gt; and /unfollow &lt;protocol&gt; make room.';
    assert.equal(await w.say('/follow proto-a'), refusal);
    assert.deepEqual([w.reads, w.watches(4242), w.counted()], [[], before, 3]);
    await w.say(`/unwatch ${addr('p1')}`);
    assert.match(await w.say('/follow proto-a'), /\nThis chat follows 5 of 5 addresses\.\n/, 'an exact fit');
    assert.match(await w.say(`/watch ${addr('p1')}`), /^This chat follows 5 of 5 addresses, the most Watch allows per chat\./);
  });

  it('refuses it too when another command took the room while the chain was read', async () => {
    const w = await following({ env: { MAX_WATCHES_PER_CHAT: '4' } });
    const { mainnet } = w.p.chain;
    const { getMultiple } = mainnet;
    mainnet.getMultiple = async (...args) => {
      await w.say(`/watch ${addr('p1')}`);
      return getMultiple(...args);
    };
    assert.equal(await w.say('/follow proto-a'), FOLLOW_TEXT.noRoom(A, { missing: 4, total: 1, limit: 4 }));
    assert.deepEqual(w.watches(4242), [addr('p1')]);
  });

  it('a /follow that a /stop of the chat overtakes adds nothing and answers nothing', async () => {
    const w = await following();
    const { mainnet } = w.p.chain;
    const { getMultiple } = mainnet;
    mainnet.getMultiple = async (...args) => {
      assert.equal(await w.say('/stop'), REPLIES.stopped());
      return getMultiple(...args);
    };
    assert.equal(await w.send('/follow proto-a'), null);
    assert.deepEqual([w.watches(4242), w.db.peek('SELECT chat_id FROM chats')], [[], []]);
  });

  it('reads again what the reply lacks before it leaves an address out, and says when the follow covers less than before', async () => {
    const w = await following();
    await w.say('/follow proto-a');
    const { getMultiple } = w.p.chain.mainnet;
    const lacking = w.p.list.programData[w.p.at('keyed')];
    let short = true;
    w.p.chain.mainnet.getMultiple = async (addresses, options) => {
      const reply = await getMultiple(addresses, options);
      const accounts = reply.accounts.map((a, i) => (short && addresses[i] === lacking ? null : a));
      short = false;
      return { ...reply, accounts };
    };
    assert.match(await w.say('/follow proto-a'), /\nThis chat follows 4 of 100 addresses\./);
    assert.deepEqual(w.reads.map((r) => r.length), [7, 7, 2]);
    assert.deepEqual(w.watches(4242), w.p.addresses('proto-a').sort());

    w.p.accounts.set(lacking, null);
    const left = await w.say('/follow proto-a');
    assert.match(left, new RegExp(`\\nNot followed, as no key can change it now: <code>${w.p.at('keyed')}</code> \\(verified on-chain\\)\\nThis follow no longer covers 1 address it had before\\.\\nThis chat follows 3 of 100 addresses\\.`));
    assert.doesNotMatch(await w.say('/follow proto-a'), /no longer covers/);
  });

  it('adds nothing when the chain cannot be read, or when no listed address can be followed, and counts the read', async () => {
    const w = await following();
    const { mainnet } = w.p.chain;
    const { getMultiple } = mainnet;
    mainnet.getMultiple = async () => {
      throw new Error('down');
    };
    assert.equal(await w.say('/follow proto-a'), FOLLOW_TEXT.readFailed(A));
    assert.deepEqual([w.watches(4242), w.counted()], [[], 1]);
    mainnet.getMultiple = getMultiple;
    for (const label of ['shared', 'onlyB']) w.p.setAuthority(label, null);
    assert.equal(await w.say('/follow proto-b'), FOLLOW_TEXT.nothing(B));
    assert.deepEqual([w.watches(4242), w.counted()], [[], 2]);
    assert.match(await w.say('/follow proto-a'), new RegExp(`\\nNot followed, as no key can change it now: <code>${w.p.at('shared')}</code> \\(verified on-chain\\)\\nThis chat follows 3 of 100 addresses\\.`));
  });

  it('/unfollow removes what no other follow and no /watch of the chat needs, also while Watch is paused', async () => {
    const w = await following();
    assert.equal(await w.say('/unfollow'), FOLLOW_TEXT.usageUnfollow());
    await w.say('/follow proto-a');
    await w.say('/follow proto-b');
    await w.say(`/watch ${w.p.at('own1')}`);
    await store.setMeta(w.db, { paused: '1', open: '0' });
    assert.equal(await w.say('/unfollow Proto-A'), '<b>Stopped following Proto A</b>\n2 addresses removed. 2 stay, because another followed protocol or a /watch of this chat needs them.\nThis chat follows 3 of 100 addresses.');
    assert.deepEqual(w.watches(4242), ['own1', 'shared', 'onlyB'].map(w.p.at).sort());
    assert.equal(await w.say('/unfollow proto-a'), FOLLOW_TEXT.notFollowing(A));
  });

  it('needs a chat admin in a group for /follow and /unfollow, and shows the list to everyone', async () => {
    const w = await following({ chatAdmins: [77] });
    const inGroup = (fromId) => ({ chatId: GROUP, chatType: 'supergroup', fromId });
    assert.match(await w.say('/follow proto-a', inGroup(77)), /Now following/);
    assert.equal(await w.say('/unfollow proto-a', inGroup(55)), REPLIES.groupAdmin());
    assert.match(await w.say('/follow', inGroup(55)), /Proto A: 4 addresses, followed$/m);
    assert.match(await w.say('/unfollow proto-a', inGroup(77)), /Stopped following/);
  });

  it('a protocol that left the list stays followed under its slug, and /unfollow still stops it', async () => {
    const w = await following();
    await w.say('/follow proto-a');
    delete w.p.list.protocols['proto-a'];
    assert.match(await w.say('/list'), /^proto-a: 4 addresses; no longer a list Watch has, <code>\/unfollow proto-a<\/code> stops it$/m);
    assert.equal(await w.say('/follow proto-a'), FOLLOW_TEXT.unknown());
    assert.match(await w.say('/list proto-a'), /^<b>proto-a: 4 addresses<\/b>\n/);
    assert.equal(await w.say('/unfollow proto-a'), FOLLOW_TEXT.stopped({ slug: 'proto-a', name: 'proto-a' }, { removed: 4, stayed: 0, total: 0 }, 100));
    assert.equal(await w.say('/unfollow proto-a'), FOLLOW_TEXT.unknown());
  });

  it('/watch of an address the chat follows through protocols needs no read and no place, and /unwatch says what still needs it', async () => {
    const w = await following({ env: { MAX_WATCHES_PER_CHAT: '5' } });
    const shared = w.p.at('shared');
    await w.say('/follow proto-a');
    await w.say('/follow proto-b');
    assert.equal(await w.say(`/unwatch ${shared}`), FOLLOW_TEXT.stillFollowed(shared, [A, B], false));
    assert.equal(await w.say(`/watch ${shared}`), FOLLOW_TEXT.watchedToo(shared, [A, B]), 'also with every place taken');
    assert.equal(await w.say(`/watch ${shared}`), REPLIES.alreadyWatching(shared));
    assert.deepEqual([w.identified, w.counted()], [[], 2]);
    assert.equal(await w.say(`/unwatch ${shared}`), FOLLOW_TEXT.stillFollowed(shared, [A, B], true));
    await w.say('/unfollow proto-b');
    await w.say('/unfollow proto-a');
    assert.equal(await w.say(`/unwatch ${shared}`), REPLIES.notWatching(shared));
  });

  it('/watch goes on as for a new address when an /unfollow took it away since the context was read', async () => {
    const w = await following();
    const keyed = w.p.at('keyed');
    await w.say('/follow proto-a');
    const { prepare } = w.db;
    const deps = w.deps();
    // The first write of the /watch is its own row; the /unfollow lands just before it.
    let landed = false;
    deps.db = {
      ...w.db,
      prepare: prepare.bind(w.db),
      batch: async (statements) => {
        if (!landed && statements.some((s) => /^\s*INSERT INTO watches/.test(s.sql ?? ''))) {
          landed = true;
          await store.unfollowProtocol(w.db, 4242, 'proto-a');
        }
        return w.db.batch(statements);
      },
    };
    const text = (await handleUpdate(message(`/watch ${keyed}`), deps)).text;
    assert.equal(landed, true);
    assert.match(text, /^<b>Now watching<\/b> program/);
    assert.deepEqual([w.identified, w.watches(4242)], [[keyed], [keyed]]);
  });

  it('/list gives a protocol one line and its addresses on request, and says when its list has changed', async () => {
    const w = await following();
    await w.say('/follow proto-b');
    await w.say('/follow proto-a');
    await w.say(`/watch ${addr('p1')}`);
    await w.say('/watch canary');
    const whole = (await w.say('/list')).split('\n');
    assert.deepEqual(whole.slice(0, 8), [
      '<b>This chat follows 6 of 100 addresses</b> and the canary',
      '<b>Lists</b>',
      'Proto A: 4 addresses, <code>/list proto-a</code> shows them',
      'Proto B: 2 addresses, <code>/list proto-b</code> shows them',
      'An address counts once, also when several lists share it.',
      '',
      '<b>Watched by address</b>',
      whole[7],
    ]);
    assert.match(whole[7], new RegExp(`^Program <code>${addr('p1')}</code>: `));
    assert.equal(whole[8], 'Canary (devnet): /canary shows its status');

    const one = await w.say('/list PROTO-B');
    assert.match(one, /^<b>Proto B: 2 addresses<\/b>\n/);
    assert.match(one, new RegExp(`^Program <code>${w.p.at('onlyB')}</code>: last deployed at slot 100; upgrade authority <code>${CORAL.signers[0]}</code>; no change seen since slot 1000 \\(verified on-chain\\)$`, 'm'));
    assert.match(one, new RegExp(`^Coral multisig <code>${CORAL.address}</code> through <code>${w.p.at('onlyB')}</code>: not read$`, 'm'));
    assert.doesNotMatch(one, new RegExp(w.p.at('own1')));
    for (const other of ['/list proto-c', '/list 2']) assert.equal((await w.say(other)).split('\n')[0], whole[0], other);

    w.p.list.protocols['proto-b'].programs.pop();
    const differs = /^Proto B: \d address(?:es)?; its list differs by (\d) address(?:es)?\. <code>\/follow proto-b<\/code> reads the list again and names what it leaves out$/m;
    assert.equal(differs.exec(await w.say('/list'))[1], '1');
    w.p.list.protocols['proto-b'].programs.push(w.p.at('own1'));
    assert.equal(differs.exec(await w.say('/list'))[1], '2', 'one left and one came: as many as before, but not the same');
    await w.say('/follow proto-b');
    assert.match(await w.say('/list'), /^Proto B: 2 addresses, <code>\/list proto-b<\/code> shows them$/m);
    // A program that no key can change is left out each time: what /list says about it stays true.
    w.p.setAuthority('own1', null);
    for (let i = 0; i < 2; i++) {
      assert.match(await w.say('/follow proto-b'), /\nNot followed, as no key can change it now: /);
      assert.match(await w.say('/list'), /^Proto B: 1 address; its list differs by 1 address\. /m);
    }
    await w.say('/unfollow proto-b');
    assert.equal(await w.say('/list proto-b'), FOLLOW_TEXT.notFollowing(B));
  });

  it('/list <protocol> comes in parts that name the protocol, each within one message', async () => {
    const labels = Array.from({ length: 30 }, (_, i) => `many-${i}`);
    const w = await following({ protocols: createProtocols({ programs: Object.fromEntries(labels.map((l) => [l, KEY])), protocols: { many: labels } }) });
    await w.say('/follow many');
    const parts = [await w.say('/list many')];
    for (let next; (next = /^Part \d+ of \d+\. Send (\/list many \d+) for the next part\.$/m.exec(parts.at(-1))); ) parts.push(await w.say(next[1]));
    assert.ok(parts.length > 1);
    for (const text of parts) assert.ok(text.length <= MAX_MESSAGE);
    assert.deepEqual(parts.join('\n').match(/^Program <code>[^<]+/gm).map((l) => l.slice(14)).sort(), labels.map(w.p.at).sort());
  });

  it('answers /follow on a database of the version before, with the watches it had', async () => {
    const p = protocols();
    const w = await world({ open: true, schema: 3, protocols: p });
    w.db.sqlite.exec(`INSERT INTO chats (chat_id, type, created_at) VALUES (4242, 'private', ${NOW});
      INSERT INTO watches (chat_id, subject, created_at) VALUES (4242, '${p.at('shared')}', ${NOW})`);
    w.db.sqlite.prepare("INSERT INTO subjects (address, kind, poll_address, slice, bucket, fp, slot, authority, created_at) VALUES (?, 'program', ?, 'head', 3, 'fp-old', 7, ?, 0)").run(p.at('shared'), p.list.programData[p.at('shared')], KEY);
    const text = w.textOf(await w.send('/follow proto-b'));
    assert.match(text, /\n1 of these addresses is also followed for another protocol or by a \/watch of this chat, so it counts once\.\nThis chat follows 2 of 100 addresses\./);
    assert.match(w.textOf(await w.send('/unfollow proto-b')), /\n1 address removed\. 1 stays, /);
    assert.deepEqual(w.watches(4242), [p.at('shared')]);
    assert.deepEqual(w.db.peek('SELECT fp, slot FROM subjects WHERE address = ?1', p.at('shared')), [{ fp: 'fp-old', slot: 7 }]);
  });

  it('follows every multisig of the key tracker at once without a read, by command and by deep link', async () => {
    const p = protocols();
    p.list.tracker = { slug: 'key-tracker', name: 'Key tracker', date: '28 December 2026', multisigs: [V4.address, CORAL.address].sort() };
    const T = p.list.tracker;
    const w = await following({ protocols: p });
    assert.match(await w.say('/follow'), /\n<code>\/follow key-tracker<\/code>  Key tracker: the 2 multisigs of qanary\.xyz\/keys\. Watch reports each new signer and what kind of key it is\.\n/);
    const text = await w.say('/follow key-tracker');
    assert.match(text, /^<b>Now following Key tracker<\/b>\n2 multisigs, as qanary\.xyz\/keys listed them on 28 December 2026\./);
    assert.match(text, /\nThis chat follows 2 of 100 addresses\.\n/);
    assert.equal(await w.say('/start p_key-tracker', { chatId: 5 }), text);
    assert.deepEqual([w.reads, w.watches(4242)], [[], T.multisigs]);
    assert.deepEqual(w.db.peek('SELECT address, kind, slice, fp FROM subjects ORDER BY address'), T.multisigs.map((address) => ({ address, kind: p.list.multisigs[address].kind, slice: 'full', fp: null })));
    assert.match(await w.say('/follow'), /multisigs of qanary\.xyz\/keys, followed\. /);
    assert.match(await w.say('/list'), /\nKey tracker: 2 addresses, <code>\/list key-tracker<\/code> shows them\n/);

    // Behind a protocol the same multisigs are followed without a place of their own, and /unfollow leaves them there.
    assert.match(await w.say('/follow proto-a'), /\nThis chat follows 6 of 100 addresses\./);
    assert.equal(await w.say('/unfollow key-tracker'), FOLLOW_TEXT.stopped(T, { removed: 2, stayed: 0, total: 4 }, 100));
    assert.equal(w.db.peek('SELECT COUNT(*) AS n FROM subjects WHERE address IN (?1, ?2)', ...T.multisigs)[0].n, 2);
    assert.equal(await w.say('/unfollow key-tracker'), FOLLOW_TEXT.notFollowing(T));
  });

  it('refuses the key tracker whole when it does not fit', async () => {
    const p = protocols();
    p.list.tracker = { slug: 'key-tracker', name: 'Key tracker', date: '28 December 2026', multisigs: [V4.address, CORAL.address] };
    const w = await following({ protocols: p, env: { MAX_WATCHES_PER_CHAT: '1' } });
    assert.equal(await w.say('/follow key-tracker'), FOLLOW_TEXT.noRoom(p.list.tracker, { missing: 2, total: 0, limit: 1 }));
    assert.deepEqual(w.watches(4242), []);
  });

  it('holds every listed protocol in the places of one chat, and all together with more places', async () => {
    const chain = chainOf(listedAccounts(FOLLOW_LIST));
    const w = await following({ protocols: { list: FOLLOW_LIST, chain }, env: { MAX_WATCHES_PER_CHAT: '200', ADDS_PER_CHAT_PER_DAY: '100' } });
    const distinct = new Set();
    for (const [i, [slug, { programs, pools }]] of Object.entries(FOLLOW_LIST.protocols).entries()) {
      const addresses = [...programs, ...pools];
      assert.ok(addresses.length <= DEFAULT_LIMITS.maxWatchesPerChat, slug);
      for (const a of addresses) assert.ok(followable(a), `${slug}: ${a}`);
      assert.match(await w.say(`/follow ${slug}`, { chatId: 9000 + i }), new RegExp(`\\nThis chat follows ${addresses.length} of 200 addresses\\.`), slug);
      const before = distinct.size;
      for (const a of addresses) distinct.add(a);
      const again = before + addresses.length - distinct.size;
      const text = await w.say(`/follow ${slug}`);
      assert.match(text, new RegExp(`\\nThis chat follows ${distinct.size} of 200 addresses\\.`), slug);
      assert.equal(/ also followed for another protocol /.test(text), again > 0, slug);
    }
    const listed = await w.say('/list');
    assert.ok(listed.startsWith(`<b>This chat follows ${distinct.size} of 200 addresses</b>\n`));
    assert.doesNotMatch(listed, /Part /, 'one line for each protocol fits one message');
    assert.equal(listed.match(/ shows them$/gm).length, Object.keys(FOLLOW_LIST.protocols).length);
  });
});

describe('admin commands', () => {
  it('are refused to every other chat as unknown commands, and change nothing', async () => {
    const w = await world();
    for (const c of ['/stats', '/open', '/close', '/pause', '/resume']) assert.equal(w.textOf(await w.send(c)), REPLIES.unknown(), c);
    const meta = Object.fromEntries(w.db.peek('SELECT k, v FROM meta').map((r) => [r.k, r.v]));
    assert.equal(meta.open, '0');
    assert.equal(meta.paused, '0');
  });

  it('in a group admin chat, answer its chat admins only', async () => {
    const w = await world({ env: { ADMIN_CHAT_ID: String(GROUP) }, chatAdmins: [77] });
    const inGroup = (fromId) => ({ chatId: GROUP, chatType: 'supergroup', fromId });
    assert.equal(w.textOf(await w.send('/open', inGroup(55))), REPLIES.unknown());
    assert.equal(w.db.peek("SELECT v FROM meta WHERE k = 'open'")[0].v, '0');
    assert.equal(w.textOf(await w.send('/open', inGroup(77))), REPLIES.opened());
    assert.equal(w.db.peek("SELECT v FROM meta WHERE k = 'open'")[0].v, '1');
  });

  it('/stats gives the numbers and the invite link', async () => {
    const w = await world({ open: true });
    await w.send(`/watch ${addr('p1')}`);
    const text = w.textOf(await w.send('/stats', { chatId: ADMIN_CHAT }));
    assert.match(text, /^Subjects: 1 \(program 1, program_v4 0, mint 0, squads_v4 0, squads_v3 0, coral_multisig 0, stake_pool 0, wallet 0\); counts head 1, full 0, wallets 0$/m);
    assert.match(text, /^Chats: 2 \(0 have access\); watches: 1 \(0 on the canary\); protocol follows: 0$/m);
    assert.match(text, /^Use: 1 chats follow an address, 0 of them for a week or longer; 0 turned the weekly summary off$/m);
    assert.ok(text.includes(`Invite: https://t.me/${BOT_USERNAME}?start=beta_${await betaCode(BOT_TOKEN)}`));
  });

  it('/pause stops /watch until /resume', async () => {
    const w = await world({ open: true });
    assert.equal(w.textOf(await w.send('/pause', { chatId: ADMIN_CHAT })), REPLIES.pausedNow());
    assert.equal(w.textOf(await w.send(`/watch ${addr('p1')}`)), REPLIES.paused());
    assert.match(w.textOf(await w.send('/list')), /follows 0 of 100 addresses/, 'other commands still answer');
    assert.equal(w.textOf(await w.send('/resume', { chatId: ADMIN_CHAT })), REPLIES.resumed());
    assert.match(w.textOf(await w.send(`/watch ${addr('p1')}`)), /Now watching/);
  });

  it('a Squads multisig from the resolver brings its vault rows, and links a watched program', async () => {
    const ms = addr('multisig');
    const vault = addr('vault-0', 'pda');
    const prog = addr('vault-program');
    const found = {
      [prog]: { ...programFound(prog), subject: { ...programFound(prog).subject, authority: vault } },
      [ms]: {
        subject: { address: ms, kind: 'squads_v4', poll_address: ms, slice: 'full', fp: 'fp-ms', slot: 5, authority: null, controllers: [{ address: vault, level: 'verified', multisig: ms, vault_index: 0 }] },
        baselineFacts: { summary: { threshold: 1, time_lock_seconds: 0, members: 1, voters: 1, member_kinds: { single_key: 1, pda: 0, burned: 0 }, config_authority: null, rentCollector: null }, vaults: [vault], linked: [{ program: prog, vault_index: 0 }], slot: 5 },
      },
    };
    const w = await world({ open: true, found });
    await w.send(`/watch ${prog}`, { chatId: 1 });
    const r = await w.send(`/watch ${ms}`, { chatId: 2 });
    assert.match(r.text, /^<b>Now watching<\/b> Squads v4 multisig/);
    assert.deepEqual(w.db.peek('SELECT from_subject, to_subject FROM follows'), [{ from_subject: prog, to_subject: ms }]);
    assert.deepEqual(await store.watchersOf(w.db, [ms]), [
      { chatId: 1, subject: ms, via: prog, viaKind: 'program' },
      { chatId: 2, subject: ms },
    ]);
  });
});
