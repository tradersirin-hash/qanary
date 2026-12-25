// Commands, answered in the webhook's response body. Every command is idempotent (Telegram may deliver an update
// twice) and counted against the chat's per-minute limit; /watch and /follow also count against the chat's and Watch's
// daily limits. While meta.open is not '1', those two work for the admin chat and for chats with access: those that redeemed
// the invite, and those whose /request the admin approved.

import { PLUMBING } from '../../app/src/lib/authority/constants.mjs';
import { isAddress, SMALL_ORDER } from '../../app/src/lib/authority/keys.mjs';
import { FOLLOW_LIST } from './followList.mjs';
import * as store from './store.mjs';
import { adminNotice, baselineReply, canaryStatusReply, FOLLOW_TEXT, helpReply, listReply, refusalReply, REPLIES, REQUEST_TEXT, statsReply } from './messages.mjs';
import { betaCode, parseUpdate, replyInBody, secretMatches } from './telegram.mjs';

const GROUP_TYPES = new Set(['group', 'supergroup']);
const CHAT_ADMIN = new Set(['creator', 'administrator']);
const USER_COMMANDS = new Set(['start', 'help', 'watch', 'unwatch', 'follow', 'unfollow', 'list', 'weekly', 'request', 'canary', 'stop', 'id']);
const ADMIN_COMMANDS = new Set(['stats', 'requests', 'approve', 'decline', 'open', 'close', 'pause', 'resume']);
/** /approve_12 and /decline_12, which Telegram turns into links that send them. */
const ANSWER = /^(approve|decline)_(\d{1,9})$/;
/** Deep-link payloads are at most 64 characters; Watch's are at most 46 ("w_" and a 44-character address). */
const MAX_PAYLOAD = 46;
const BETA_PAYLOAD = /^beta_([0-9a-f]{16})$/;
const WATCH_PAYLOAD = /^w_([1-9A-HJ-NP-Za-km-z]{32,44})$/;
const FOLLOW_PAYLOAD = /^p_([a-z0-9-]{1,44})$/;
/** A protocol's slug: also one that has left the list, so a chat can still send /unfollow for it. */
const SLUG = /^[a-z0-9-]{1,44}$/;

/** How many requests /requests shows, and how many can wait before a new one is no longer a message of its own. */
const REQUESTS_SHOWN = 20;
/** How much of the text after /request is kept. */
const MAX_REQUEST_TEXT = 100;

/** An address Watch can follow: base58 of 32 bytes, not a small-order point, not a runtime or token program. */
export const followable = (a) => isAddress(a) && !SMALL_ORDER.has(a) && !PLUMBING.has(a);

const parseJson = (s) => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};

/** The entry of `list` (followList.mjs) that a chat names, whatever its case: { slug, name, programs, pools, addresses } of a
 *  protocol, { slug, name, date, multisigs, addresses } of the key tracker, or null. */
function protocolOf(list, name = '') {
  const slug = name.toLowerCase();
  if (slug === list.tracker?.slug) return { ...list.tracker, addresses: list.tracker.multisigs };
  if (!Object.hasOwn(list.protocols, slug)) return null;
  const entry = list.protocols[slug];
  return { slug, ...entry, addresses: [...entry.programs, ...entry.pools] };
}

/** The protocols `slugs` as messages.FOLLOW_TEXT names them; one that left the list goes by its slug. */
const named = (list, slugs) => slugs.map((slug) => protocolOf(list, slug) ?? { slug, name: slug });

/** The beta invite link, once the bot's username is known. */
export async function inviteLink(botToken, botUsername) {
  return botUsername ? `https://t.me/${botUsername}?start=beta_${await betaCode(botToken)}` : null;
}

/**
 * Handles a raw webhook update; returns the reply to put in the response body, or null. Membership changes
 * (removed, blocked) delete the chat's data; a group that became a supergroup keeps its data under the new id.
 * deps: see handleCommand.
 */
export async function handleUpdate(update, deps) {
  const parsed = parseUpdate(update, deps.botUsername);
  if (!parsed) return null;
  if (parsed.kind === 'membership') {
    if (parsed.status === 'left' || parsed.status === 'kicked') await store.deleteChat(deps.db, parsed.chatId);
    return null;
  }
  if (parsed.kind === 'migrate') {
    await store.moveChat(deps.db, parsed.chatId, parsed.toChatId);
    return null;
  }
  return handleCommand(parsed, deps);
}

/**
 * One parsed command (telegram.parseUpdate) → a sendMessage for the response body, or null.
 * deps:
 * - db, config (config.mjs), now (ms), botUsername (optional: meta.bot_username, which the context read also
 *   brings, so the webhook needs no D1 read before this);
 * - api(method, params): telegram.createApi(config) for getChatMember in groups;
 * - identify(address): resolve.identifyAddress(address, chain, db) → { subject, baselineFacts } or { refusal },
 *   where subject is the subjects row to add { address, kind, poll_address, slice, fp, slot, authority,
 *   controllers?, follows? } and baselineFacts what messages.baselineReply shows; it may throw when the chain
 *   cannot be read;
 * - readProtocol(entry, list): resolve.readProtocol(entry, list, chain), for /follow; it may throw in the same way;
 * - list: the protocols /follow knows (default: followList.mjs);
 * - decodeFingerprint(kind, fp): detectors.decodeFingerprint, for /list (without it /list shows "not read");
 * - links: { scanBase, bountyPage } (defaults: messages.LINKS); log(code, data).
 */
export async function handleCommand(sent, deps) {
  const { db, config, now, list = FOLLOW_LIST } = deps;
  const isAdmin = config.adminChatId !== null && config.adminChatId !== undefined && sent.chatId === config.adminChatId;
  const answer = isAdmin ? ANSWER.exec(sent.command) : null;
  const cmd = answer ? { ...sent, command: answer[1], args: [answer[2]] } : sent;
  const isGroup = GROUP_TYPES.has(cmd.chatType);
  const known = USER_COMMANDS.has(cmd.command) || (isAdmin && ADMIN_COMMANDS.has(cmd.command));
  // In a group, a plain /cmd may be meant for another bot; answer it only when it is Watch's or addressed to Watch.
  if (!known && isGroup && !cmd.addressed) return null;
  const reply = (text) => replyInBody(cmd.chatId, text, isGroup ? cmd.messageId : undefined, isGroup ? cmd.topicId : undefined);

  const ctx = await store.withSchema(db, () => store.commandContext(db, { chatId: cmd.chatId, type: cmd.chatType, now, addresses: addressesOf(cmd, list) }));
  // After a deploy, a command can arrive before the tick has upgraded the schema. withSchema upgrades it when the read
  // above needs the new one; this covers a version that changes only what a command writes.
  if (Number(ctx.meta.schema_version ?? 0) < store.SCHEMA_VERSION) await store.migrate(db);
  // /cmd@bot when parseUpdate did not know Watch's username: compare it with the one getMe stored.
  const own = String(deps.botUsername ?? ctx.meta.bot_username ?? '').toLowerCase();
  if (cmd.target && cmd.target !== own) return null;
  const perMinute = config.limits.commandsPerChatPerMin;
  if (ctx.count > perMinute) return ctx.count === perMinute + 1 ? reply(REPLIES.tooMany()) : null;
  if (!known) return reply(REPLIES.unknown());

  const env = { cmd, deps, ctx, list, isAdmin, isGroup, reply };
  switch (cmd.command) {
    case 'start':
      return start(env);
    case 'help':
      return reply(helpReply(config.limits));
    case 'watch':
      return watch(env, cmd.args[0]);
    case 'unwatch':
      return unwatch(env, cmd.args[0]);
    case 'follow':
      return follow(env, cmd.args[0]);
    case 'unfollow':
      return unfollow(env, cmd.args[0]);
    case 'stop':
      return unwatch(env, 'all');
    case 'list':
      return showList(env);
    case 'weekly':
      return weekly(env, cmd.args[0]);
    case 'request':
      return request(env, cmd.rest);
    case 'canary':
      return reply(canaryStatusReply(parseJson(ctx.meta.canary ?? 'null'), {}, deps.links));
    case 'id':
      return reply(REPLIES.id(cmd.chatId));
    default:
      return admin(env);
  }
}

/** The addresses a command would add, for the context read. */
function addressesOf(cmd, list) {
  const arg = cmd.args[0] ?? '';
  const asked = (command, payload) => (cmd.command === 'start' ? payload.exec(arg)?.[1] : cmd.command === command ? arg : undefined);
  const address = asked('watch', WATCH_PAYLOAD);
  return address ? [address] : (protocolOf(list, asked('follow', FOLLOW_PAYLOAD))?.addresses ?? []);
}

async function start(env) {
  const { cmd, deps, ctx, reply } = env;
  const payload = cmd.args[0];
  const open = ctx.meta.open === '1';
  if (!payload || payload.length > MAX_PAYLOAD) return reply(REPLIES.welcome(hasAccess(env)));
  if (payload === 'canary') return watch(env, 'canary');
  if (payload === 'request') return request(env, '');
  if (payload === 'list') return showList({ ...env, cmd: { ...cmd, args: [] } });
  const w = WATCH_PAYLOAD.exec(payload);
  if (w) return watch(env, w[1]);
  const p = FOLLOW_PAYLOAD.exec(payload);
  if (p) return follow(env, p[1]);
  const b = BETA_PAYLOAD.exec(payload);
  if (b) {
    if (open) return reply(REPLIES.inviteNotNeeded());
    if (!(await secretMatches(b[1], await betaCode(deps.config.botToken)))) return reply(REPLIES.inviteInvalid());
    await store.redeemBeta(deps.db, cmd.chatId, cmd.chatType, deps.now);
    return reply(REPLIES.inviteAccepted());
  }
  return reply(REPLIES.welcome(hasAccess(env)));
}

/** Whether the chat may use /watch and /follow now. */
const hasAccess = ({ ctx, isAdmin }) => ctx.meta.open === '1' || isAdmin || ctx.chat?.beta === 1;

/**
 * /request [text]: asks the admin for access to the closed beta. The request waits until the admin answers it, and the text,
 * which a chat can send once, with it or after it, is kept as long. The admin chat hears of both, unless REQUESTS_SHOWN
 * requests wait already: the rest are in /requests.
 */
async function request(env, rest) {
  const { cmd, deps, ctx, reply } = env;
  const { db, config, now } = deps;
  if (hasAccess(env)) return reply(REQUEST_TEXT.hasAccess());
  if (!(await canChange(env))) return reply(REPLIES.groupAdmin());
  const text = [...(rest ?? '').replace(/\s+/g, ' ').trim()].slice(0, MAX_REQUEST_TEXT).join('') || null;
  const { asked_no: waiting = null, asked_for: saved = null, asked_at: since } = ctx.chat ?? {};
  if (waiting !== null && (saved !== null || text === null)) return reply(REQUEST_TEXT.waiting({ since, text: saved }));
  const { no, added } = await store.askAccess(db, cmd.chatId, { text, maxPending: config.limits.maxRequests, now });
  if (no === null) return reply(REQUEST_TEXT.full());
  if (config.adminChatId !== null) {
    const { total } = await store.waitingRequests(db, 0);
    if (total <= REQUESTS_SHOWN) await store.enqueue(db, [{ chatId: config.adminChatId, text: adminNotice({ code: 'access_request', no, type: cmd.chatType, text }, deps.links) }], now);
  }
  return reply(added ? REQUEST_TEXT.sent(text) : REQUEST_TEXT.noted(text));
}

/** /weekly [on|off]: the summary each chat with an address gets on Mondays (weekly.mjs). */
async function weekly(env, arg) {
  const { cmd, deps, ctx, reply } = env;
  const wanted = { on: true, off: false }[(arg ?? '').toLowerCase()];
  if (wanted === undefined) return reply(REPLIES.weekly(ctx.chat?.weekly !== 0));
  if (!(await canChange(env))) return reply(REPLIES.groupAdmin());
  await store.setWeekly(deps.db, cmd.chatId, wanted);
  return reply(REPLIES.weekly(wanted));
}

/** In a group, changes need a chat admin: an anonymous admin (sender_chat is the group) or getChatMember. */
async function canChange(env) {
  const { cmd, deps, isGroup } = env;
  if (!isGroup) return true;
  if (cmd.senderChat !== null && cmd.senderChat === cmd.chatId) return true;
  if (!cmd.fromId) return false;
  const r = await deps.api('getChatMember', { chat_id: cmd.chatId, user_id: cmd.fromId });
  return Boolean(r?.ok && CHAT_ADMIN.has(r.result?.status));
}

/** The reply when this chat may not add anything now, or null: Watch is paused, its beta is closed to this chat, or the
 *  sender is not an admin of the group. `protocol`: the slug the chat wanted to follow. */
async function gate(env, protocol = null) {
  const { ctx } = env;
  if (ctx.meta.paused === '1') return REPLIES.paused();
  if (!hasAccess(env)) return ctx.chat?.asked_no ? REQUEST_TEXT.waiting({ since: ctx.chat.asked_at, text: ctx.chat.asked_for }) : REPLIES.closedBeta(protocol);
  return (await canChange(env)) ? null : REPLIES.groupAdmin();
}

/** The reply when a daily limit is reached, or null. They limit what reads the chain, so a /follow counts as one /watch. */
function dayGate({ ctx, deps: { config, now } }) {
  const today = store.dayOf(now);
  const chatAdds = ctx.chat && ctx.chat.add_day === today ? ctx.chat.add_count : 0;
  if (chatAdds >= config.limits.addsPerChatPerDay) return REPLIES.limitDaily(chatAdds);
  const onboarded = ctx.meta.onboard_day === String(today) ? Number(ctx.meta.onboard_count ?? 0) : 0;
  return onboarded >= config.limits.onboardingPerDay ? REPLIES.capacityToday() : null;
}

/** Whether `added` addresses more would take Watch past the number it polls. */
const pastSubjects = ({ ctx, deps }, added) => added > 0 && Number(ctx.meta.count_head ?? 0) + Number(ctx.meta.count_full ?? 0) + added > deps.config.limits.maxSubjects;

async function watch(env, arg) {
  const { cmd, deps, ctx, list, reply } = env;
  const { db, config, now } = deps;
  const limits = config.limits;
  if (!arg) return reply(REPLIES.usageWatch());
  const refused = await gate(env);
  if (refused) return reply(refused);

  const sources = ctx.rows.filter((r) => r.subject === arg).map((r) => r.source);
  const watching = sources.includes('');
  if (arg === 'canary') {
    if (watching) return reply(REPLIES.canaryAlready());
    const { gone } = await store.addWatch(db, cmd.chatId, 'canary', { now, countAttempt: false });
    return gone ? null : reply(canaryStatusReply(parseJson(ctx.meta.canary ?? 'null'), { watching: true }, deps.links));
  }
  if (!followable(arg)) return reply(REPLIES.nothing());
  if (watching) return reply(REPLIES.alreadyWatching(arg));
  if (sources.length) {
    // The chat follows it as part of a protocol: a watch of its own takes no place and needs no read. It is not added when
    // an /unfollow took the address away since the context was read; /watch then goes on as for a new address.
    const { added } = await store.addWatch(db, cmd.chatId, arg, { now, countAttempt: false });
    if (added) return reply(FOLLOW_TEXT.watchedToo(arg, named(list, sources)));
  }
  if (ctx.watchCount >= limits.maxWatchesPerChat) return reply(REPLIES.limitWatches(ctx.watchCount, limits.maxWatchesPerChat));
  const today = dayGate(env);
  if (today) return reply(today);
  const wallets = Number(ctx.meta.count_wallets ?? 0);
  const isNew = !ctx.known.has(arg);
  if (pastSubjects(env, isNew ? 1 : 0)) return reply(REPLIES.capacityTotal());
  if (ctx.known.get(arg) === 'wallet' && ctx.walletCount >= limits.maxWalletsPerChat) return reply(REPLIES.limitWallets(ctx.walletCount));

  let found;
  try {
    found = await deps.identify(arg);
  } catch (e) {
    deps.log?.('watch_read_failed', { error: e?.name ?? 'Error' });
    await store.countAttempt(db, cmd.chatId, now);
    return reply(REPLIES.readFailed());
  }
  if (!found || found.refusal !== undefined || !found.subject) {
    await store.countAttempt(db, cmd.chatId, now);
    return reply(refusalReply(found?.refusal ?? null, arg, deps.links));
  }
  const { subject, baselineFacts } = found;
  if (subject.kind === 'wallet') {
    if (ctx.walletCount >= limits.maxWalletsPerChat) {
      await store.countAttempt(db, cmd.chatId, now);
      return reply(REPLIES.limitWallets(ctx.walletCount));
    }
    if (isNew && wallets >= limits.maxWallets) {
      await store.countAttempt(db, cmd.chatId, now);
      return reply(REPLIES.capacityTotal());
    }
  }
  const { gone } = await store.addWatch(db, cmd.chatId, arg, {
    now,
    row: { kind: subject.kind, poll_address: subject.poll_address ?? arg, slice: subject.slice, fp: subject.fp ?? null, slot: subject.slot ?? null, authority: subject.authority ?? null },
    controllers: subject.controllers ?? [],
    follows: subject.follows ?? [],
  });
  return gone ? null : reply(baselineReply({ address: arg, kind: subject.kind }, baselineFacts, deps.links));
}

/**
 * /follow <protocol>: follows what a key can change of the protocol's list, as it is now, or answers why not and adds
 * nothing. /follow key-tracker follows the multisigs of the key tracker in the same way. Sent again, it changes nothing or moves the follow to a new list. /follow alone shows the list.
 */
async function follow(env, arg) {
  const { cmd, deps, ctx, list, reply } = env;
  const { db, config, now } = deps;
  const limit = config.limits.maxWatchesPerChat;
  if (!arg) {
    const followed = new Set(ctx.rows.map((r) => r.source));
    const shown = (p) => ({ slug: p.slug, name: p.name, addresses: p.addresses.length, followed: followed.has(p.slug) });
    const protocols = named(list, Object.keys(list.protocols)).map(shown);
    const tracker = list.tracker && shown(protocolOf(list, list.tracker.slug));
    return reply(FOLLOW_TEXT.guide({ date: list.date, protocols, tracker }, { total: ctx.watchCount, limit }));
  }
  const protocol = protocolOf(list, arg);
  if (!protocol) return reply(FOLLOW_TEXT.unknown());
  const refused = await gate(env, protocol.slug);
  if (refused) return reply(refused);

  // The room is counted with every listed address; the store counts again with those the read leaves.
  const others = store.distinctAddresses(ctx.rows.filter((r) => r.source !== protocol.slug));
  if (new Set([...others, ...protocol.addresses]).size > Math.max(limit, ctx.watchCount)) {
    const has = store.distinctAddresses(ctx.rows);
    return reply(FOLLOW_TEXT.noRoom(protocol, { missing: protocol.addresses.filter((a) => !has.has(a)).length, total: ctx.watchCount, limit }));
  }
  const today = dayGate(env);
  if (today) return reply(today);
  if (pastSubjects(env, protocol.addresses.filter((a) => !ctx.known.has(a)).length)) return reply(REPLIES.capacityTotal());

  let read;
  try {
    read = await deps.readProtocol(protocol, list);
  } catch (e) {
    deps.log?.('follow_read_failed', { error: e?.name ?? 'Error' });
    await store.countAttempt(db, cmd.chatId, now);
    return reply(FOLLOW_TEXT.readFailed(protocol));
  }
  if (!read.subjects.length) {
    await store.countAttempt(db, cmd.chatId, now);
    return reply(FOLLOW_TEXT.nothing(protocol));
  }
  const stored = await store.followProtocol(db, { chatId: cmd.chatId, slug: protocol.slug, read, limit, now });
  if (stored.gone) return null;
  // Another command of the chat took the room since the context was read.
  if (!stored.added) return reply(FOLLOW_TEXT.noRoom(protocol, { ...stored, limit }));
  const text = protocol.multisigs ? FOLLOW_TEXT.followingTracker : FOLLOW_TEXT.following;
  return reply(text(protocol, { read, stored, shared: read.subjects.filter((a) => others.has(a)).length, limit }));
}

/** /unfollow <protocol>: works while Watch is paused and in the closed beta, as /unwatch does. */
async function unfollow(env, arg) {
  const { cmd, deps, list, reply } = env;
  if (!arg) return reply(FOLLOW_TEXT.usageUnfollow());
  if (!(await canChange(env))) return reply(REPLIES.groupAdmin());
  const slug = arg.toLowerCase();
  if (!SLUG.test(slug)) return reply(FOLLOW_TEXT.unknown());
  const result = await store.unfollowProtocol(deps.db, cmd.chatId, slug);
  if (result.removed + result.stayed > 0) return reply(FOLLOW_TEXT.stopped(named(list, [slug])[0], result, deps.config.limits.maxWatchesPerChat));
  const protocol = protocolOf(list, slug);
  return reply(protocol ? FOLLOW_TEXT.notFollowing(protocol) : FOLLOW_TEXT.unknown());
}

/** /list [protocol] [part]: the part of a list that does not fit one message; an argument that is neither is ignored. */
async function showList({ cmd, deps, ctx, list, reply }) {
  const slugs = [...new Set(ctx.rows.map((r) => r.source))].filter(Boolean);
  const asked = (cmd.args[0] ?? '').toLowerCase();
  const protocol = slugs.includes(asked) ? named(list, [asked])[0] : null;
  const other = protocol ? null : protocolOf(list, asked);
  if (other) return reply(FOLLOW_TEXT.notFollowing(other));
  const number = cmd.args[protocol ? 1 : 0] ?? '';
  const part = /^\d{1,4}$/.test(number) ? Number(number) : 1;
  const stored = await store.listWatches(deps.db, cmd.chatId, protocol?.slug);
  const whole = { total: ctx.watchCount, limit: deps.config.limits.maxWatchesPerChat, protocols: followedProtocols(ctx.rows, slugs, list) };
  return reply(listReply({ ...stored, ...(protocol ? { protocol } : whole) }, (row) => deps.decodeFingerprint?.(row.kind, row.fp) ?? null, deps.links, part));
}

/** The followed protocols as messages.listReply shows them, by name. */
function followedProtocols(rows, slugs, list) {
  return named(list, slugs)
    .map(({ slug, name, addresses = null }) => {
      const has = new Set(rows.filter((r) => r.source === slug).map((r) => r.subject));
      const both = addresses?.filter((a) => has.has(a)).length;
      return { slug, name, addresses: has.size, differ: addresses && has.size + addresses.length - 2 * both };
    })
    .sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1));
}

async function unwatch(env, arg) {
  const { cmd, deps, list, reply } = env;
  if (!arg) return reply(REPLIES.usageUnwatch());
  if (!(await canChange(env))) return reply(REPLIES.groupAdmin());
  if (arg === 'all') {
    await store.deleteChat(deps.db, cmd.chatId);
    return reply(REPLIES.stopped());
  }
  if (arg !== 'canary' && !isAddress(arg)) return reply(REPLIES.usageUnwatch());
  const { removed, sources } = await store.removeWatch(deps.db, cmd.chatId, arg);
  if (sources.length) return reply(FOLLOW_TEXT.stillFollowed(arg, named(list, sources), removed));
  return reply(removed ? REPLIES.removed(arg) : REPLIES.notWatching(arg));
}

async function admin(env) {
  const { cmd, deps, reply } = env;
  const { db, config } = deps;
  // An admin chat that is a group: only its chat admins run admin commands.
  if (!(await canChange(env))) return reply(REPLIES.unknown());
  switch (cmd.command) {
    case 'stats': {
      const snapshot = await store.statsSnapshot(db, deps.now);
      const link = await inviteLink(config.botToken, deps.botUsername ?? snapshot.meta.bot_username ?? null);
      return reply(statsReply(snapshot, { inviteLink: link, limits: config.limits }));
    }
    case 'requests':
      return reply(REQUEST_TEXT.list(await store.waitingRequests(db, REQUESTS_SHOWN)));
    case 'approve':
    case 'decline': {
      const no = /^\d{1,9}$/.test(cmd.args[0] ?? '') ? Number(cmd.args[0]) : null;
      const asked = no === null ? null : await store.requestByNumber(db, no);
      if (!asked) return reply(REQUEST_TEXT.unknown(no));
      const approve = cmd.command === 'approve';
      const protocol = protocolOf(env.list, asked.asked_for ?? '');
      await store.answerRequest(db, { no, chatId: asked.chat_id, approve, text: approve ? REQUEST_TEXT.approved(protocol) : REQUEST_TEXT.declined(), now: deps.now });
      return reply(REQUEST_TEXT.answered(no, approve));
    }
    case 'open':
      await store.setMeta(db, { open: '1' });
      return reply(REPLIES.opened());
    case 'close':
      await store.setMeta(db, { open: '0' });
      return reply(REPLIES.closed());
    case 'pause':
      await store.setMeta(db, { paused: '1' });
      return reply(REPLIES.pausedNow());
    case 'resume':
      await store.setMeta(db, { paused: '0' });
      return reply(REPLIES.resumed());
    default:
      return reply(REPLIES.unknown());
  }
}
