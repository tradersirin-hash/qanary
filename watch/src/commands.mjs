// Commands, answered in the webhook's response body. Every command is idempotent (Telegram may deliver an update
// twice) and counted against the chat's per-minute limit; /watch also counts against the chat's and Watch's daily
// limits. While meta.open is not '1', /watch works for the admin chat and for chats that redeemed the invite.

import { PLUMBING } from '../../app/src/lib/authority/constants.mjs';
import { isAddress, SMALL_ORDER } from '../../app/src/lib/authority/keys.mjs';
import * as store from './store.mjs';
import { baselineReply, canaryStatusReply, helpReply, listReply, refusalReply, REPLIES, statsReply } from './messages.mjs';
import { betaCode, parseUpdate, replyInBody, secretMatches } from './telegram.mjs';

const GROUP_TYPES = new Set(['group', 'supergroup']);
const CHAT_ADMIN = new Set(['creator', 'administrator']);
const USER_COMMANDS = new Set(['start', 'help', 'watch', 'unwatch', 'list', 'canary', 'stop', 'id']);
const ADMIN_COMMANDS = new Set(['stats', 'open', 'close', 'pause', 'resume']);
/** Deep-link payloads are at most 64 characters; Watch's are at most 46 ("w_" and a 44-character address). */
const MAX_PAYLOAD = 46;
const BETA_PAYLOAD = /^beta_([0-9a-f]{16})$/;
const WATCH_PAYLOAD = /^w_([1-9A-HJ-NP-Za-km-z]{32,44})$/;

/** An address Watch can follow: base58 of 32 bytes, not a small-order point, not a runtime or token program. */
export const followable = (a) => isAddress(a) && !SMALL_ORDER.has(a) && !PLUMBING.has(a);

const parseJson = (s) => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};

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
 * - decodeFingerprint(kind, fp): detectors.decodeFingerprint, for /list (without it /list shows "not read");
 * - links: { scanBase, bountyPage } (defaults: messages.LINKS); log(code, data).
 */
export async function handleCommand(cmd, deps) {
  const { db, config, now } = deps;
  const isAdmin = config.adminChatId !== null && config.adminChatId !== undefined && cmd.chatId === config.adminChatId;
  const isGroup = GROUP_TYPES.has(cmd.chatType);
  const known = USER_COMMANDS.has(cmd.command) || (isAdmin && ADMIN_COMMANDS.has(cmd.command));
  // In a group, a plain /cmd may be meant for another bot; answer it only when it is Watch's or addressed to Watch.
  if (!known && isGroup && !cmd.addressed) return null;
  const reply = (text) => replyInBody(cmd.chatId, text, isGroup ? cmd.messageId : undefined);

  const ctx = await store.withSchema(db, () => store.commandContext(db, { chatId: cmd.chatId, type: cmd.chatType, now, addresses: addressesOf(cmd) }));
  // After a deploy, a command can arrive before the tick has upgraded the schema. withSchema upgrades it when the read
  // above needs the new one; this covers a version that changes only what a command writes.
  if (Number(ctx.meta.schema_version ?? 0) < store.SCHEMA_VERSION) await store.migrate(db);
  // /cmd@bot when parseUpdate did not know Watch's username: compare it with the one getMe stored.
  const own = String(deps.botUsername ?? ctx.meta.bot_username ?? '').toLowerCase();
  if (cmd.target && cmd.target !== own) return null;
  const perMinute = config.limits.commandsPerChatPerMin;
  if (ctx.count > perMinute) return ctx.count === perMinute + 1 ? reply(REPLIES.tooMany()) : null;
  if (!known) return reply(REPLIES.unknown());

  const env = { cmd, deps, ctx, isAdmin, isGroup, reply };
  switch (cmd.command) {
    case 'start':
      return start(env);
    case 'help':
      return reply(helpReply(config.limits));
    case 'watch':
      return watch(env, cmd.args[0]);
    case 'unwatch':
      return unwatch(env, cmd.args[0]);
    case 'stop':
      return unwatch(env, 'all');
    case 'list': {
      // /list <n>: part n of a list that does not fit one message; any other argument is ignored.
      const part = /^\d{1,4}$/.test(cmd.args[0] ?? '') ? Number(cmd.args[0]) : 1;
      return reply(listReply(await store.listWatches(db, cmd.chatId), (row) => deps.decodeFingerprint?.(row.kind, row.fp) ?? null, deps.links, part));
    }
    case 'canary':
      return reply(canaryStatusReply(parseJson(ctx.meta.canary ?? 'null'), {}, deps.links));
    case 'id':
      return reply(REPLIES.id(cmd.chatId));
    default:
      return admin(env);
  }
}

/** The addresses a command is about, for the context read. */
function addressesOf(cmd) {
  const arg = cmd.args[0];
  if (!arg) return [];
  if (cmd.command === 'start') return WATCH_PAYLOAD.exec(arg)?.slice(1) ?? [];
  return cmd.command === 'watch' ? [arg] : [];
}

async function start(env) {
  const { cmd, deps, ctx, reply } = env;
  const payload = cmd.args[0];
  const open = ctx.meta.open === '1';
  if (!payload || payload.length > MAX_PAYLOAD) return reply(REPLIES.welcome(open || env.isAdmin || ctx.chat?.beta === 1));
  if (payload === 'canary') return watch(env, 'canary');
  const w = WATCH_PAYLOAD.exec(payload);
  if (w) return watch(env, w[1]);
  const b = BETA_PAYLOAD.exec(payload);
  if (b) {
    if (open) return reply(REPLIES.inviteNotNeeded());
    if (!(await secretMatches(b[1], await betaCode(deps.config.botToken)))) return reply(REPLIES.inviteInvalid());
    await store.redeemBeta(deps.db, cmd.chatId, cmd.chatType, deps.now);
    return reply(REPLIES.inviteAccepted());
  }
  return reply(REPLIES.welcome(open || env.isAdmin || ctx.chat?.beta === 1));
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

async function watch(env, arg) {
  const { cmd, deps, ctx, isAdmin, reply } = env;
  const { db, config, now } = deps;
  const limits = config.limits;
  if (!arg) return reply(REPLIES.usageWatch());
  if (ctx.meta.paused === '1') return reply(REPLIES.paused());
  if (ctx.meta.open !== '1' && !isAdmin && ctx.chat?.beta !== 1) return reply(REPLIES.closedBeta());
  if (!(await canChange(env))) return reply(REPLIES.groupAdmin());

  const watching = ctx.rows.some((r) => r.subject === arg && r.source === '');
  if (arg === 'canary') {
    if (watching) return reply(REPLIES.canaryAlready());
    await store.addWatch(db, cmd.chatId, 'canary', { now, type: cmd.chatType, countAttempt: false });
    return reply(canaryStatusReply(parseJson(ctx.meta.canary ?? 'null'), { watching: true }, deps.links));
  }
  if (!followable(arg)) return reply(REPLIES.nothing());
  if (watching) return reply(REPLIES.alreadyWatching(arg));
  if (ctx.watchCount >= limits.maxWatchesPerChat) return reply(REPLIES.limitWatches(ctx.watchCount));
  const today = store.dayOf(now);
  const chatAdds = ctx.chat && ctx.chat.add_day === today ? ctx.chat.add_count : 0;
  if (chatAdds >= limits.addsPerChatPerDay) return reply(REPLIES.limitDaily(chatAdds));
  const onboarded = ctx.meta.onboard_day === String(today) ? Number(ctx.meta.onboard_count ?? 0) : 0;
  if (onboarded >= limits.onboardingPerDay) return reply(REPLIES.capacityToday());
  const subjects = Number(ctx.meta.count_head ?? 0) + Number(ctx.meta.count_full ?? 0);
  const wallets = Number(ctx.meta.count_wallets ?? 0);
  const isNew = !ctx.known.has(arg);
  if (isNew && subjects >= limits.maxSubjects) return reply(REPLIES.capacityTotal());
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
  await store.addWatch(db, cmd.chatId, arg, {
    now,
    type: cmd.chatType,
    row: { kind: subject.kind, poll_address: subject.poll_address ?? arg, slice: subject.slice, fp: subject.fp ?? null, slot: subject.slot ?? null, authority: subject.authority ?? null },
    controllers: subject.controllers ?? [],
    follows: subject.follows ?? [],
  });
  return reply(baselineReply({ address: arg, kind: subject.kind }, baselineFacts, deps.links));
}

async function unwatch(env, arg) {
  const { cmd, deps, reply } = env;
  if (!arg) return reply(REPLIES.usageUnwatch());
  if (!(await canChange(env))) return reply(REPLIES.groupAdmin());
  if (arg === 'all') {
    await store.deleteChat(deps.db, cmd.chatId);
    return reply(REPLIES.stopped());
  }
  if (arg !== 'canary' && !isAddress(arg)) return reply(REPLIES.usageUnwatch());
  const { removed } = await store.removeWatch(deps.db, cmd.chatId, arg);
  return reply(removed ? REPLIES.removed(arg) : REPLIES.notWatching(arg));
}

async function admin(env) {
  const { cmd, deps, reply } = env;
  const { db, config } = deps;
  // An admin chat that is a group: only its chat admins run admin commands.
  if (!(await canChange(env))) return reply(REPLIES.unknown());
  switch (cmd.command) {
    case 'stats': {
      const snapshot = await store.statsSnapshot(db);
      const link = await inviteLink(config.botToken, deps.botUsername ?? snapshot.meta.bot_username ?? null);
      return reply(statsReply(snapshot, { inviteLink: link, limits: config.limits }));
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
