import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SYSTEM_PROGRAM, TOKEN_PROGRAM } from '../../app/src/lib/authority/constants.mjs';
import { handleCommand, handleUpdate, inviteLink } from '../src/commands.mjs';
import { DEFAULT_LIMITS } from '../src/config.mjs';
import { decodeFingerprint, fingerprint } from '../src/detectors.mjs';
import { MAX_MESSAGE, REPLIES } from '../src/messages.mjs';
import * as store from '../src/store.mjs';
import { betaCode, parseUpdate } from '../src/telegram.mjs';
import { squadsV4, stakePool } from './helpers/accounts.mjs';
import { createD1 } from './helpers/d1-sqlite.mjs';
import { blockNetwork } from './helpers/fake-fetch.mjs';
import { BOT_USERNAME, message, update } from './helpers/updates.mjs';
import { ADMIN_CHAT, addr, BOT_TOKEN, fakeApi, freshDb, testConfig } from './helpers/world.mjs';

blockNetwork();

const NOW = Date.UTC(2026, 10, 20, 0, 30, 0);
const GROUP = -1001234567890;
const KEY = addr('upgrade-key');

const programFound = (a) => ({
  subject: { address: a, kind: 'program', poll_address: addr(`programdata-of-${a}`, 'pda'), slice: 'head', fp: `fp-${a}`, slot: 100, authority: KEY },
  baselineFacts: { loader: 'upgradeable', deploySlot: 99, authority: { address: KEY, kind: 'single_key' }, slot: 100 },
});
const walletFound = (a) => ({ subject: { address: a, kind: 'wallet', poll_address: a, slice: 'head', fp: '-', slot: 100, authority: null }, baselineFacts: { exists: false, slot: 100 } });

/**
 * A Watch with a migrated D1 shim. `send(text, opts)` runs a message update through handleUpdate with a clock that
 * moves 61 s per update (so the per-minute limit stays out of the way unless a test pins `at`). `identify` answers
 * from `found` by address, else a program; every address it is asked about is recorded.
 */
async function world({ open = false, env = {}, found = {}, chatAdmins = [], schema = null } = {}) {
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
    decodeFingerprint: (kind, fp) => (fp?.startsWith('fp-') ? { deploySlot: 99, authority: KEY } : null),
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
  it('refuses the 21st watch of a chat before reading the chain', async () => {
    const w = await world({ open: true });
    for (let i = 0; i < 20; i++) assert.match(w.textOf(await w.send(`/watch ${addr(`p${i}`)}`)), /Now watching/);
    assert.equal(w.textOf(await w.send(`/watch ${addr('p20')}`)), REPLIES.limitWatches(20));
    assert.equal(w.identified.length, 20);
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
    assert.match(w.textOf(await w.send('/list', inGroup(55))), /This chat follows 1 address/, '/list needs no admin');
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
    assert.match(w.textOf(await w.send('/help')), /Limits: 15 addresses per chat, 5 of them wallets; 30 \/watch per chat per UTC day; 10 commands per minute\./);
  });

  it('/list shows facts from the stored fingerprints, "not read" without a decoder, and the canary', async () => {
    const w = await world({ open: true });
    await w.send(`/watch ${addr('p1')}`);
    await w.send('/watch canary');
    const text = w.textOf(await w.send('/list'));
    assert.match(text, new RegExp(`^Program <code>${addr('p1')}</code>: last deployed at slot 99; upgrade authority <code>${KEY}</code>; last change seen at slot 100 \\(verified on-chain\\)$`, 'm'));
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
      await store.addWatch(w.db, 99, ms, { now: NOW, row: { kind: 'squads_v4', poll_address: ms, slice: 'full', fp: fingerprint('squads_v4', account), slot: 400000000, authority: null } });
    }
    for (const pool of pools) assert.match(w.textOf(await w.send(`/watch ${pool}`)), /Now watching/);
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
    assert.equal(lines[0], `<b>This chat follows ${n} addresses</b> and the canary`);
    assert.deepEqual(lines.filter((l) => l.startsWith('Stake pool ')).map((l) => l.slice(17, l.indexOf('</code>'))), pools, 'every pool once, in the order they were added');
    assert.deepEqual(lines.filter((l) => l.startsWith('Squads v4 multisig ')).map((l) => l.slice(25, l.indexOf('</code>'))).sort(), [...multisigs].sort(), 'every multisig once');
    for (const l of lines.filter((x) => /^(Stake pool|Squads)/.test(x))) assert.match(l, /; last change seen at slot 400000000 \(verified on-chain\)$/, 'no line is cut');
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
    assert.match(text, /^Chats: 2 \(0 redeemed the invite\); watches: 1 \(0 on the canary\)$/m);
    assert.ok(text.includes(`Invite: https://t.me/${BOT_USERNAME}?start=beta_${await betaCode(BOT_TOKEN)}`));
  });

  it('/pause stops /watch until /resume', async () => {
    const w = await world({ open: true });
    assert.equal(w.textOf(await w.send('/pause', { chatId: ADMIN_CHAT })), REPLIES.pausedNow());
    assert.equal(w.textOf(await w.send(`/watch ${addr('p1')}`)), REPLIES.paused());
    assert.match(w.textOf(await w.send('/list')), /follows nothing yet/, 'other commands still answer');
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
