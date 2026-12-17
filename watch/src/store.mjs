// Watch's state in D1: the schema and its migrations, the tick lease, the queries of commands and ticks, and
// retention. Every function takes the D1 binding and spends one D1 call (one subrequest) unless it says otherwise:
// reads and writes that belong together go in one batch(), which D1 runs as one transaction.
//
// Stored: chat ids and types, the addresses and protocols chats follow, what a chat wrote with /request until it is answered,
// the changes Watch reported in the last days, timestamps and counters. Not stored: names, usernames or any other message
// text than that and Watch's own queued messages, which the outbox deletes once sent (or after 24 h).

/** Version 2 added the subject kinds 'squads_v3' and 'coral_multisig' and controllers.multisig_kind; version 3 added the
 *  subject kind 'stake_pool'; version 4 added watches.source; version 5 added requests for access, the weekly summary and
 *  the counts by week. */
export const SCHEMA_VERSION = 5;

/** The subject kinds that are multisigs. The addresses they sign as (Squads v4 vaults, Squads v3 authorities, the
 *  Coral signer) are verified controllers, and controllers.multisig_kind names the kind of multisig they belong to. */
export const MULTISIG_KINDS = Object.freeze(['squads_v4', 'squads_v3', 'coral_multisig']);

/** Follows role → the kind of subject the edge starts at, which an alert names when a chat follows a multisig through
 *  it ("You follow this multisig through mint M"). */
const VIA_KIND = Object.freeze({ upgrade: 'program', mint: 'mint', freeze: 'mint', manager: 'stake_pool', staker: 'stake_pool', stake_deposit: 'stake_pool' });

/** The tick lease: a tick takes it with a conditional UPDATE and lets it expire; it is never released, so an idle
 *  tick writes one row. meta.lease − LEASE_MS is the start of the latest tick. A tick ends its work inside the lease
 *  (index.mjs keeps to a deadline), but a slow network can still make two ticks overlap, hence CLAIM_MS. */
export const LEASE_MS = 55000;
/** How long the outbox rows a tick is about to send stay out of every other tick's reach: a tick that overlaps a
 *  slow one does not send them again. The tick acknowledges or releases them long before (a tick that dies lets the
 *  claim run out). */
export const CLAIM_MS = 2 * LEASE_MS;

const DAY_MS = 86400000;
const OUTBOX_MAX_AGE_MS = DAY_MS;
const OUTBOX_MAX_ATTEMPTS = 5;
const CONTROLLER_MAX_AGE_MS = 7 * DAY_MS;
/** A request for access nobody answered is deleted after this long. */
export const REQUEST_MAX_AGE_MS = 30 * DAY_MS;
/** Long enough for the summary of a week that ended up to a week ago. */
const CHANGE_MAX_AGE_MS = 15 * DAY_MS;
const BUCKETS = 64;

const SCHEMA_V1 = [
  'CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID',
  `CREATE TABLE IF NOT EXISTS chats (chat_id INTEGER PRIMARY KEY, type TEXT NOT NULL, beta INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL, rl_minute INTEGER NOT NULL DEFAULT 0, rl_count INTEGER NOT NULL DEFAULT 0,
    add_day INTEGER NOT NULL DEFAULT 0, add_count INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS subjects (
    address TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('program','program_v4','mint','squads_v4','wallet')),
    poll_address TEXT NOT NULL,
    slice TEXT NOT NULL CHECK (slice IN ('head','full')),
    bucket INTEGER NOT NULL,
    fp TEXT,
    slot INTEGER,
    misses INTEGER NOT NULL DEFAULT 0,
    authority TEXT,
    act_cursor TEXT, act_checked_at INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL) WITHOUT ROWID`,
  'CREATE INDEX IF NOT EXISTS subjects_bucket ON subjects(bucket)',
  'CREATE INDEX IF NOT EXISTS subjects_authority ON subjects(authority)',
  'CREATE INDEX IF NOT EXISTS subjects_wallet_due ON subjects(kind, act_checked_at)',
  `CREATE TABLE IF NOT EXISTS watches (chat_id INTEGER NOT NULL, subject TEXT NOT NULL, created_at INTEGER NOT NULL,
    PRIMARY KEY (chat_id, subject)) WITHOUT ROWID`,
  'CREATE INDEX IF NOT EXISTS watches_subject ON watches(subject)',
  // One edge per role: a mint whose mint and freeze authorities are vaults of the same multisig keeps both, so a
  // change of one role leaves the other's edge in place.
  `CREATE TABLE IF NOT EXISTS follows (from_subject TEXT NOT NULL, to_subject TEXT NOT NULL, role TEXT NOT NULL,
    PRIMARY KEY (from_subject, to_subject, role)) WITHOUT ROWID`,
  'CREATE INDEX IF NOT EXISTS follows_to ON follows(to_subject)',
  `CREATE TABLE IF NOT EXISTS controllers (
    address TEXT PRIMARY KEY,
    level TEXT NOT NULL CHECK (level IN ('verified','inferred','not_identified','pending')),
    multisig TEXT, vault_index INTEGER,
    detail TEXT,
    related TEXT, attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL DEFAULT 0, checked_at INTEGER) WITHOUT ROWID`,
  'CREATE INDEX IF NOT EXISTS controllers_due ON controllers(level, next_at)',
  'CREATE INDEX IF NOT EXISTS controllers_multisig ON controllers(multisig)',
  `CREATE TABLE IF NOT EXISTS outbox (id INTEGER PRIMARY KEY, chat_id INTEGER NOT NULL, text TEXT NOT NULL,
    silent INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, not_before INTEGER NOT NULL DEFAULT 0,
    attempts INTEGER NOT NULL DEFAULT 0)`,
  'CREATE INDEX IF NOT EXISTS outbox_due ON outbox(not_before, id)',
  // Alerts that still have chats to reach: one tick fans out to at most FANOUT_CHATS chats (outbox.mjs); the
  // events (JSON) wait here with the last chat reached (after_chat, NULL for none yet), oldest first.
  'CREATE TABLE IF NOT EXISTS fanout (id INTEGER PRIMARY KEY, events TEXT NOT NULL, after_chat INTEGER, created_at INTEGER NOT NULL)',
];

// Version 2: subjects.kind admits 'squads_v3' and 'coral_multisig', and a controller row records the kind of the
// multisig it belongs to (NULL for a row without one; every row version 1 wrote with a multisig is a Squads v4 vault).
// SQLite cannot change a CHECK constraint in place, so subjects is copied into a new table that takes its name; its
// indexes go with the old table and are made again. The literals stay as written: a later version adds its own
// statements.
const SCHEMA_V2 = [
  `CREATE TABLE subjects_v2 (
    address TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('program','program_v4','mint','squads_v4','squads_v3','coral_multisig','wallet')),
    poll_address TEXT NOT NULL,
    slice TEXT NOT NULL CHECK (slice IN ('head','full')),
    bucket INTEGER NOT NULL,
    fp TEXT,
    slot INTEGER,
    misses INTEGER NOT NULL DEFAULT 0,
    authority TEXT,
    act_cursor TEXT, act_checked_at INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL) WITHOUT ROWID`,
  `INSERT INTO subjects_v2 (address, kind, poll_address, slice, bucket, fp, slot, misses, authority, act_cursor, act_checked_at, created_at)
    SELECT address, kind, poll_address, slice, bucket, fp, slot, misses, authority, act_cursor, act_checked_at, created_at FROM subjects`,
  'DROP TABLE subjects',
  'ALTER TABLE subjects_v2 RENAME TO subjects',
  'CREATE INDEX IF NOT EXISTS subjects_bucket ON subjects(bucket)',
  'CREATE INDEX IF NOT EXISTS subjects_authority ON subjects(authority)',
  'CREATE INDEX IF NOT EXISTS subjects_wallet_due ON subjects(kind, act_checked_at)',
  "ALTER TABLE controllers ADD COLUMN multisig_kind TEXT CHECK (multisig_kind IN ('squads_v4','squads_v3','coral_multisig'))",
  "UPDATE controllers SET multisig_kind = 'squads_v4' WHERE multisig IS NOT NULL",
];

// Version 3: subjects.kind admits 'stake_pool'. The same copy as in version 2; slice, controllers and follows (whose
// role has no CHECK) stay as they are.
const SCHEMA_V3 = [
  `CREATE TABLE subjects_v3 (
    address TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('program','program_v4','mint','squads_v4','squads_v3','coral_multisig','stake_pool','wallet')),
    poll_address TEXT NOT NULL,
    slice TEXT NOT NULL CHECK (slice IN ('head','full')),
    bucket INTEGER NOT NULL,
    fp TEXT,
    slot INTEGER,
    misses INTEGER NOT NULL DEFAULT 0,
    authority TEXT,
    act_cursor TEXT, act_checked_at INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL) WITHOUT ROWID`,
  `INSERT INTO subjects_v3 (address, kind, poll_address, slice, bucket, fp, slot, misses, authority, act_cursor, act_checked_at, created_at)
    SELECT address, kind, poll_address, slice, bucket, fp, slot, misses, authority, act_cursor, act_checked_at, created_at FROM subjects`,
  'DROP TABLE subjects',
  'ALTER TABLE subjects_v3 RENAME TO subjects',
  'CREATE INDEX IF NOT EXISTS subjects_bucket ON subjects(bucket)',
  'CREATE INDEX IF NOT EXISTS subjects_authority ON subjects(authority)',
  'CREATE INDEX IF NOT EXISTS subjects_wallet_due ON subjects(kind, act_checked_at)',
];

// Version 4: watches.source says why a chat follows an address: '' for its own /watch, else the slug of a protocol it
// follows. It is part of the key, so an address that several protocols share has one row for each, and goes when the last
// one goes. Every row of version 3 becomes a /watch. Version 3 code still runs on this table during a deploy.
const SCHEMA_V4 = [
  `CREATE TABLE watches_v4 (chat_id INTEGER NOT NULL, subject TEXT NOT NULL, source TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL,
    PRIMARY KEY (chat_id, subject, source)) WITHOUT ROWID`,
  'INSERT INTO watches_v4 (chat_id, subject, created_at) SELECT chat_id, subject, created_at FROM watches',
  'DROP TABLE watches',
  'ALTER TABLE watches_v4 RENAME TO watches',
  'CREATE INDEX IF NOT EXISTS watches_subject ON watches(subject)',
];

// Version 5: a chat's request for access until it is answered (asked_no is the number the admin answers it by), whether the
// chat wants the weekly summary, the changes that summary lists, and counts by week, which name no chat.
const SCHEMA_V5 = [
  'ALTER TABLE chats ADD COLUMN asked_no INTEGER',
  'ALTER TABLE chats ADD COLUMN asked_at INTEGER',
  'ALTER TABLE chats ADD COLUMN asked_for TEXT',
  'ALTER TABLE chats ADD COLUMN weekly INTEGER NOT NULL DEFAULT 1',
  'CREATE TABLE IF NOT EXISTS changes (id INTEGER PRIMARY KEY, subject TEXT NOT NULL, type TEXT NOT NULL, created_at INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS changes_subject ON changes(subject, created_at)',
  'CREATE TABLE IF NOT EXISTS week_counts (week INTEGER NOT NULL, k TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (week, k)) WITHOUT ROWID',
];

/** The kind of multisig a controller row `c` belongs to, as SQL. A row with a multisig and no multisig_kind is a
 *  Squads v4 vault: migration 2 marks the rows version 1 wrote, but a Worker still on version 1 code during a deploy
 *  goes on inserting rows without the column after the migration. Rows without a multisig never reach the joins
 *  that use this. */
const CONTROLLER_KIND = "COALESCE(c.multisig_kind, 'squads_v4')";

/** Statements that take the schema from version n − 1 to n. */
const MIGRATIONS = Object.freeze({ 1: SCHEMA_V1, 2: SCHEMA_V2, 3: SCHEMA_V3, 4: SCHEMA_V4, 5: SCHEMA_V5 });

/** meta rows every later query relies on. */
const META_DEFAULTS = Object.freeze({ lease: '0', open: '0', paused: '0', count_head: '0', count_full: '0', count_wallets: '0', onboard_day: '0', onboard_count: '0', asked_seq: '0' });

/** Whether a query failed because the schema is older than the code: a table or a column is not there yet. */
export const isSchemaBehind = (e) => /no such (?:table|column)/i.test(String(e?.message ?? e));

export const dayOf = (now) => Math.floor(now / DAY_MS);
export const minuteOf = (now) => Math.floor(now / 60000);
/** The number of the UTC week that `now` is in, counted from 1970; weeks start on Monday. */
export const weekOf = (now) => Math.floor((dayOf(now) + 3) / 7);
/** When the week with this number starts, in ms. */
export const weekStart = (week) => (week * 7 - 3) * DAY_MS;

const metaValue = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
const upsertMeta = (db, k, v) => db.prepare('INSERT INTO meta (k, v) VALUES (?1, ?2) ON CONFLICT(k) DO UPDATE SET v = excluded.v').bind(k, metaValue(v));

/** meta.schema_version as a number (0 before the first migration). */
async function schemaVersion(db) {
  try {
    return Number((await db.prepare("SELECT v FROM meta WHERE k = 'schema_version'").first('v')) ?? 0);
  } catch (e) {
    if (!isSchemaBehind(e)) throw e;
    return 0;
  }
}

/**
 * Creates or upgrades the schema to SCHEMA_VERSION (`to` picks an older version, for tests) in one transaction; true
 * if it changed anything. Run it when a query fails with isSchemaBehind or meta.schema_version is behind. A newer
 * schema is left alone. A tick and a webhook command can both find the schema behind; when the batch fails and the
 * version read after it shows the other one migrated first, this returns false instead of throwing.
 */
export async function migrate(db, { to = SCHEMA_VERSION } = {}) {
  const version = await schemaVersion(db);
  if (!(version < to)) return false;
  const statements = [];
  for (let v = version + 1; v <= to; v++) statements.push(...MIGRATIONS[v].map((sql) => db.prepare(sql)));
  for (const [k, v] of Object.entries(META_DEFAULTS)) statements.push(db.prepare('INSERT OR IGNORE INTO meta (k, v) VALUES (?1, ?2)').bind(k, v));
  statements.push(upsertMeta(db, 'schema_version', String(to)));
  try {
    await db.batch(statements);
  } catch (e) {
    if ((await schemaVersion(db)) >= to) return false;
    throw e;
  }
  return true;
}

/** Runs `fn(db)`; if it fails on a missing table or column, migrates and runs it once more. */
export async function withSchema(db, fn) {
  try {
    return await fn(db);
  } catch (e) {
    if (!isSchemaBehind(e)) throw e;
    await migrate(db);
    return fn(db);
  }
}

/** A random bucket in 0..63, so that addresses with a common prefix do not land in the same minute. */
export function randomBucket() {
  return crypto.getRandomValues(new Uint8Array(1))[0] % BUCKETS;
}

/** The start of the latest tick in ms, from meta.lease (0 before any tick). */
export function lastTickFrom(meta) {
  const lease = Number(meta?.lease ?? 0);
  return lease > 0 ? lease - LEASE_MS : 0;
}

const rowsOf = (result) => result?.results ?? [];
const metaObject = (rows) => Object.fromEntries(rows.map((r) => [r.k, r.v]));

// ---------------------------------------------------------------------------------------------------------------
// Tick

/** Claims the due outbox rows: the oldest row of each chat, if it is due, oldest chats first, so a chat's messages
 *  keep their order and no chat gets two in one tick. A claimed row is due again at ?3 (now + CLAIM_MS), unless the
 *  tick acknowledges or releases it first. Only the tick that took the lease (meta.lease = ?4) claims, and none while
 *  Watch is paused or the schema is behind, since such a tick ends without sending. RETURNING gives no order; beginTick
 *  sorts by id. */
const OUTBOX_CLAIM = `UPDATE outbox SET not_before = ?3 WHERE id IN (
    SELECT o.id FROM outbox o JOIN (SELECT chat_id, MIN(id) AS id FROM outbox GROUP BY chat_id) f ON f.id = o.id
    WHERE o.not_before <= ?1 ORDER BY o.id LIMIT ?2)
  AND (SELECT v FROM meta WHERE k = 'lease') = ?4 AND COALESCE((SELECT v FROM meta WHERE k = 'paused'), '0') <> '1'
  AND COALESCE((SELECT CAST(v AS INTEGER) FROM meta WHERE k = 'schema_version'), 0) >= ${SCHEMA_VERSION}
  RETURNING id, chat_id, text, silent, created_at, attempts`;

const SUBJECT_FIELDS = 'address, kind, poll_address, slice, bucket, fp, slot, misses, authority';

/** The subjects of the buckets due at `minute` with the stride the previous tick stored in meta.stride (1 when
 *  unset): buckets minute % S, minute % S + S, ... below 64. The stride is read inside the same batch, so a tick
 *  needs no read before it takes the lease. */
const SUBJECTS_DUE = `WITH RECURSIVE st(s) AS (SELECT MAX(1, MIN(${BUCKETS}, COALESCE((SELECT CAST(v AS INTEGER) FROM meta WHERE k = 'stride'), 1)))),
    due(b) AS (SELECT ?1 % (SELECT s FROM st) UNION ALL SELECT b + (SELECT s FROM st) FROM due WHERE b + (SELECT s FROM st) < ${BUCKETS})
  SELECT ${SUBJECT_FIELDS} FROM subjects WHERE bucket IN (SELECT b FROM due) ORDER BY address`;

/**
 * Takes the lease and loads what a tick needs, in one batch:
 * { leased, meta, subjects, outboxDue, queuedChats, fanoutDue, resolverDue, walletDue, stale }.
 * - leased is false while another tick holds the lease; the tick should then stop (the reads still ran).
 * - subjects are the rows in `buckets`, or, given `minute` instead, in the buckets due at that minute with the
 *   stride in meta.stride (see SUBJECTS_DUE; budget.bucketsFor gives the same set).
 * - outboxDue holds at most `outboxLimit` rows, one per chat, claimed for this tick (see OUTBOX_CLAIM; nothing when
 *   the lease was lost, Watch is paused or the schema is behind); queuedChats lists every chat with a queued row, due or not, so a message
 *   queued later in the tick is sent at once only to a chat that has nothing waiting.
 * - fanoutDue is the oldest alert that still has chats to reach ({ id, events, after_chat, created_at }), or null.
 * - resolverDue and walletDue are the next phase-2 job rows, or null.
 * - stale is true when meta.schema_version is behind SCHEMA_VERSION (run migrate).
 * Throws "no such table" before the first migration (see withSchema).
 */
export async function beginTick(db, { now, buckets, minute, outboxLimit = 12 }) {
  const subjectsQuery = buckets
    ? db.prepare(`SELECT ${SUBJECT_FIELDS} FROM subjects WHERE bucket IN (SELECT value FROM json_each(?1)) ORDER BY address`).bind(JSON.stringify(buckets))
    : db.prepare(SUBJECTS_DUE).bind(minute ?? minuteOf(now));
  const leaseValue = String(now + LEASE_MS);
  const [lease, meta, subjects, outbox, queued, fanout, resolver, wallet] = await db.batch([
    db.prepare("UPDATE meta SET v = ?1 WHERE k = 'lease' AND CAST(v AS INTEGER) < ?2 RETURNING v").bind(leaseValue, now),
    db.prepare('SELECT k, v FROM meta'),
    subjectsQuery,
    db.prepare(OUTBOX_CLAIM).bind(now, outboxLimit, now + CLAIM_MS, leaseValue),
    db.prepare('SELECT chat_id FROM outbox GROUP BY chat_id'),
    db.prepare('SELECT id, events, after_chat, created_at FROM fanout ORDER BY id LIMIT 1'),
    db.prepare("SELECT address, related, attempts FROM controllers WHERE level = 'pending' AND next_at <= ?1 ORDER BY next_at LIMIT 1").bind(now),
    db.prepare("SELECT address, act_cursor, act_checked_at FROM subjects WHERE kind = 'wallet' ORDER BY act_checked_at LIMIT 1"),
  ]);
  const m = metaObject(rowsOf(meta));
  return {
    leased: rowsOf(lease).length === 1,
    meta: m,
    subjects: rowsOf(subjects),
    outboxDue: rowsOf(outbox).sort((a, b) => a.id - b.id),
    queuedChats: rowsOf(queued).map((r) => r.chat_id),
    fanoutDue: rowsOf(fanout)[0] ?? null,
    resolverDue: rowsOf(resolver)[0] ?? null,
    walletDue: rowsOf(wallet)[0] ?? null,
    stale: Number(m.schema_version ?? 0) < SCHEMA_VERSION,
  };
}

/**
 * The chats to tell about events on `subjects`: [{ chatId, subject, via?, viaKind?, lists? }], one row per chat and
 * subject, however many watches and followed protocols bring it. A chat with the subject itself among its addresses gets
 * it without `via`; a chat with a program, mint or stake pool that has a follows edge to the subject gets it with `via`
 * set to that address and `viaKind` 'program' (an upgrade edge), 'mint' (a mint or freeze edge) or 'stake_pool' (a
 * manager, staker or stake_deposit edge); the subject itself wins. `lists` is how many protocols the chat follows have
 * that address (the subject, or `via`) on their list, and is absent when the chat also watches it on its own.
 */
export async function watchersOf(db, subjects) {
  return (await watchersPage(db, subjects)).watchers;
}

/**
 * One page of watchersOf, by chat id: { watchers, lastChat, more } for at most `limit` chats with an id above
 * `afterChat` (null: from the lowest), whose watch started at or before `createdBefore` (null: any). lastChat is the
 * highest chat id on the page; more says whether chats are left after it. One D1 call; none for no subjects.
 */
export async function watchersPage(db, subjects, { afterChat = null, limit = null, createdBefore = null } = {}) {
  if (!subjects.length) return { watchers: [], lastChat: null, more: false };
  // SQLite takes role and lists from the row that MIN(via) picks; '' (the subject itself) sorts before every address.
  const { results } = await db
    .prepare(`WITH r AS (
        SELECT chat_id, subject, '' AS via, '' AS role, source FROM watches
          WHERE subject IN (SELECT value FROM json_each(?1)) AND (?4 IS NULL OR created_at <= ?4)
        UNION ALL
        SELECT w.chat_id, f.to_subject, f.from_subject, f.role, w.source FROM follows f JOIN watches w ON w.subject = f.from_subject
          WHERE f.to_subject IN (SELECT value FROM json_each(?1)) AND (?4 IS NULL OR w.created_at <= ?4)),
      c AS (SELECT DISTINCT chat_id FROM r WHERE ?2 IS NULL OR chat_id > ?2 ORDER BY chat_id LIMIT ?3),
      v AS (SELECT r.chat_id, r.subject, r.via, MIN(r.role) AS role, CASE WHEN MIN(r.source) = '' THEN 0 ELSE COUNT(DISTINCT r.source) END AS lists
        FROM r JOIN c ON c.chat_id = r.chat_id GROUP BY 1, 2, 3)
      SELECT chat_id, subject, MIN(via) AS via, role, lists FROM v GROUP BY 1, 2 ORDER BY 1, 2`)
    .bind(JSON.stringify([...new Set(subjects)]), afterChat, limit === null ? -1 : limit + 1, createdBefore)
    .all();
  const chats = [...new Set(results.map((r) => r.chat_id))];
  const more = limit !== null && chats.length > limit;
  const kept = new Set(more ? chats.slice(0, limit) : chats);
  const watchers = results
    .filter((r) => kept.has(r.chat_id))
    .map((r) => ({
      chatId: r.chat_id,
      subject: r.subject,
      ...(r.via ? { via: r.via, viaKind: VIA_KIND[r.role] ?? 'program' } : {}),
      ...(r.lists ? { lists: r.lists } : {}),
    }));
  return { watchers, lastChat: watchers.length ? watchers.at(-1).chatId : null, more };
}

/**
 * The verified multisig controllers among `addresses` (Squads v4 vaults, Squads v3 authorities, Coral signers):
 * Map(address → { multisig, multisigKind, vaultIndex, multisigFp, followed }), where multisigKind is the multisig's
 * subject kind, vaultIndex the vault or authority index (null for a Coral signer), multisigFp the multisig's stored
 * fingerprint, so its members can be described without a read, and followed says whether the multisig is a subject
 * at all (verified rows outlive it). One D1 call; none for an empty list.
 */
export async function vaultControllers(db, addresses) {
  const list = [...new Set(addresses.filter(Boolean))];
  if (!list.length) return new Map();
  const { results } = await db
    .prepare(`SELECT c.address, c.multisig, ${CONTROLLER_KIND} AS multisig_kind, c.vault_index, s.fp AS multisig_fp, s.address AS multisig_subject FROM controllers c
      LEFT JOIN subjects s ON s.address = c.multisig AND s.kind = ${CONTROLLER_KIND}
      WHERE c.level = 'verified' AND c.multisig IS NOT NULL AND c.address IN (SELECT value FROM json_each(?1))`)
    .bind(JSON.stringify(list))
    .all();
  return new Map(
    results.map((r) => [
      r.address,
      { multisig: r.multisig, multisigKind: r.multisig_kind, vaultIndex: r.vault_index ?? null, multisigFp: r.multisig_fp ?? null, followed: r.multisig_subject !== null && r.multisig_subject !== undefined },
    ]),
  );
}

/** Programs whose stored upgrade authority is one of `vaults` (the addresses one multisig signs as: its vaults,
 *  authorities or signer): [{ program, authority }]. One D1 call; none for an empty list. */
export async function programsWithAuthority(db, vaults) {
  if (!vaults.length) return [];
  const { results } = await db
    .prepare(`SELECT address AS program, authority FROM subjects WHERE kind IN ('program', 'program_v4')
      AND authority IN (SELECT value FROM json_each(?1)) ORDER BY address`)
    .bind(JSON.stringify(vaults))
    .all();
  return results;
}

const SUBJECT_COLUMNS = Object.freeze(['fp', 'slot', 'misses', 'authority', 'kind', 'poll_address', 'slice', 'bucket', 'act_cursor', 'act_checked_at']);

/** Statements for one subject update: { address, fp?, slot?, misses?, authority?, kind?, poll_address?, slice?,
 *  bucket?, act_cursor?, act_checked_at?, follows?: [{ role, to }] }. A field left undefined keeps its value; a
 *  follows entry replaces the edge of that role (to: null removes it). */
function subjectUpdateStatements(db, u) {
  const statements = [];
  const cols = SUBJECT_COLUMNS.filter((c) => u[c] !== undefined);
  if (cols.length) {
    const sets = cols.map((c, i) => `${c} = ?${i + 2}`).join(', ');
    statements.push(db.prepare(`UPDATE subjects SET ${sets} WHERE address = ?1`).bind(u.address, ...cols.map((c) => u[c])));
  }
  for (const f of u.follows ?? []) {
    statements.push(db.prepare('DELETE FROM follows WHERE from_subject = ?1 AND role = ?2').bind(u.address, f.role));
    if (f.to) statements.push(db.prepare('INSERT OR IGNORE INTO follows (from_subject, to_subject, role) VALUES (?1, ?2, ?3)').bind(u.address, f.to, f.role));
  }
  return statements;
}

/** Inserts or updates a controller row. A verified row is never turned back into another level: a Squads vault or
 *  authority, or a Coral signer, is a pure function of its multisig (and its index or nonce). A row with a multisig
 *  and no multisig_kind is a Squads v4 vault, as every such row was before schema version 2. */
function upsertController(db, c, now) {
  return db
    .prepare(`INSERT INTO controllers (address, level, multisig, vault_index, detail, related, attempts, next_at, checked_at, multisig_kind)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
      ON CONFLICT(address) DO UPDATE SET level = excluded.level, multisig = excluded.multisig, vault_index = excluded.vault_index,
        detail = excluded.detail, related = excluded.related, attempts = excluded.attempts, next_at = excluded.next_at,
        checked_at = excluded.checked_at, multisig_kind = excluded.multisig_kind
      WHERE controllers.level <> 'verified' OR excluded.level = 'verified'`)
    .bind(
      c.address,
      c.level,
      c.multisig ?? null,
      c.vault_index ?? null,
      c.detail === undefined || c.detail === null ? null : metaValue(c.detail),
      c.related === undefined || c.related === null ? null : metaValue(c.related),
      c.attempts ?? 0,
      c.next_at ?? 0,
      c.checked_at ?? now,
      c.multisig ? (c.multisig_kind ?? 'squads_v4') : null,
    );
}

const insertOutbox = (db, row, now, { returning = false } = {}) =>
  db
    .prepare(`INSERT INTO outbox (chat_id, text, silent, created_at, not_before) VALUES (?1, ?2, ?3, ?4, ?5)${returning ? ' RETURNING id' : ''}`)
    .bind(row.chatId, row.text, row.silent ? 1 : 0, now, row.notBefore ?? 0);

/**
 * Statements that add `used` Helius credits to today's count: meta.rpc_credits restarts at `used` when meta.rpc_day
 * is not today (UTC). Additive, so a webhook's command and a tick that overlap both count.
 */
export function creditStatements(db, used, now) {
  if (!(used > 0)) return [];
  const day = String(dayOf(now));
  return [
    db.prepare("INSERT OR IGNORE INTO meta (k, v) VALUES ('rpc_credits', '0')"),
    db
      .prepare(`UPDATE meta SET v = CASE WHEN (SELECT v FROM meta WHERE k = 'rpc_day') = ?1 THEN CAST(CAST(v AS INTEGER) + ?2 AS TEXT)
        ELSE CAST(?2 AS TEXT) END WHERE k = 'rpc_credits'`)
      .bind(day, used),
    db.prepare("INSERT INTO meta (k, v) VALUES ('rpc_day', ?1) ON CONFLICT(k) DO UPDATE SET v = excluded.v WHERE meta.v <> excluded.v").bind(day),
  ];
}

/** Counts the Helius credits a webhook's command spent (one batch; nothing when `used` is 0). */
export async function recordCredits(db, used, now) {
  const statements = creditStatements(db, used, now);
  if (statements.length) await db.batch(statements);
}

/** Statements that add to the counts of the week `now` is in: { k: n }, where an n of 0 writes nothing. They grow with what
 *  happens and not with each tick: 'asked', 'approved', 'declined' (requests for access) and 'alerts' (messages queued). */
function weekStatements(db, counts, now) {
  return Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => db.prepare('INSERT INTO week_counts (week, k, n) VALUES (?1, ?2, ?3) ON CONFLICT(week, k) DO UPDATE SET n = n + excluded.n').bind(weekOf(now), k, n));
}

/**
 * Writes a tick's results in one batch, so new fingerprints and the alerts about them commit together (or not at
 * all): subjectUpdates (see subjectUpdateStatements), outboxRows [{ chatId, text, silent?, notBefore? }],
 * controllerUpdates [{ address, level, multisig?, vault_index?, detail?, related?, attempts?, next_at?,
 * checked_at? }], fanouts (alerts still to fan out: [{ events (JSON text), afterChat, createdAt }]), fanoutUpdate
 * ({ id, afterChat } to move an alert's cursor on, or { id, done: true } to delete it), changes (the events to keep for the
 * weekly summary: [{ subject, type }]), counts (see weekStatements), meta { key: value } (objects are stored as JSON) and `credits` (Helius credits to add, see creditStatements). Spends no
 * D1 call when there is nothing to write. Returns { statements, outbox }, where outbox holds the queued rows the way
 * beginTick's outboxDue shows them ({ id, chat_id, text, silent, created_at, attempts, not_before }), so the tick can
 * send them at once (a row the tick sends at once is queued with notBefore = now + CLAIM_MS, claimed like
 * outboxDue's).
 */
export async function commitTick(db, { subjectUpdates = [], outboxRows = [], controllerUpdates = [], fanouts = [], fanoutUpdate = null, changes = [], counts = {}, meta = {}, credits = 0, now = Date.now() } = {}) {
  const before = subjectUpdates.flatMap((u) => subjectUpdateStatements(db, u));
  const fanoutStatements = fanouts.map((f) => db.prepare('INSERT INTO fanout (events, after_chat, created_at) VALUES (?1, ?2, ?3)').bind(f.events, f.afterChat ?? null, f.createdAt ?? now));
  if (fanoutUpdate?.done) fanoutStatements.push(db.prepare('DELETE FROM fanout WHERE id = ?1').bind(fanoutUpdate.id));
  else if (fanoutUpdate) fanoutStatements.push(db.prepare('UPDATE fanout SET after_chat = ?2 WHERE id = ?1').bind(fanoutUpdate.id, fanoutUpdate.afterChat));
  const statements = [
    ...before,
    ...outboxRows.map((r) => insertOutbox(db, r, now, { returning: true })),
    ...controllerUpdates.map((c) => upsertController(db, c, now)),
    ...fanoutStatements,
    ...(changes.length
      ? [db.prepare("INSERT INTO changes (subject, type, created_at) SELECT value->>'subject', value->>'type', ?2 FROM json_each(?1)").bind(JSON.stringify(changes.map(({ subject, type }) => ({ subject, type }))), now)]
      : []),
    ...weekStatements(db, counts, now),
    ...Object.entries(meta).map(([k, v]) => upsertMeta(db, k, v)),
    ...creditStatements(db, credits, now),
  ];
  if (!statements.length) return { statements: 0, outbox: [] };
  const results = await db.batch(statements);
  const outbox = outboxRows.map((r, i) => ({
    id: rowsOf(results[before.length + i])[0]?.id ?? null,
    chat_id: r.chatId,
    text: r.text,
    silent: r.silent ? 1 : 0,
    created_at: now,
    attempts: 0,
    not_before: r.notBefore ?? 0,
  }));
  return { statements: statements.length, outbox };
}

/** Rows to queue outside a tick (an admin notice, a command's follow-up), in one batch. */
export async function enqueue(db, rows, now) {
  if (!rows.length) return;
  await db.batch(rows.map((r) => insertOutbox(db, r, now)));
}

// ---------------------------------------------------------------------------------------------------------------
// Chats: deletion and moves

/** Statements that adjust meta's subject counts by the rows of `subjects` matching `where` (sign '+' or '-'). */
function countStatements(db, where, params, sign) {
  return [
    ['count_head', "slice = 'head'"],
    ['count_full', "slice = 'full'"],
    ['count_wallets', "kind = 'wallet'"],
  ].map(([k, cond]) =>
    db
      .prepare(`UPDATE meta SET v = CAST(MAX(0, CAST(v AS INTEGER) ${sign} (SELECT COUNT(*) FROM subjects WHERE ${cond} AND ${where})) AS TEXT) WHERE k = '${k}'`)
      .bind(...params),
  );
}

/** Statements that delete the rows of watches matching `mine` (a condition with the parameters `params`), and with them
 *  what no other row needs: the follows edges of an address whose last row goes, and its subjects row unless an edge
 *  still points at it. The last statement returns the subject of each deleted row. */
function dropStatements(db, mine, params) {
  const orphan = `address IN (SELECT subject FROM watches WHERE ${mine})
    AND NOT EXISTS (SELECT 1 FROM watches WHERE subject = subjects.address AND NOT (${mine}))
    AND NOT EXISTS (SELECT 1 FROM follows WHERE to_subject = subjects.address)`;
  return [
    db
      .prepare(`DELETE FROM follows WHERE from_subject IN (SELECT subject FROM watches WHERE ${mine})
        AND NOT EXISTS (SELECT 1 FROM watches WHERE subject = follows.from_subject AND NOT (${mine}))`)
      .bind(...params),
    ...countStatements(db, orphan, params, '-'),
    db.prepare(`DELETE FROM subjects WHERE ${orphan}`).bind(...params),
    db.prepare(`DELETE FROM watches WHERE ${mine} RETURNING subject`).bind(...params),
  ];
}

/** Everything about one chat: its watches and what no other chat needs of them, queued messages and the chat row. */
function deleteChatStatements(db, chatId) {
  return [
    ...dropStatements(db, 'chat_id = ?1', [chatId]),
    db.prepare('DELETE FROM outbox WHERE chat_id = ?1').bind(chatId),
    db.prepare('DELETE FROM chats WHERE chat_id = ?1').bind(chatId),
  ];
}

/** Moves a chat's rows to a new chat id (a group that became a supergroup). */
function moveChatStatements(db, from, to) {
  return [
    db.prepare(`INSERT OR IGNORE INTO chats (chat_id, type, beta, created_at, add_day, add_count, asked_no, asked_at, asked_for, weekly)
      SELECT ?2, 'supergroup', beta, created_at, add_day, add_count, asked_no, asked_at, asked_for, weekly FROM chats WHERE chat_id = ?1`).bind(from, to),
    db.prepare('UPDATE OR IGNORE watches SET chat_id = ?2 WHERE chat_id = ?1').bind(from, to),
    db.prepare('DELETE FROM watches WHERE chat_id = ?1').bind(from),
    db.prepare('UPDATE outbox SET chat_id = ?2 WHERE chat_id = ?1').bind(from, to),
    db.prepare('DELETE FROM chats WHERE chat_id = ?1').bind(from),
  ];
}

/** Deletes everything Watch keeps about a chat (kick, block, /stop, /unwatch all). */
export async function deleteChat(db, chatId) {
  await db.batch(deleteChatStatements(db, chatId));
}

export async function moveChat(db, from, to) {
  await db.batch(moveChatStatements(db, from, to));
}

/**
 * Applies a flush: deletes `sent` and `dropped` rows, reschedules `retry` [{ id, notBefore, count = true }] (count
 * false for flood control, which is not the message's fault), drops rows that reached 5 attempts, makes the claimed
 * rows it did not try (`release`) due again, deletes the data of `dropChats` and moves `moveChats` [{ from, to }].
 * One batch; nothing when there is nothing to do.
 */
export async function ackOutbox(db, { sent = [], dropped = [], retry = [], release = [], dropChats = [], moveChats = [] } = {}) {
  const statements = [];
  const gone = [...sent, ...dropped];
  if (gone.length) statements.push(db.prepare('DELETE FROM outbox WHERE id IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(gone)));
  if (release.length) statements.push(db.prepare('UPDATE outbox SET not_before = 0 WHERE id IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(release)));
  for (const r of retry) statements.push(db.prepare('UPDATE outbox SET not_before = ?2, attempts = attempts + ?3 WHERE id = ?1').bind(r.id, r.notBefore, r.count === false ? 0 : 1));
  if (retry.some((r) => r.count !== false)) statements.push(db.prepare('DELETE FROM outbox WHERE attempts >= ?1').bind(OUTBOX_MAX_ATTEMPTS));
  for (const c of new Set(dropChats)) statements.push(...deleteChatStatements(db, c));
  for (const m of moveChats) statements.push(...moveChatStatements(db, m.from, m.to));
  if (statements.length) await db.batch(statements);
}

// ---------------------------------------------------------------------------------------------------------------
// Commands

const rateStatement = (db, chatId, type, now) =>
  db
    .prepare(`INSERT INTO chats (chat_id, type, created_at, rl_minute, rl_count) VALUES (?1, ?2, ?3, ?4, 1)
      ON CONFLICT(chat_id) DO UPDATE SET
        rl_count = CASE WHEN chats.rl_minute = excluded.rl_minute THEN chats.rl_count + 1 ELSE 1 END,
        rl_minute = excluded.rl_minute, type = excluded.type
      RETURNING rl_count`)
    .bind(chatId, type || 'private', now, minuteOf(now));

/** Counts a command for the chat's per-minute limit and says whether it is within `limit` (UPDATE … RETURNING).
 *  It creates the chat row if needed. */
export async function rateLimit(db, chatId, now, { type = 'private', limit = 10 } = {}) {
  const count = await rateStatement(db, chatId, type, now).first('rl_count');
  return count <= limit;
}

const COMMAND_META = ['schema_version', 'open', 'paused', 'onboard_day', 'onboard_count', 'count_head', 'count_full', 'count_wallets', 'bot_username', 'canary'];

/**
 * One batch for a command: counts it against the per-minute limit (creating the chat row) and reads what the
 * command may need. Returns { count, meta, chat, rows, watchCount, walletCount, known }:
 * - count: commands this minute, this one included;
 * - meta: schema_version, open, paused, onboarding and subject counts, bot_username, canary;
 * - rows: every row of the chat in watches, as { subject, source, kind } (kind: the subjects row's; 'canary' has none);
 * - watchCount and walletCount: the distinct addresses in them, canary aside, and how many of those are wallets;
 * - known: a Map from each of `addresses` that has a subjects row to the kind it is polled as.
 */
export async function commandContext(db, { chatId, type, now, addresses = [] }) {
  const statements = [
    rateStatement(db, chatId, type, now),
    db.prepare('SELECT k, v FROM meta WHERE k IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(COMMAND_META)),
    db.prepare('SELECT beta, add_day, add_count, asked_no, asked_at, asked_for, weekly FROM chats WHERE chat_id = ?1').bind(chatId),
    db.prepare('SELECT w.subject, w.source, s.kind FROM watches w LEFT JOIN subjects s ON s.address = w.subject WHERE w.chat_id = ?1').bind(chatId),
  ];
  if (addresses.length) statements.push(db.prepare('SELECT address, kind FROM subjects WHERE address IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(addresses)));
  const [rate, meta, chat, watched, known] = await db.batch(statements);
  const rows = rowsOf(watched);
  return {
    count: rowsOf(rate)[0]?.rl_count ?? 1,
    meta: metaObject(rowsOf(meta)),
    chat: rowsOf(chat)[0] ?? null,
    rows,
    watchCount: distinctAddresses(rows).size,
    walletCount: distinctAddresses(rows.filter((r) => r.kind === 'wallet')).size,
    known: new Map(rowsOf(known).map((r) => [r.address, r.kind])),
  };
}

/** The distinct addresses of rows of watches, which is what the limit of a chat counts; the canary does not count. */
export const distinctAddresses = (rows) => new Set(rows.map((r) => r.subject).filter((s) => s !== 'canary'));

/** The chat's count of /watch and /follow for the UTC day and the global onboarding count: both count every one that reads
 *  the chain, whatever the outcome. */
function attemptStatements(db, chatId, now) {
  const day = dayOf(now);
  return [
    db.prepare('UPDATE chats SET add_count = CASE WHEN add_day = ?2 THEN add_count + 1 ELSE 1 END, add_day = ?2 WHERE chat_id = ?1').bind(chatId, day),
    db
      .prepare(`UPDATE meta SET v = CASE WHEN (SELECT v FROM meta WHERE k = 'onboard_day') = ?1 THEN CAST(CAST(v AS INTEGER) + 1 AS TEXT) ELSE '1' END
        WHERE k = 'onboard_count'`)
      .bind(String(day)),
    upsertMeta(db, 'onboard_day', String(day)),
  ];
}

/** Counts a /watch or /follow that read the chain but added nothing. */
export async function countAttempt(db, chatId, now) {
  await db.batch(attemptStatements(db, chatId, now));
}

/** The statements that remove the rows of plain accounts matching `mine` (a condition with the parameters `params`), so that
 *  the insert after them stores what a read found there now. An address can be followed before its account exists, or be
 *  read as empty by a node that lags; as a plain account its upgrades and its authorities would never be reported. */
function dropWalletStatements(db, mine, params) {
  const wallet = `kind = 'wallet' AND ${mine}`;
  return [...countStatements(db, wallet, params, '-'), db.prepare(`DELETE FROM subjects WHERE ${wallet}`).bind(...params)];
}

/** True when the subjects row s is no newer than the read at slot `slot` (SQL). An edge comes from a read made before the
 *  batch: a tick that stored a later state meanwhile has set the edges of that state, and the older one would stay. */
const readNow = (slot) => `COALESCE(s.slot, 0) <= COALESCE(${slot}, 0)`;

/** When the chat began to follow an address (SQL; ?1 is the chat): a second reason to follow it keeps that time, so removing
 *  the older one loses no alert that is still on its way (watchersPage's createdBefore). */
const since = (subject, now) => `COALESCE((SELECT MIN(created_at) FROM watches WHERE chat_id = ?1 AND subject = ${subject}), ${now})`;

const CHAT_KNOWN = 'EXISTS (SELECT 1 FROM chats WHERE chat_id = ?1)';

/**
 * Adds `subject` to the chat's watches, in one batch. The chat row is there since commandContext; when a /stop or a kick
 * deleted it meanwhile, the chat gets no watch. extras:
 * - now: the time;
 * - row: the subjects row for a new address { kind, poll_address, slice, fp, slot, authority, bucket? }; an address
 *   that is already a subject keeps its row (and its fingerprint, so a change since then is still reported), unless
 *   it was a plain account and is none now (dropWalletStatements); omit the row for 'canary', and for an address the
 *   chat follows as part of a protocol, which has a subjects row;
 * - controllers: controller rows to upsert, level 'verified' with multisig and multisig_kind (a Squads v4
 *   multisig's vaults 0–3, a Squads v3 multisig's authorities 0–4, a Coral multisig's signer);
 * - follows: explicit edges [{ from, to, role }];
 * - countAttempt: whether this /watch counts against the daily limits (default true).
 * For a multisig (MULTISIG_KINDS), programs whose upgrade authority is one of its verified controllers get a follows
 * edge to it; for a program, an authority that is a verified controller of a watched multisig links the two.
 * Returns { added, gone }. added: false when the chat already watched it, or when no row was given and the address has
 * none, since nothing would read it; gone: the chat's row was deleted meanwhile.
 */
export async function addWatch(db, chatId, subject, extras = {}) {
  const { now = Date.now(), row = null, controllers = [], follows = [] } = extras;
  const statements = extras.countAttempt === false ? [] : attemptStatements(db, chatId, now);
  if (row) {
    if (row.kind !== 'wallet') statements.push(...dropWalletStatements(db, 'address = ?1', [subject]));
    const absent = 'NOT EXISTS (SELECT 1 FROM subjects WHERE address = ?1)';
    statements.push(db.prepare(`UPDATE meta SET v = CAST(CAST(v AS INTEGER) + 1 AS TEXT) WHERE k = ?2 AND ${absent}`).bind(subject, row.slice === 'full' ? 'count_full' : 'count_head'));
    if (row.kind === 'wallet') statements.push(db.prepare(`UPDATE meta SET v = CAST(CAST(v AS INTEGER) + 1 AS TEXT) WHERE k = 'count_wallets' AND ${absent}`).bind(subject));
    statements.push(
      db
        .prepare(`INSERT INTO subjects (address, kind, poll_address, slice, bucket, fp, slot, misses, authority, created_at)
          VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8, ?9) ON CONFLICT(address) DO NOTHING`)
        .bind(subject, row.kind, row.poll_address ?? subject, row.slice, row.bucket ?? randomBucket(), row.fp ?? null, row.slot ?? null, row.authority ?? null, now),
    );
  }
  statements.push(...controllers.map((c) => upsertController(db, c, now)));
  if (MULTISIG_KINDS.includes(row?.kind)) {
    statements.push(
      db
        .prepare(`INSERT OR IGNORE INTO follows (from_subject, to_subject, role)
          SELECT s.address, ?1, 'upgrade' FROM subjects s JOIN controllers c ON c.address = s.authority
          WHERE c.level = 'verified' AND c.multisig = ?1 AND s.kind IN ('program', 'program_v4')`)
        .bind(subject),
    );
  }
  if (row && (row.kind === 'program' || row.kind === 'program_v4') && row.authority) {
    statements.push(
      db
        .prepare(`INSERT OR IGNORE INTO follows (from_subject, to_subject, role)
          SELECT s.address, c.multisig, 'upgrade' FROM controllers c JOIN subjects m ON m.address = c.multisig AND m.kind = ${CONTROLLER_KIND}
          JOIN subjects s ON s.address = ?1 AND (${readNow('?3')} OR s.authority = ?2)
          WHERE c.address = ?2 AND c.level = 'verified'`)
        .bind(subject, row.authority, row.slot ?? null),
    );
  }
  for (const f of follows) {
    statements.push(
      db
        .prepare(`INSERT OR IGNORE INTO follows (from_subject, to_subject, role) SELECT s.address, ?2, ?3 FROM subjects s WHERE s.address = ?1 AND ${readNow('?4')}`)
        .bind(f.from, f.to, f.role, row?.slot ?? null),
    );
  }
  statements.push(
    db
      .prepare(`INSERT INTO watches (chat_id, subject, created_at) SELECT ?1, ?2, ${since('?2', '?3')}
        WHERE ${CHAT_KNOWN} AND (?2 = 'canary' OR EXISTS (SELECT 1 FROM subjects WHERE address = ?2)) ON CONFLICT DO NOTHING RETURNING subject`)
      .bind(chatId, subject, now),
    db.prepare(`SELECT NOT ${CHAT_KNOWN} AS gone`).bind(chatId),
  );
  const results = await db.batch(statements);
  return { added: rowsOf(results.at(-2)).length === 1, gone: rowsOf(results.at(-1))[0].gone === 1 };
}

/**
 * Removes the chat's own watch of `subject` ('all' deletes the chat's data, as /stop), and what nobody needs any more with
 * it (see dropStatements). Returns { removed, sources }: the protocols that still bring the address to the chat.
 */
export async function removeWatch(db, chatId, subject) {
  if (subject === 'all') {
    await deleteChat(db, chatId);
    return { removed: true, sources: [] };
  }
  const results = await db.batch([
    ...dropStatements(db, "chat_id = ?1 AND subject = ?2 AND source = ''", [chatId, subject]),
    db.prepare('SELECT source FROM watches WHERE chat_id = ?1 AND subject = ?2 ORDER BY source').bind(chatId, subject),
  ]);
  return { removed: rowsOf(results.at(-2)).length === 1, sources: rowsOf(results.at(-1)).map((r) => r.source) };
}

/** True in a followProtocol batch when every address of the follow (?3, a JSON array) is in watches for the chat (?1) and
 *  the protocol (?2): its insert into watches puts all of them there, or none when they do not fit the limit or the chat's
 *  row is gone. */
const ALL_IN = 'NOT EXISTS (SELECT value FROM json_each(?3) EXCEPT SELECT subject FROM watches WHERE chat_id = ?1 AND source = ?2)';

/**
 * Makes the chat's rows for the protocol `slug` equal to what resolve.readProtocol read (`read`; its subjects must not be
 * empty), in one batch: a new follow, the same one again, or one that moves to a new list. The batch checks the limit
 * itself, so of two follows at once that do not fit together one is refused, and a refused one changes nothing but the
 * daily counts. An address the chat follows already for another reason takes no new place, and a chat over a lowered limit
 * can repeat a follow but not grow. An address somebody follows already keeps its subjects row and its fingerprint, so a
 * change since the last tick is still reported, unless it was a plain account and is none now. Edges go to any multisig
 * Watch reads that signs with an authority read now, and from the programs other chats follow to it, as addWatch does.
 * Returns { added, gone, total, missing, dropped, multisigs, programs, roles }: whether the follow is in place; whether a
 * /stop or a kick deleted the chat meanwhile, which adds nothing; the addresses the chat follows now; how many of the
 * follow's addresses it does not follow (0 when added); how many it had for the protocol before and not any more; and the
 * multisigs behind the follow's addresses, with how many of its programs have one and how many authorities of its pools.
 */
export async function followProtocol(db, { chatId, slug, read, limit, now }) {
  const key = [chatId, slug, JSON.stringify(read.subjects)];
  const rows = JSON.stringify(read.rows.map((r) => ({ ...r, bucket: randomBucket() })));
  const controllers = JSON.stringify(read.controllers);
  const statement = (sql, ...more) => db.prepare(sql).bind(...key, ...more);
  const results = await db.batch([
    ...attemptStatements(db, chatId, now),
    statement(
      `INSERT INTO watches (chat_id, subject, source, created_at)
        SELECT ?1, value, ?2, ${since('value', '?4')} FROM json_each(?3)
        WHERE ${CHAT_KNOWN} AND (SELECT COUNT(*) FROM (SELECT subject FROM watches WHERE chat_id = ?1 AND source <> ?2 AND subject <> 'canary' UNION SELECT value FROM json_each(?3)))
          <= MAX(?5, (SELECT COUNT(DISTINCT subject) FROM watches WHERE chat_id = ?1 AND subject <> 'canary'))
        ON CONFLICT DO NOTHING`,
      now,
      limit,
    ),
    ...dropWalletStatements(db, `address IN (SELECT value->>'address' FROM json_each(?4)) AND ${ALL_IN}`, [...key, rows]),
    ...['head', 'full'].map((slice) =>
      statement(
        `UPDATE meta SET v = CAST(CAST(v AS INTEGER) + (SELECT COUNT(*) FROM json_each(?4) WHERE value->>'slice' = '${slice}'
          AND value->>'address' NOT IN (SELECT address FROM subjects)) AS TEXT) WHERE k = 'count_${slice}' AND ${ALL_IN}`,
        rows,
      ),
    ),
    statement(
      `INSERT INTO subjects (address, kind, poll_address, slice, bucket, fp, slot, authority, created_at)
        SELECT value->>'address', value->>'kind', value->>'poll_address', value->>'slice', value->>'bucket', value->>'fp', value->>'slot', value->>'authority', ?5
        FROM json_each(?4) WHERE ${ALL_IN} ON CONFLICT(address) DO NOTHING`,
      rows,
      now,
    ),
    statement(
      `INSERT INTO controllers (address, level, multisig, vault_index, checked_at, multisig_kind)
        SELECT value->>'address', 'verified', value->>'multisig', value->>'vault_index', ?5, value->>'multisig_kind' FROM json_each(?4) WHERE ${ALL_IN}
        ON CONFLICT(address) DO UPDATE SET level = 'verified', multisig = excluded.multisig, vault_index = excluded.vault_index, detail = NULL, related = NULL,
          attempts = 0, next_at = 0, checked_at = excluded.checked_at, multisig_kind = excluded.multisig_kind WHERE controllers.level <> 'verified'`,
      controllers,
      now,
    ),
    statement(
      `INSERT OR IGNORE INTO follows (from_subject, to_subject, role)
        SELECT e.value->>'from', m.address, e.value->>'role' FROM json_each(?4) e
        JOIN subjects s ON s.address = e.value->>'from' AND (${readNow("e.value->>'slot'")} OR s.authority = e.value->>'authority')
        JOIN controllers c ON c.address = e.value->>'authority' AND c.level = 'verified'
        JOIN subjects m ON m.address = c.multisig AND m.kind = ${CONTROLLER_KIND} WHERE ${ALL_IN}`,
      JSON.stringify(read.edges),
    ),
    statement(
      `INSERT OR IGNORE INTO follows (from_subject, to_subject, role)
        SELECT s.address, m.address, 'upgrade' FROM controllers c JOIN subjects s ON s.authority = c.address AND s.kind IN ('program', 'program_v4')
        JOIN subjects m ON m.address = c.multisig AND m.kind = ${CONTROLLER_KIND}
        WHERE c.level = 'verified' AND c.address IN (SELECT value->>'address' FROM json_each(?4)) AND ${ALL_IN}`,
      controllers,
    ),
    ...dropStatements(db, `chat_id = ?1 AND source = ?2 AND subject NOT IN (SELECT value FROM json_each(?3)) AND (SELECT ${ALL_IN})`, key),
    statement(
      `SELECT ${ALL_IN} AS added, NOT ${CHAT_KNOWN} AS gone,
        (SELECT COUNT(DISTINCT subject) FROM watches WHERE chat_id = ?1 AND subject <> 'canary') AS total,
        (SELECT COUNT(*) FROM (SELECT value FROM json_each(?3) EXCEPT SELECT subject FROM watches WHERE chat_id = ?1)) AS missing,
        (SELECT COUNT(DISTINCT to_subject) FROM follows WHERE from_subject IN (SELECT value FROM json_each(?3))) AS multisigs,
        (SELECT COUNT(DISTINCT from_subject) FROM follows WHERE role = 'upgrade' AND from_subject IN (SELECT value FROM json_each(?3))) AS programs,
        (SELECT COUNT(DISTINCT from_subject || role) FROM follows WHERE role <> 'upgrade' AND from_subject IN (SELECT value FROM json_each(?3))) AS roles`,
    ),
  ]);
  const [r] = rowsOf(results.at(-1));
  return { ...r, added: r.added === 1, gone: r.gone === 1, dropped: rowsOf(results.at(-2)).length };
}

/**
 * Removes what the chat follows for the protocol `slug`, and what nobody needs any more with it (see dropStatements).
 * Returns { removed, stayed, total }: how many of its addresses left the chat, how many stay because another protocol or a
 * /watch of the chat needs them (both 0 when the chat does not follow it), and the addresses the chat follows now.
 */
export async function unfollowProtocol(db, chatId, slug) {
  const results = await db.batch([...dropStatements(db, 'chat_id = ?1 AND source = ?2', [chatId, slug]), db.prepare('SELECT subject FROM watches WHERE chat_id = ?1').bind(chatId)]);
  const left = distinctAddresses(rowsOf(results.at(-1)));
  const dropped = rowsOf(results.at(-2)).map((r) => r.subject);
  const stayed = dropped.filter((s) => left.has(s)).length;
  return { removed: dropped.length - stayed, stayed, total: left.size };
}

/**
 * What the chat follows from one `source` ('' for its own watches, else a protocol's slug), for /list (no RPC):
 * { watches, followed }.
 * - watches: [{ subject, created_at, kind, fp, slot, misses }] in the order they were added ('canary' has no kind);
 * - followed: subjects the chat follows through one of these programs, mints or stake pools [{ subject, via, kind, fp,
 *   slot, misses }].
 */
export async function listWatches(db, chatId, source = '') {
  const [watches, followed] = await db.batch([
    db.prepare(`SELECT w.subject, w.created_at, s.kind, s.fp, s.slot, s.misses FROM watches w
      LEFT JOIN subjects s ON s.address = w.subject WHERE w.chat_id = ?1 AND w.source = ?2 ORDER BY w.created_at, w.subject`).bind(chatId, source),
    db
      .prepare(`SELECT f.to_subject AS subject, MIN(f.from_subject) AS via, s.kind, s.fp, s.slot, s.misses FROM follows f
        JOIN watches w ON w.subject = f.from_subject AND w.chat_id = ?1 AND w.source = ?2
        LEFT JOIN subjects s ON s.address = f.to_subject
        WHERE f.to_subject NOT IN (SELECT subject FROM watches WHERE chat_id = ?1 AND source = ?2)
        GROUP BY f.to_subject ORDER BY f.to_subject`)
      .bind(chatId, source),
  ]);
  return { watches: rowsOf(watches), followed: rowsOf(followed) };
}

/** Marks the chat as having redeemed the beta invite, which answers its request for access. */
export async function redeemBeta(db, chatId, type, now) {
  await db.prepare('INSERT INTO chats (chat_id, type, created_at, beta) VALUES (?1, ?2, ?3, 1) ON CONFLICT(chat_id) DO UPDATE SET beta = 1, asked_no = NULL, asked_at = NULL, asked_for = NULL').bind(chatId, type || 'private', now).run();
}

/**
 * Stores a chat's request for access: a new one gets the next number, unless `maxPending` requests wait already; one that
 * waits without a text takes `text`. Returns { no, added } with the number (null when nothing waits for this chat now).
 */
export async function askAccess(db, chatId, { text = null, maxPending, now }) {
  const waiting = '(SELECT COUNT(*) FROM chats WHERE asked_no IS NOT NULL)';
  const read = db.prepare('SELECT asked_no FROM chats WHERE chat_id = ?1').bind(chatId);
  const results = await db.batch([
    read,
    db
      .prepare(`UPDATE meta SET v = CAST(CAST(v AS INTEGER) + 1 AS TEXT) WHERE k = 'asked_seq'
        AND EXISTS (SELECT 1 FROM chats WHERE chat_id = ?1 AND asked_no IS NULL) AND ${waiting} < ?2`)
      .bind(chatId, maxPending),
    db
      .prepare(`UPDATE chats SET asked_no = (SELECT CAST(v AS INTEGER) FROM meta WHERE k = 'asked_seq'), asked_at = ?3
        WHERE chat_id = ?1 AND asked_no IS NULL AND ${waiting} < ?2`)
      .bind(chatId, maxPending, now),
    db.prepare('UPDATE chats SET asked_for = ?2 WHERE chat_id = ?1 AND asked_no IS NOT NULL AND asked_for IS NULL').bind(chatId, text),
    read,
  ]);
  const [before, no] = [results[0], results.at(-1)].map((r) => rowsOf(r)[0]?.asked_no ?? null);
  const added = before === null && no !== null;
  if (added) await db.batch(weekStatements(db, { asked: 1 }, now));
  return { no, added };
}

/** The oldest requests for access that wait, and how many wait in all: { requests: [{ asked_no, asked_at, asked_for, type }], total }. */
export async function waitingRequests(db, limit) {
  const [rows, total] = await db.batch([
    db.prepare('SELECT asked_no, asked_at, asked_for, type FROM chats WHERE asked_no IS NOT NULL ORDER BY asked_no LIMIT ?1').bind(limit),
    db.prepare('SELECT COUNT(*) AS n FROM chats WHERE asked_no IS NOT NULL'),
  ]);
  return { requests: rowsOf(rows), total: rowsOf(total)[0].n };
}

/** The request for access with this number, or null: { chat_id, type, asked_for }. */
export const requestByNumber = (db, no) => db.prepare('SELECT chat_id, type, asked_for FROM chats WHERE asked_no = ?1').bind(no).first();

/** Answers a request for access: opens the beta to the chat when `approve`, deletes the request with its text, queues `text`
 *  for the chat and counts the answer. One batch. */
export async function answerRequest(db, { no, chatId, approve, text, now }) {
  await db.batch([
    db.prepare('UPDATE chats SET beta = MAX(beta, ?2), asked_no = NULL, asked_at = NULL, asked_for = NULL WHERE asked_no = ?1').bind(no, approve ? 1 : 0),
    insertOutbox(db, { chatId, text }, now),
    ...weekStatements(db, { [approve ? 'approved' : 'declined']: 1 }, now),
  ]);
}

/** Turns a chat's weekly summary on or off. */
export async function setWeekly(db, chatId, on) {
  await db.prepare('UPDATE chats SET weekly = ?2 WHERE chat_id = ?1').bind(chatId, on ? 1 : 0).run();
}

/**
 * What the weekly summaries of one page of chats say: { chats: [{ chatId, addresses, changes: [{ subject, type, n }] }], more }
 * for the week with the number `week`, at most `limit` chats with an id above `afterChat` (null: from the lowest). A chat is
 * on it when it wants the summary and followed an address before the week ended, the canary aside. Its changes are those Watch
 * recorded in the week at an address after the chat began to follow it, or at a multisig behind one: those it had an alert about.
 */
export async function weeklyPage(db, { week, afterChat = null, limit }) {
  const start = weekStart(week);
  const end = weekStart(week + 1);
  const page = `c AS (SELECT chat_id FROM chats WHERE weekly = 1 AND (?1 IS NULL OR chat_id > ?1)
      AND EXISTS (SELECT 1 FROM watches w WHERE w.chat_id = chats.chat_id AND w.subject <> 'canary' AND w.created_at < ?2) ORDER BY chat_id LIMIT ?3)`;
  const [chats, changes] = await db.batch([
    db.prepare(`WITH ${page} SELECT w.chat_id, COUNT(DISTINCT w.subject) AS n FROM watches w JOIN c ON c.chat_id = w.chat_id WHERE w.subject <> 'canary' GROUP BY 1 ORDER BY 1`).bind(afterChat, end, limit + 1),
    db
      .prepare(`WITH ${page},
        r AS (SELECT chat_id, subject, MIN(created_at) AS since FROM (
            SELECT w.chat_id, w.subject, w.created_at FROM watches w JOIN c ON c.chat_id = w.chat_id WHERE w.subject <> 'canary'
            UNION ALL
            SELECT w.chat_id, f.to_subject, w.created_at FROM watches w JOIN c ON c.chat_id = w.chat_id JOIN follows f ON f.from_subject = w.subject)
          GROUP BY chat_id, subject)
        SELECT r.chat_id, h.subject, h.type, COUNT(*) AS n FROM r JOIN changes h ON h.subject = r.subject AND h.created_at >= MAX(r.since, ?4) AND h.created_at < ?2
        GROUP BY 1, 2, 3 ORDER BY 1, MIN(h.id)`)
      .bind(afterChat, end, limit + 1, start),
  ]);
  const all = rowsOf(chats).map((c) => ({ chatId: c.chat_id, addresses: c.n, changes: [] }));
  const byId = new Map(all.map((c) => [c.chatId, c]));
  for (const { chat_id: chatId, subject, type, n } of rowsOf(changes)) byId.get(chatId)?.changes.push({ subject, type, n });
  return { chats: all.slice(0, limit), more: all.length > limit };
}

export async function getMeta(db, keys) {
  const { results } = await db.prepare('SELECT k, v FROM meta WHERE k IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(keys)).all();
  return metaObject(results);
}

/** Sets meta keys (objects are stored as JSON), in one batch. */
export async function setMeta(db, entries) {
  const list = Object.entries(entries);
  if (list.length) await db.batch(list.map(([k, v]) => upsertMeta(db, k, v)));
}

/** Numbers for the admin's /stats: subjects by kind, chats, beta chats, watches, followed protocols (each once per chat),
 *  the outbox, all of meta, and how Watch is used: the requests that wait, the chats that follow an address, those that
 *  began at least a week ago and those without the weekly summary, and the counts of this week and the one before. */
export async function statsSnapshot(db, now) {
  const week = weekOf(now);
  const [kinds, chats, watches, outbox, controllers, meta, use, weeks] = await db.batch([
    db.prepare('SELECT kind, COUNT(*) AS n FROM subjects GROUP BY kind ORDER BY kind'),
    db.prepare('SELECT COUNT(*) AS chats, COALESCE(SUM(beta), 0) AS beta, COUNT(asked_no) AS asked FROM chats'),
    db.prepare(`SELECT COALESCE(SUM(source = ''), 0) AS n, COALESCE(SUM(subject = 'canary'), 0) AS canary,
      (SELECT COUNT(*) FROM (SELECT DISTINCT chat_id, source FROM watches WHERE source <> '')) AS follows FROM watches`),
    db.prepare('SELECT COUNT(*) AS n, MIN(created_at) AS oldest FROM outbox'),
    db.prepare('SELECT level, COUNT(*) AS n FROM controllers GROUP BY level ORDER BY level'),
    db.prepare('SELECT k, v FROM meta'),
    db
      .prepare(`SELECT COUNT(*) AS following, COALESCE(SUM(f.since <= ?1), 0) AS week, COALESCE(SUM(c.weekly = 0), 0) AS quiet
        FROM (SELECT chat_id, MIN(created_at) AS since FROM watches WHERE subject <> 'canary' GROUP BY chat_id) f LEFT JOIN chats c ON c.chat_id = f.chat_id`)
      .bind(now - 7 * DAY_MS),
    db.prepare('SELECT week, k, n FROM week_counts WHERE week >= ?1').bind(week - 1),
  ]);
  const counts = (w) => Object.fromEntries(rowsOf(weeks).filter((r) => r.week === w).map((r) => [r.k, r.n]));
  const { following = 0, week: kept = 0, quiet = 0 } = rowsOf(use)[0] ?? {};
  return {
    use: { waiting: rowsOf(chats)[0]?.asked ?? 0, following, kept, quiet, thisWeek: counts(week), lastWeek: counts(week - 1) },
    subjects: Object.fromEntries(rowsOf(kinds).map((r) => [r.kind, r.n])),
    chats: rowsOf(chats)[0]?.chats ?? 0,
    betaChats: rowsOf(chats)[0]?.beta ?? 0,
    watches: rowsOf(watches)[0]?.n ?? 0,
    canaryWatches: rowsOf(watches)[0]?.canary ?? 0,
    follows: rowsOf(watches)[0]?.follows ?? 0,
    outbox: rowsOf(outbox)[0]?.n ?? 0,
    outboxOldest: rowsOf(outbox)[0]?.oldest ?? null,
    controllers: Object.fromEntries(rowsOf(controllers).map((r) => [r.level, r.n])),
    meta: metaObject(rowsOf(meta)),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Retention (daily; D1 has no TTL)

/**
 * The daily clean-up, in one batch:
 * - outbox rows older than 24 h or with 5 or more attempts, and alerts that still had chats to reach after 24 h
 *   (their messages would be dropped as too old);
 * - follows edges from subjects nobody watches, then subjects with no watches and no inbound follows;
 * - controller rows that are not_identified or inferred and older than 7 days: re-queued as pending when a subject
 *   still names them as its authority, else deleted (verified rows stay);
 * - requests for access older than REQUEST_MAX_AGE_MS, then chat rows with no watches, no access, no request and no command
 *   for a day;
 * - changes no weekly summary can list any more;
 * - the subject counts in meta, recounted.
 */
export async function runRetention(db, now) {
  const oldController = "level IN ('not_identified', 'inferred') AND COALESCE(checked_at, 0) < ?1";
  await db.batch([
    db.prepare('DELETE FROM outbox WHERE created_at < ?1 OR attempts >= ?2').bind(now - OUTBOX_MAX_AGE_MS, OUTBOX_MAX_ATTEMPTS),
    db.prepare('DELETE FROM fanout WHERE created_at < ?1').bind(now - OUTBOX_MAX_AGE_MS),
    db.prepare('DELETE FROM follows WHERE from_subject NOT IN (SELECT subject FROM watches)'),
    db.prepare('DELETE FROM subjects WHERE address NOT IN (SELECT subject FROM watches) AND address NOT IN (SELECT to_subject FROM follows)'),
    db
      .prepare(`UPDATE controllers SET level = 'pending', attempts = 0, next_at = ?2
        WHERE ${oldController} AND address IN (SELECT authority FROM subjects WHERE authority IS NOT NULL)`)
      .bind(now - CONTROLLER_MAX_AGE_MS, now),
    db.prepare(`DELETE FROM controllers WHERE ${oldController}`).bind(now - CONTROLLER_MAX_AGE_MS),
    db.prepare('UPDATE chats SET asked_no = NULL, asked_at = NULL, asked_for = NULL WHERE asked_at < ?1').bind(now - REQUEST_MAX_AGE_MS),
    db.prepare('DELETE FROM chats WHERE beta = 0 AND asked_no IS NULL AND rl_minute < ?1 AND chat_id NOT IN (SELECT chat_id FROM watches)').bind(minuteOf(now) - 1440),
    db.prepare('DELETE FROM changes WHERE created_at < ?1').bind(now - CHANGE_MAX_AGE_MS),
    db.prepare("UPDATE meta SET v = (SELECT CAST(COUNT(*) AS TEXT) FROM subjects WHERE slice = 'head') WHERE k = 'count_head'"),
    db.prepare("UPDATE meta SET v = (SELECT CAST(COUNT(*) AS TEXT) FROM subjects WHERE slice = 'full') WHERE k = 'count_full'"),
    db.prepare("UPDATE meta SET v = (SELECT CAST(COUNT(*) AS TEXT) FROM subjects WHERE kind = 'wallet') WHERE k = 'count_wallets'"),
    upsertMeta(db, 'retention_day', String(dayOf(now))),
  ]);
}
