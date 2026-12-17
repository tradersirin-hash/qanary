import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { DEFAULT_LIMITS, loadConfig, missingSettings, topicOf } from '../src/config.mjs';
import { blockNetwork } from './helpers/fake-fetch.mjs';

blockNetwork();

const TOKEN = '1234567890:TEST_token_for_watch_unit_tests_0000';
const DB = { prepare() {} };
const base = { TELEGRAM_BOT_TOKEN: TOKEN, WEBHOOK_URL: 'https://watch.example.test/telegram', DB };

/** wrangler.toml with LF line ends (a Windows checkout may have CRLF). */
const readWrangler = () => readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

/** The [vars] of wrangler.toml, read with a regex (every value there is a quoted string). */
function wranglerVars() {
  const toml = readWrangler();
  const vars = toml.slice(toml.indexOf('[vars]'));
  return Object.fromEntries([...vars.matchAll(/^([A-Z0-9_]+) = "([^"]*)"$/gm)].map((m) => [m[1], m[2]]));
}

describe('loadConfig', () => {
  it('returns null and names what is missing, never a value', () => {
    assert.equal(loadConfig({}), null);
    assert.deepEqual(missingSettings({}), ['TELEGRAM_BOT_TOKEN', 'WEBHOOK_URL', 'DB']);
    assert.deepEqual(missingSettings({ ...base, TELEGRAM_BOT_TOKEN: 'not-a-token' }), ['TELEGRAM_BOT_TOKEN']);
    assert.deepEqual(missingSettings({ ...base, WEBHOOK_URL: 'http://plain.example/telegram' }), ['WEBHOOK_URL']);
    assert.equal(loadConfig({ ...base, DB: undefined }), null);
  });

  it('reads the public RPCs when there is no Helius key, and has no second canary provider then', () => {
    const c = loadConfig({ ...base, ...wranglerVars() });
    assert.equal(c.heliusKey, null);
    // The first one answers 100 accounts in one call, the most Watch asks for; publicnode refuses more than 10.
    assert.deepEqual(c.mainnet, ['https://solana-mainnet.gateway.tatum.io', 'https://solana-rpc.publicnode.com']);
    assert.deepEqual(loadConfig(base).mainnet, c.mainnet, 'the defaults, without the vars');
    assert.deepEqual(c.devnet, { primary: 'https://rpc.magicblock.app/devnet', confirm: null });
  });

  it('builds both Helius URLs from HELIUS_API_KEY, Helius first on mainnet', () => {
    const c = loadConfig({ ...base, ...wranglerVars(), HELIUS_API_KEY: 'test-key/with?chars' });
    assert.deepEqual(c.mainnet, ['https://mainnet.helius-rpc.com/?api-key=test-key%2Fwith%3Fchars', 'https://solana-mainnet.gateway.tatum.io']);
    assert.equal(c.devnet.primary, 'https://devnet.helius-rpc.com/?api-key=test-key%2Fwith%3Fchars');
    assert.equal(c.devnet.confirm, 'https://rpc.magicblock.app/devnet');
    // Both public RPCs stay available for the hours the credit cap or a backoff keeps Watch off Helius.
    assert.deepEqual(c.mainnetPublic, ['https://solana-mainnet.gateway.tatum.io', 'https://solana-rpc.publicnode.com']);
  });

  it('takes the wrangler.toml vars as the defaults say, and treats a channel placeholder as no channel', () => {
    const c = loadConfig({ ...base, ...wranglerVars() });
    assert.deepEqual(c.limits, DEFAULT_LIMITS);
    assert.equal(c.channel, '@qanaryxyz');
    assert.equal(topicOf(c, '@qanaryxyz'), 144);
    assert.equal(topicOf(c, -1003824150971), 143);
    assert.equal(loadConfig({ ...base, CANARY_CHANNEL: '@<handle>' }).channel, null);
    assert.deepEqual(c.canaryClusters, ['devnet']);
    assert.equal(c.scanBase, 'https://qanary.xyz/#a=');
    assert.equal(c.bountyPage, 'https://qanary.xyz/bounty');
    assert.equal(c.adminChatId, null);
  });

  it('gives the daily line its topic and a group its topic for alerts, and nothing for other chats or bad values', () => {
    const c = loadConfig({ ...base, CANARY_CHANNEL: '@some_group', CANARY_TOPIC: '7', ALERT_TOPICS: ' -1001234567890:12 ,-1009:3,-1002222222222:1,-1003333333333,5:9' });
    assert.equal(topicOf(c, '@some_group'), 7);
    assert.equal(topicOf(c, -1001234567890), 12);
    assert.deepEqual(Object.keys(c.alertTopics), ['-1001234567890'], 'too short an id, the General topic, no topic and a private chat are left out');
    for (const chat of [-1002222222222, 5, 4242]) assert.equal(topicOf(c, chat), null);
    const none = loadConfig({ ...base, ...wranglerVars(), CANARY_TOPIC: '', ALERT_TOPICS: '' });
    assert.equal(topicOf(none, none.channel), null);
    for (const bad of ['1', '0', '-4', 'x', '99999999999']) assert.equal(loadConfig({ ...base, CANARY_CHANNEL: '@some_group', CANARY_TOPIC: bad }).canaryTopic, null, bad);
    assert.equal(topicOf(loadConfig(base), null), null, 'no channel');
  });

  it('parses ADMIN_CHAT_ID, the secret override and the limits, falling back on bad values', () => {
    const c = loadConfig({ ...base, ADMIN_CHAT_ID: '-1001234', TELEGRAM_WEBHOOK_SECRET: 'bad secret!', MAX_POLL_CALLS: '13', OUTBOX_PER_TICK: 'many', MAX_SUBJECTS: '-5' });
    assert.equal(c.adminChatId, -1001234);
    assert.equal(c.webhookSecretOverride, null);
    assert.equal(c.limits.maxPollCalls, 13);
    assert.equal(c.limits.outboxPerTick, 12);
    assert.equal(c.limits.maxSubjects, 2000);
    assert.equal(loadConfig({ ...base, TELEGRAM_WEBHOOK_SECRET: 'ok_secret-1' }).webhookSecretOverride, 'ok_secret-1');
    assert.equal(loadConfig({ ...base, ADMIN_CHAT_ID: '12ab' }).adminChatId, null);
  });

  it('wrangler.toml holds a D1 database id in the form the deploy job looks for, a 1-minute cron and no nodejs_compat', () => {
    const toml = readWrangler();
    const id = /^database_id = "[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}"/m;
    assert.match(toml, id);
    assert.ok(readFileSync(new URL('../../.github/workflows/watch-deploy.yml', import.meta.url), 'utf8').includes(id.source), 'the deploy job looks for the same form');
    assert.match(toml, /^database_name = "qanary-watch"$/m);
    assert.match(toml, /^crons = \["\* \* \* \* \*"\]$/m);
    assert.match(toml, /^compatibility_date = "2026-10-20"$/m);
    assert.doesNotMatch(toml, /^compatibility_flags/m);
  });
});
