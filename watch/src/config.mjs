// The Worker's configuration from its env: secrets (dashboard only), the vars of wrangler.toml and the D1 binding.
// loadConfig returns null while a required secret is missing, so the Worker answers 503 and the tick exits.

// The public RPCs have to answer Cloudflare: Solana's own (api.mainnet-beta.solana.com and api.devnet.solana.com) refuse
// requests from Workers (HTTP 403, "Your IP or provider is blocked from this endpoint"; tried on 17 December 2026).
// The first mainnet one takes the calls of 100 and 50 accounts Watch makes (budget.PER_CALL), without a Helius key and when
// Helius fails. publicnode refuses calls of more than 10 accounts (HTTP 403), so it is the second one.
const DEFAULTS = Object.freeze({
  SCAN_BASE: 'https://qanary.xyz/#a=',
  BOUNTY_PAGE: 'https://qanary.xyz/bounty',
  MAINNET_PUBLIC_RPC: 'https://solana-mainnet.gateway.tatum.io',
  MAINNET_PUBLIC_RPC_2: 'https://solana-rpc.publicnode.com',
  DEVNET_PUBLIC_RPC: 'https://rpc.magicblock.app/devnet',
});

/** Numeric limits: env var, default, smallest and largest accepted value. */
const LIMITS = Object.freeze({
  maxPollCalls: ['MAX_POLL_CALLS', 8, 1, 40],
  dailyCreditCap: ['DAILY_CREDIT_CAP', 15000, 0, 1000000],
  maxSubjects: ['MAX_SUBJECTS', 2000, 1, 100000],
  maxWallets: ['MAX_WALLETS', 300, 0, 100000],
  maxWatchesPerChat: ['MAX_WATCHES_PER_CHAT', 100, 1, 1000],
  maxWalletsPerChat: ['MAX_WALLETS_PER_CHAT', 5, 0, 1000],
  addsPerChatPerDay: ['ADDS_PER_CHAT_PER_DAY', 30, 1, 10000],
  commandsPerChatPerMin: ['COMMANDS_PER_CHAT_PER_MIN', 10, 1, 1000],
  onboardingPerDay: ['ONBOARDING_PER_DAY', 300, 0, 100000],
  maxRequests: ['MAX_REQUESTS', 200, 0, 100000],
  outboxPerTick: ['OUTBOX_PER_TICK', 12, 1, 40],
  canaryHistoryEveryMin: ['CANARY_HISTORY_EVERY_MIN', 10, 1, 1440],
  channelDailyUtcHour: ['CHANNEL_DAILY_UTC_HOUR', 12, 0, 23],
  weeklyUtcHour: ['WEEKLY_UTC_HOUR', 13, 0, 23],
  webhookMaxBytes: ['WEBHOOK_MAX_BYTES', 65536, 1024, 1048576],
});

export const DEFAULT_LIMITS = Object.freeze(Object.fromEntries(Object.entries(LIMITS).map(([k, [, d]]) => [k, d])));

const BOT_TOKEN = /^\d{5,}:[A-Za-z0-9_-]{30,}$/;
/** Telegram's secret_token alphabet and length. */
const SECRET_TOKEN = /^[A-Za-z0-9_-]{1,256}$/;
const CHANNEL = /^(?:@[A-Za-z][A-Za-z0-9_]{3,31}|-100\d{5,})$/;

/** A topic's number in a group with topics. 1 is the General topic, which Telegram takes only as no topic at all. */
const TOPIC_MIN = 2;
const TOPIC_MAX = 2 ** 31 - 1;

const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

function httpsUrl(v, fallback) {
  const s = text(v) ?? fallback;
  try {
    return new URL(s).protocol === 'https:' ? s : fallback;
  } catch {
    return fallback;
  }
}

function integer(v, fallback, min, max) {
  const s = text(v);
  if (s === null || !/^-?\d+$/.test(s)) return fallback;
  const n = Number(s);
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : fallback;
}

/** ALERT_TOPICS, "<group id>:<topic>" pairs with commas between them, by group id. A malformed pair is left out. */
function topicsByChat(v) {
  const topics = {};
  for (const pair of (text(v) ?? '').split(',')) {
    const m = /^\s*(-\d{5,16})\s*:\s*(\d{1,10})\s*$/.exec(pair);
    if (m && Number(m[2]) >= TOPIC_MIN && Number(m[2]) <= TOPIC_MAX) topics[m[1]] = Number(m[2]);
  }
  return Object.freeze(topics);
}

/** The topic a message Watch sends itself goes to, or null for none: the daily canary line has CANARY_TOPIC, and
 *  what a group gets otherwise (alerts) has its topic of ALERT_TOPICS. */
export function topicOf(config, chatId) {
  if (config.channel !== null && chatId === config.channel) return config.canaryTopic;
  return config.alertTopics[String(chatId)] ?? null;
}

/** The names of required settings that are missing or malformed (never their values). */
export function missingSettings(env) {
  const missing = [];
  if (!BOT_TOKEN.test(text(env?.TELEGRAM_BOT_TOKEN) ?? '')) missing.push('TELEGRAM_BOT_TOKEN');
  const hook = text(env?.WEBHOOK_URL);
  if (!hook || httpsUrl(hook, null) === null) missing.push('WEBHOOK_URL');
  if (!env?.DB || typeof env.DB.prepare !== 'function') missing.push('DB');
  return missing;
}

/**
 * The configuration, or null while TELEGRAM_BOT_TOKEN, WEBHOOK_URL or the DB binding is missing.
 * - HELIUS_API_KEY is optional: without it, mainnet reads go to the two public RPCs and the canary has no second
 *   provider to confirm a transition with (devnet.confirm is null).
 * - ADMIN_CHAT_ID is optional until the admin sends /id; CANARY_CHANNEL is null while it is the placeholder.
 * - CANARY_TOPIC and ALERT_TOPICS are for groups with topics; without them a message goes to the General topic.
 * - The Helius URLs carry the key, so they are never logged: log endpointOrigin(url) instead.
 */
export function loadConfig(env) {
  if (missingSettings(env).length) return null;
  const heliusKey = text(env.HELIUS_API_KEY);
  const key = heliusKey ? encodeURIComponent(heliusKey) : null;
  const mainnetPublic = httpsUrl(env.MAINNET_PUBLIC_RPC, DEFAULTS.MAINNET_PUBLIC_RPC);
  const mainnetPublic2 = httpsUrl(env.MAINNET_PUBLIC_RPC_2, DEFAULTS.MAINNET_PUBLIC_RPC_2);
  const devnetPublic = httpsUrl(env.DEVNET_PUBLIC_RPC, DEFAULTS.DEVNET_PUBLIC_RPC);
  const admin = text(env.ADMIN_CHAT_ID);
  const adminChatId = admin && /^-?\d{1,16}$/.test(admin) ? Number(admin) : null;
  const channel = text(env.CANARY_CHANNEL);
  const override = text(env.TELEGRAM_WEBHOOK_SECRET);
  const limits = Object.fromEntries(Object.entries(LIMITS).map(([k, [name, d, min, max]]) => [k, integer(env[name], d, min, max)]));
  return Object.freeze({
    db: env.DB,
    botToken: text(env.TELEGRAM_BOT_TOKEN),
    heliusKey,
    webhookUrl: text(env.WEBHOOK_URL),
    webhookSecretOverride: override && SECRET_TOKEN.test(override) ? override : null,
    adminChatId,
    channel: channel && CHANNEL.test(channel) ? channel : null,
    canaryTopic: integer(env.CANARY_TOPIC, null, TOPIC_MIN, TOPIC_MAX),
    alertTopics: topicsByChat(env.ALERT_TOPICS),
    canaryClusters: Object.freeze((text(env.CANARY_CLUSTERS) ?? 'devnet').split(',').map((s) => s.trim()).filter((s) => s === 'devnet' || s === 'mainnet')),
    scanBase: httpsUrl(env.SCAN_BASE, DEFAULTS.SCAN_BASE),
    bountyPage: httpsUrl(env.BOUNTY_PAGE, DEFAULTS.BOUNTY_PAGE),
    mainnet: Object.freeze(key ? [`https://mainnet.helius-rpc.com/?api-key=${key}`, mainnetPublic] : [mainnetPublic, mainnetPublic2]),
    // The two public RPCs, which mainnet reads use while the daily credit cap or a backoff keeps Watch off Helius.
    mainnetPublic: Object.freeze([mainnetPublic, mainnetPublic2]),
    // With a key, the canary is read on Helius devnet every minute, and the public RPC only confirms: a change of status
    // and the daily line.
    devnet: Object.freeze(key ? { primary: `https://devnet.helius-rpc.com/?api-key=${key}`, confirm: devnetPublic } : { primary: devnetPublic, confirm: null }),
    limits: Object.freeze(limits),
  });
}
