import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import * as store from '../src/store.mjs';
import { createD1 } from './helpers/d1-sqlite.mjs';
import { blockNetwork } from './helpers/fake-fetch.mjs';
import { createProtocols, listedMultisig } from './helpers/follow.mjs';
import { addr, addWatch, createChat, freshDb } from './helpers/world.mjs';

blockNetwork();

const NOW = Date.UTC(2026, 10, 20, 12, 0, 0);
const PROGRAM = addr('program-a');
const PROGRAM_B = addr('program-b');
const MINT = addr('mint-a');
const MULTISIG = addr('multisig-a');
const WALLET = addr('wallet-a');
const VAULT0 = addr('vault-0-of-multisig-a', 'pda');
const VAULT1 = addr('vault-1-of-multisig-a', 'pda');

const programRow = (authority = addr('upgrade-key')) => ({ kind: 'program', poll_address: addr('programdata-a', 'pda'), slice: 'head', fp: 'fp-program', slot: 100, authority });
const mintRow = () => ({ kind: 'mint', poll_address: MINT, slice: 'head', fp: 'fp-mint', slot: 90, authority: null });
const multisigRow = () => ({ kind: 'squads_v4', poll_address: MULTISIG, slice: 'full', fp: 'fp-ms', slot: 80, authority: null });
const walletRow = () => ({ kind: 'wallet', poll_address: WALLET, slice: 'head', fp: '-', slot: 70, authority: null });
const vaults = () => [VAULT0, VAULT1].map((address, i) => ({ address, level: 'verified', multisig: MULTISIG, vault_index: i }));

const meta = (db) => Object.fromEntries(db.peek('SELECT k, v FROM meta').map((r) => [r.k, r.v]));
const count = (db, table) => db.peek(`SELECT COUNT(*) AS n FROM ${table}`)[0].n;

const INDEXES = ['changes_subject', 'controllers_due', 'controllers_multisig', 'follows_to', 'outbox_due', 'subjects_authority', 'subjects_bucket', 'subjects_wallet_due', 'watches_subject'];
const indexes = (db) => db.peek("SELECT name FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY name").map((r) => r.name);
/** Runs statements in one batch, for a database at an older schema that today's functions would not write to. */
const exec = (db, ...rows) => db.batch(rows.map(([sql, ...params]) => db.prepare(sql).bind(...params)));

describe('migrations', () => {
  it('create every table on an empty database and record schema_version 5', async () => {
    const db = createD1();
    assert.equal(await store.migrate(db), true);
    const tables = db.peek("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").map((r) => r.name);
    assert.deepEqual(tables, ['changes', 'chats', 'controllers', 'fanout', 'follows', 'meta', 'outbox', 'subjects', 'watches', 'week_counts']);
    assert.deepEqual(indexes(db), INDEXES);
    assert.ok(db.peek('PRAGMA table_info(controllers)').some((c) => c.name === 'multisig_kind'));
    const m = meta(db);
    assert.equal(m.schema_version, '5');
    assert.equal(store.SCHEMA_VERSION, 5);
    assert.equal(m.lease, '0');
    assert.equal(m.open, '0');
    assert.equal(m.count_head, '0');
  });

  it('take a version 1 database to version 5 and keep every row, with its vaults marked as Squads v4', async () => {
    const db = createD1();
    assert.equal(await store.migrate(db, { to: 1 }), true);
    assert.equal(meta(db).schema_version, '1');
    const subject = (address, kind, slice, authority = null) => ['INSERT INTO subjects (address, kind, poll_address, slice, bucket, fp, slot, misses, authority, act_cursor, act_checked_at, created_at) VALUES (?1, ?2, ?1, ?3, 7, ?4, 90, 1, ?5, NULL, 3, ?6)', address, kind, slice, `fp-${kind}`, authority, NOW];
    await exec(
      db,
      subject(PROGRAM, 'program', 'head', VAULT0),
      subject(MINT, 'mint', 'head'),
      subject(MULTISIG, 'squads_v4', 'full'),
      subject(WALLET, 'wallet', 'head'),
      ['INSERT INTO controllers (address, level, multisig, vault_index, checked_at) VALUES (?1, ?2, ?3, ?4, ?5)', VAULT0, 'verified', MULTISIG, 0, NOW],
      ['INSERT INTO controllers (address, level, multisig, vault_index, checked_at) VALUES (?1, ?2, ?3, ?4, ?5)', VAULT1, 'verified', MULTISIG, 1, NOW],
      ['INSERT INTO controllers (address, level, related, checked_at) VALUES (?1, ?2, ?3, ?4)', addr('pending-pda', 'pda'), 'pending', '[]', NOW],
      ['INSERT INTO follows (from_subject, to_subject, role) VALUES (?1, ?2, ?3)', PROGRAM, MULTISIG, 'upgrade'],
      ['INSERT INTO watches (chat_id, subject, created_at) VALUES (?1, ?2, ?3)', 1, PROGRAM, NOW],
      ['INSERT INTO watches (chat_id, subject, created_at) VALUES (?1, ?2, ?3)', 2, MULTISIG, NOW],
    );
    await assert.rejects(exec(db, subject(addr('v3-ms'), 'squads_v3', 'full')), /CHECK constraint failed/, 'version 1 has no Squads v3 kind');
    const before = db.peek('SELECT * FROM subjects ORDER BY address');

    assert.equal(await store.migrate(db), true);
    assert.equal(meta(db).schema_version, '5');
    assert.deepEqual(db.peek('SELECT * FROM subjects ORDER BY address'), before, 'every subject row, column for column');
    assert.deepEqual(indexes(db), INDEXES);
    assert.deepEqual(db.peek('SELECT address, multisig_kind FROM controllers ORDER BY vault_index'), [
      { address: addr('pending-pda', 'pda'), multisig_kind: null },
      { address: VAULT0, multisig_kind: 'squads_v4' },
      { address: VAULT1, multisig_kind: 'squads_v4' },
    ]);
    assert.deepEqual((await store.vaultControllers(db, [VAULT0])).get(VAULT0), { multisig: MULTISIG, multisigKind: 'squads_v4', vaultIndex: 0, multisigFp: 'fp-squads_v4', followed: true });
    assert.deepEqual(await store.watchersOf(db, [MULTISIG]), [{ chatId: 1, subject: MULTISIG, via: PROGRAM, viaKind: 'program' }, { chatId: 2, subject: MULTISIG }]);
    const due = await store.beginTick(db, { now: NOW, buckets: [7] });
    assert.equal(due.stale, false);
    assert.equal(due.subjects.length, 4);

    await exec(db, subject(addr('v3-ms'), 'squads_v3', 'full'), subject(addr('coral-ms'), 'coral_multisig', 'full'), subject(addr('stake-pool'), 'stake_pool', 'full'));
    await assert.rejects(exec(db, subject(addr('realm'), 'spl_governance', 'full')), /CHECK constraint failed/);
    await assert.rejects(exec(db, ['UPDATE controllers SET multisig_kind = ?1 WHERE address = ?2', 'spl_governance', VAULT0]), /CHECK constraint failed/);
    assert.equal(await store.migrate(db), false, 'nothing to do the second time');
  });

  it('take a version 2 database to version 5 and keep every row; only then does it admit a stake pool', async () => {
    const db = createD1();
    assert.equal(await store.migrate(db, { to: 2 }), true);
    const subject = (address, kind, slice, authority = null) => ['INSERT INTO subjects (address, kind, poll_address, slice, bucket, fp, slot, misses, authority, act_cursor, act_checked_at, created_at) VALUES (?1, ?2, ?1, ?3, 9, ?4, 91, 1, ?5, NULL, 4, ?6)', address, kind, slice, `fp-${kind}`, authority, NOW];
    await exec(
      db,
      subject(PROGRAM, 'program', 'head', VAULT0),
      subject(MULTISIG, 'squads_v4', 'full'),
      subject(addr('v3-ms'), 'squads_v3', 'full'),
      subject(addr('coral-ms'), 'coral_multisig', 'full'),
      subject(WALLET, 'wallet', 'head'),
      ['INSERT INTO controllers (address, level, multisig, vault_index, checked_at, multisig_kind) VALUES (?1, ?2, ?3, ?4, ?5, ?6)', VAULT0, 'verified', MULTISIG, 0, NOW, 'squads_v4'],
      ['INSERT INTO follows (from_subject, to_subject, role) VALUES (?1, ?2, ?3)', PROGRAM, MULTISIG, 'upgrade'],
      ['INSERT INTO watches (chat_id, subject, created_at) VALUES (?1, ?2, ?3)', 1, PROGRAM, NOW],
    );
    await assert.rejects(exec(db, subject(addr('stake-pool'), 'stake_pool', 'full')), /CHECK constraint failed/, 'version 2 has no stake pool kind');
    const tables = () => ['subjects', 'controllers', 'follows'].map((t) => db.peek(`SELECT * FROM ${t} ORDER BY 1`));
    const before = tables();

    assert.equal((await store.beginTick(db, { now: NOW, buckets: [9] })).stale, true);
    assert.equal(await store.migrate(db), true);
    assert.equal(meta(db).schema_version, '5');
    assert.deepEqual(tables(), before, 'every row, column for column');
    assert.deepEqual(db.peek('SELECT * FROM watches'), [{ chat_id: 1, subject: PROGRAM, source: '', created_at: NOW }]);
    assert.deepEqual(indexes(db), INDEXES);
    assert.deepEqual(db.peek("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'subjects%'").map((r) => r.name), ['subjects'], 'no copy is left behind');
    await exec(db, subject(addr('stake-pool'), 'stake_pool', 'full'));
    assert.equal((await store.beginTick(db, { now: NOW + 60000, buckets: [9] })).subjects.length, 6);
    assert.equal(await store.migrate(db), false);
  });

  it('take a version 3 database to version 5 and keep every row as a watch of the chat itself', async () => {
    const db = createD1();
    assert.equal(await store.migrate(db, { to: 3 }), true);
    const rows = [
      [1, PROGRAM, NOW],
      [1, 'canary', NOW + 1],
      [2, PROGRAM, NOW + 2],
      [-1001, WALLET, NOW + 3],
    ];
    const subject = (address, kind) => ["INSERT INTO subjects (address, kind, poll_address, slice, bucket, fp, created_at) VALUES (?1, ?2, ?1, 'head', 3, 'fp', ?3)", address, kind, NOW];
    await exec(db, subject(PROGRAM, 'program'), subject(WALLET, 'wallet'), ...rows.map((r) => ['INSERT INTO watches (chat_id, subject, created_at) VALUES (?1, ?2, ?3)', ...r]));
    await assert.rejects(store.commandContext(db, { chatId: 1, type: 'private', now: NOW }), (e) => store.isSchemaBehind(e), 'a command that comes before the tick finds no source column');

    const ctx = await store.withSchema(db, () => store.commandContext(db, { chatId: 1, type: 'private', now: NOW }));
    assert.deepEqual([ctx.count, ctx.watchCount, ctx.meta.schema_version], [1, 1, '5'], 'the failed batch left nothing, so the command counts once');
    assert.deepEqual(
      db.peek('SELECT chat_id, subject, source, created_at FROM watches ORDER BY created_at'),
      rows.map(([chat_id, s, created_at]) => ({ chat_id, subject: s, source: '', created_at })),
    );
    assert.deepEqual(indexes(db), INDEXES);
    assert.deepEqual(db.peek("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'watches%'").map((r) => r.name), ['watches'], 'no copy is left behind');
    // One address can now have a row of its own for each reason; the old key would refuse the second one.
    await exec(db, ["INSERT INTO watches (chat_id, subject, source, created_at) VALUES (1, ?1, 'proto-a', ?2)", PROGRAM, NOW]);
    assert.deepEqual(await store.removeWatch(db, 1, PROGRAM), { removed: true, sources: ['proto-a'] });
    assert.equal(await store.migrate(db), false);
  });

  it('take a version 4 database to version 5: a chat keeps its access, has no request, and gets the weekly summary', async () => {
    const db = createD1();
    await store.migrate(db, { to: 4 });
    await exec(db, ["INSERT INTO chats (chat_id, type, beta, created_at) VALUES (1, 'private', 1, ?1)", NOW]);
    assert.equal(await store.migrate(db), true);
    const ctx = await store.commandContext(db, { chatId: 1, type: 'private', now: NOW });
    assert.deepEqual(ctx.chat, { beta: 1, add_day: 0, add_count: 0, asked_no: null, asked_at: null, asked_for: null, weekly: 1 });
    assert.equal(meta(db).asked_seq, '0');
  });

  it('let a second invocation lose the race quietly: the version read after a failed batch decides', async () => {
    let version = '1';
    const first = (v) => ({ first: async () => v(), bind: () => first(v) });
    const racing = (failWith) => ({
      prepare: () => ({ ...first(() => version) }),
      batch: async () => {
        version = failWith.version;
        throw new Error(failWith.message);
      },
    });
    assert.equal(await store.migrate(racing({ version: String(store.SCHEMA_VERSION), message: 'D1_ERROR: duplicate column name: multisig_kind' })), false);
    version = '1';
    await assert.rejects(store.migrate(racing({ version: '1', message: 'D1_ERROR: disk I/O error' })), /disk I\/O error/);
  });

  it('do nothing the second time, and keep the data', async () => {
    const db = await freshDb();
    await addWatch(db, 1, PROGRAM, { now: NOW, row: programRow() });
    assert.equal(await store.migrate(db), false);
    assert.equal(count(db, 'subjects'), 1);
  });

  it('run on "no such table" through withSchema, then retry the query', async () => {
    const db = createD1();
    const r = await store.withSchema(db, () => store.beginTick(db, { now: NOW, buckets: [0] }));
    assert.equal(r.leased, true);
    assert.equal(r.stale, false);
  });

  it('report a stale schema_version', async () => {
    const db = createD1();
    await store.migrate(db, { to: 1 });
    await store.enqueue(db, [{ chatId: 1, text: 'waiting' }], NOW);
    const r = await store.beginTick(db, { now: NOW, buckets: [] });
    assert.deepEqual([r.leased, r.stale, r.outboxDue], [true, true, []], 'it claims no message: the tick migrates and sends nothing');
    assert.equal(await store.migrate(db), true);
    assert.equal(meta(db).schema_version, '5');
    const next = await store.beginTick(db, { now: NOW + 60000, buckets: [] });
    assert.deepEqual([next.stale, next.outboxDue.map((m) => m.text)], [false, ['waiting']]);
  });
});

describe('tick lease', () => {
  it('is taken once per lease period; an overlapping tick loses it', async () => {
    const db = await freshDb();
    const first = await store.beginTick(db, { now: NOW, buckets: [] });
    const overlap = await store.beginTick(db, { now: NOW + 30000, buckets: [] });
    const next = await store.beginTick(db, { now: NOW + 60000, buckets: [] });
    assert.deepEqual([first.leased, overlap.leased, next.leased], [true, false, true]);
    assert.equal(store.lastTickFrom(next.meta), NOW + 60000);
  });

  it('costs one D1 call and one row written on an idle tick', async () => {
    const db = await freshDb();
    const calls = db.calls;
    const written = db.rowsWritten;
    const r = await store.beginTick(db, { now: NOW, buckets: [0, 1] });
    await store.commitTick(db, { now: NOW });
    assert.equal(r.leased, true);
    assert.equal(db.calls - calls, 1);
    assert.equal(db.rowsWritten - written, 1);
  });

  it('loads only the subjects of the given buckets', async () => {
    const db = await freshDb();
    await addWatch(db, 1, PROGRAM, { now: NOW, row: { ...programRow(), bucket: 3 } });
    await addWatch(db, 1, MINT, { now: NOW, row: { ...mintRow(), bucket: 7 } });
    const r = await store.beginTick(db, { now: NOW, buckets: [3, 35] });
    assert.deepEqual(r.subjects.map((s) => s.address), [PROGRAM]);
    assert.equal(r.subjects[0].fp, 'fp-program');
  });

  it('given the minute instead, loads the buckets due with the stride in meta.stride (1 when unset), in the same call', async () => {
    const db = await freshDb();
    const rows = [3, 7, 11, 40, -1].map((bucket, i) => [addr(`stride-subject-${i}`), bucket]);
    for (const [a, bucket] of rows) await addWatch(db, 1, a, { now: NOW, row: { ...walletRow(), poll_address: a, bucket } });
    const due = async (minute, at) => (await store.beginTick(db, { now: at, minute })).subjects.map((s) => s.bucket).sort((x, y) => x - y);
    assert.deepEqual(await due(5, NOW), [3, 7, 11, 40], 'stride 1 reads every bucket, never -1');
    await store.setMeta(db, { stride: '4' });
    const calls = db.calls;
    assert.deepEqual(await due(7, NOW + 60000), [3, 7, 11], 'buckets 3, 7, 11, ... at minute 7');
    assert.equal(db.calls - calls, 1);
    assert.deepEqual(await due(8, NOW + 120000), [40], 'buckets 0, 4, 8, ... at minute 8');
    await store.setMeta(db, { stride: '64' });
    assert.deepEqual(await due(64 * 100 + 40, NOW + 180000), [40]);
    await store.setMeta(db, { stride: 'junk' });
    assert.deepEqual(await due(1, NOW + 240000), [3, 7, 11, 40]);
  });
});

describe('credits and vault lookups', () => {
  it('adds Helius credits to today\'s count and starts over on a new UTC day', async () => {
    const db = await freshDb();
    await store.commitTick(db, { credits: 3, now: NOW });
    await store.recordCredits(db, 2, NOW + 1000);
    assert.equal(meta(db).rpc_credits, '5');
    assert.equal(meta(db).rpc_day, String(store.dayOf(NOW)));
    await store.recordCredits(db, 4, NOW + 86400000);
    assert.equal(meta(db).rpc_credits, '4');
    assert.equal(meta(db).rpc_day, String(store.dayOf(NOW) + 1));
    const calls = db.calls;
    await store.recordCredits(db, 0, NOW);
    assert.equal(db.calls, calls, 'nothing to count, no call');
  });

  it('finds verified vaults with their multisig fingerprint, and programs whose authority is a vault', async () => {
    const db = await freshDb();
    await addWatch(db, 1, MULTISIG, { now: NOW, row: multisigRow(), controllers: vaults() });
    await addWatch(db, 1, PROGRAM, { now: NOW, row: programRow(VAULT1) });
    const found = await store.vaultControllers(db, [VAULT0, VAULT1, addr('not-a-vault', 'pda'), null]);
    assert.deepEqual([...found.entries()].sort((x, y) => x[1].vaultIndex - y[1].vaultIndex), [
      [VAULT0, { multisig: MULTISIG, multisigKind: 'squads_v4', vaultIndex: 0, multisigFp: 'fp-ms', followed: true }],
      [VAULT1, { multisig: MULTISIG, multisigKind: 'squads_v4', vaultIndex: 1, multisigFp: 'fp-ms', followed: true }],
    ]);
    assert.deepEqual(await store.programsWithAuthority(db, [VAULT0, VAULT1]), [{ program: PROGRAM, authority: VAULT1 }]);
    const calls = db.calls;
    assert.equal((await store.vaultControllers(db, [])).size, 0);
    assert.deepEqual(await store.programsWithAuthority(db, []), []);
    assert.equal(db.calls, calls);
  });
});

describe('watches', () => {
  let db;
  beforeEach(async () => {
    db = await freshDb();
  });

  it('add a subject once, with a random bucket, and keep its fingerprint when another chat adds it', async () => {
    assert.deepEqual(await addWatch(db, 1, PROGRAM, { now: NOW, row: programRow() }), { added: true, gone: false });
    assert.deepEqual(await addWatch(db, 2, PROGRAM, { now: NOW + 1, row: { ...programRow(), fp: 'newer', slot: 200 } }), { added: true, gone: false });
    assert.deepEqual(await addWatch(db, 2, PROGRAM, { now: NOW + 2, row: programRow() }), { added: false, gone: false });
    const [s] = db.peek('SELECT * FROM subjects');
    assert.equal(s.fp, 'fp-program');
    assert.equal(s.slot, 100);
    assert.ok(s.bucket >= 0 && s.bucket < 64);
    assert.equal(count(db, 'watches'), 2);
    assert.equal(meta(db).count_head, '1');
  });

  it('keep the subject counts in meta as subjects come and go', async () => {
    await addWatch(db, 1, PROGRAM, { now: NOW, row: programRow() });
    await addWatch(db, 1, MULTISIG, { now: NOW, row: multisigRow() });
    await addWatch(db, 1, WALLET, { now: NOW, row: walletRow() });
    await addWatch(db, 2, WALLET, { now: NOW, row: walletRow() });
    assert.deepEqual([meta(db).count_head, meta(db).count_full, meta(db).count_wallets], ['2', '1', '1']);
    await store.removeWatch(db, 1, WALLET);
    assert.equal(meta(db).count_wallets, '1', 'chat 2 still watches the wallet');
    await store.removeWatch(db, 2, WALLET);
    assert.deepEqual([meta(db).count_head, meta(db).count_wallets], ['1', '0']);
    await store.deleteChat(db, 1);
    assert.deepEqual([meta(db).count_head, meta(db).count_full, meta(db).count_wallets], ['0', '0', '0']);
    assert.equal(count(db, 'subjects'), 0);
  });

  it('unwatch is idempotent and drops a subject nobody watches', async () => {
    await addWatch(db, 1, PROGRAM, { now: NOW, row: programRow() });
    assert.deepEqual(await store.removeWatch(db, 1, PROGRAM), { removed: true, sources: [] });
    assert.deepEqual(await store.removeWatch(db, 1, PROGRAM), { removed: false, sources: [] });
    assert.equal(count(db, 'subjects'), 0);
  });

  it('adds no watch without a row of an address nobody follows: nothing would read it', async () => {
    assert.deepEqual(await addWatch(db, 1, PROGRAM, { now: NOW, countAttempt: false }), { added: false, gone: false });
    assert.equal(count(db, 'watches'), 0);
    await addWatch(db, 2, PROGRAM, { now: NOW, row: programRow() });
    assert.deepEqual(await addWatch(db, 1, PROGRAM, { now: NOW, countAttempt: false }), { added: true, gone: false });
  });

  it('adds nothing for a chat whose data a /stop or a kick deleted while the chain was read', async () => {
    assert.deepEqual(await store.addWatch(db, 1, PROGRAM, { now: NOW, row: programRow() }), { added: false, gone: true });
    assert.deepEqual(await store.addWatch(db, 1, 'canary', { now: NOW, countAttempt: false }), { added: false, gone: true });
    assert.deepEqual([count(db, 'chats'), count(db, 'watches')], [0, 0]);
  });

  it('stores what an address holds now when it was followed as a plain account before, and keeps a program that a lagging node does not find', async () => {
    const plain = { ...walletRow(), poll_address: PROGRAM };
    await addWatch(db, 1, PROGRAM, { now: NOW, row: plain });
    assert.deepEqual([meta(db).count_head, meta(db).count_wallets], ['1', '1']);
    for (const row of [programRow(), plain]) {
      await addWatch(db, 2, PROGRAM, { now: NOW, row });
      assert.deepEqual(db.peek('SELECT kind, poll_address, fp, slot, authority FROM subjects'), [{ kind: 'program', poll_address: programRow().poll_address, fp: 'fp-program', slot: 100, authority: addr('upgrade-key') }]);
      assert.deepEqual([meta(db).count_head, meta(db).count_wallets], ['1', '0']);
    }
    const pool = addr('stake-pool');
    await addWatch(db, 1, pool, { now: NOW, row: { ...walletRow(), poll_address: pool } });
    await addWatch(db, 2, pool, { now: NOW, row: { kind: 'stake_pool', poll_address: pool, slice: 'full', fp: 'fp-pool', slot: 100, authority: null } });
    assert.deepEqual([meta(db).count_head, meta(db).count_full, meta(db).count_wallets], ['1', '1', '0']);
  });

  it('the canary is a watch without a subjects row', async () => {
    await addWatch(db, 1, 'canary', { now: NOW, countAttempt: false });
    assert.equal(count(db, 'subjects'), 0);
    const ctx = await store.commandContext(db, { chatId: 1, type: 'private', now: NOW });
    assert.deepEqual(ctx.rows, [{ subject: 'canary', source: '', kind: null }]);
    assert.equal(ctx.watchCount, 0, 'the canary does not count against the per-chat limit');
    assert.deepEqual(await store.watchersOf(db, ['canary']), [{ chatId: 1, subject: 'canary' }]);
  });

  it('/stop deletes the chat row, its watches, its outbox and subjects nobody else needs', async () => {
    await addWatch(db, 1, PROGRAM, { now: NOW, row: programRow() });
    await addWatch(db, 1, MINT, { now: NOW, row: mintRow() });
    await addWatch(db, 2, MINT, { now: NOW, row: mintRow() });
    await store.enqueue(db, [{ chatId: 1, text: 'a' }, { chatId: 2, text: 'b' }], NOW);
    await store.removeWatch(db, 1, 'all');
    assert.deepEqual(db.peek('SELECT chat_id FROM chats'), [{ chat_id: 2 }]);
    assert.deepEqual(db.peek('SELECT address FROM subjects'), [{ address: MINT }]);
    assert.deepEqual(db.peek('SELECT chat_id FROM outbox'), [{ chat_id: 2 }]);
    assert.deepEqual(db.peek('SELECT chat_id, subject FROM watches'), [{ chat_id: 2, subject: MINT }]);
  });

  it('list a chat\'s watches in order, with the subjects followed through them', async () => {
    await addWatch(db, 1, MULTISIG, { now: NOW, row: multisigRow(), controllers: vaults() });
    await addWatch(db, 2, PROGRAM, { now: NOW + 1, row: programRow(VAULT1) });
    await addWatch(db, 2, 'canary', { now: NOW + 2, countAttempt: false });
    const list = await store.listWatches(db, 2);
    assert.deepEqual(list.watches.map((w) => [w.subject, w.kind ?? null]), [[PROGRAM, 'program'], ['canary', null]]);
    assert.deepEqual(list.followed.map((f) => [f.subject, f.via, f.kind]), [[MULTISIG, PROGRAM, 'squads_v4']]);
  });
});

describe('follows and fan-out', () => {
  let db;
  beforeEach(async () => {
    db = await freshDb();
  });

  it('a multisig watched after the program links the program whose authority is one of its vaults', async () => {
    await addWatch(db, 10, PROGRAM, { now: NOW, row: programRow(VAULT0) });
    await addWatch(db, 11, PROGRAM_B, { now: NOW, row: { ...programRow(addr('other-key')), poll_address: addr('programdata-b', 'pda') } });
    await addWatch(db, 20, MULTISIG, { now: NOW, row: multisigRow(), controllers: vaults() });
    assert.deepEqual(db.peek('SELECT from_subject, to_subject, role FROM follows'), [{ from_subject: PROGRAM, to_subject: MULTISIG, role: 'upgrade' }]);
    const watchers = await store.watchersOf(db, [MULTISIG]);
    assert.deepEqual(
      watchers.sort((a, b) => a.chatId - b.chatId),
      [
        { chatId: 10, subject: MULTISIG, via: PROGRAM, viaKind: 'program' },
        { chatId: 20, subject: MULTISIG },
      ],
    );
  });

  it('a program watched after the multisig is linked to it too', async () => {
    await addWatch(db, 20, MULTISIG, { now: NOW, row: multisigRow(), controllers: vaults() });
    await addWatch(db, 10, PROGRAM, { now: NOW, row: programRow(VAULT1) });
    assert.deepEqual(db.peek('SELECT from_subject, to_subject FROM follows'), [{ from_subject: PROGRAM, to_subject: MULTISIG }]);
  });

  it('links programs to a Squads v3 multisig through its authorities and to a Coral multisig through its signer, in both orders', async () => {
    const V3 = addr('v3-multisig', 'pda');
    const AUTH1 = addr('v3-authority-1', 'pda');
    const CORAL = addr('coral-multisig');
    const SIGNER = addr('coral-signer', 'pda');
    const v3Row = { kind: 'squads_v3', poll_address: V3, slice: 'full', fp: 'fp-v3', slot: 80, authority: null };
    const coralRow = { kind: 'coral_multisig', poll_address: CORAL, slice: 'full', fp: 'fp-coral', slot: 81, authority: null };
    // Authority 0 of a Squads v3 multisig is the multisig's own address.
    const v3Controllers = [V3, AUTH1].map((address, i) => ({ address, level: 'verified', multisig: V3, multisig_kind: 'squads_v3', vault_index: i }));
    const coralControllers = [{ address: SIGNER, level: 'verified', multisig: CORAL, multisig_kind: 'coral_multisig', vault_index: null }];
    await addWatch(db, 10, PROGRAM, { now: NOW, row: programRow(AUTH1) });
    await addWatch(db, 20, V3, { now: NOW, row: v3Row, controllers: v3Controllers });
    await addWatch(db, 20, CORAL, { now: NOW, row: coralRow, controllers: coralControllers });
    await addWatch(db, 11, PROGRAM_B, { now: NOW, row: { ...programRow(SIGNER), poll_address: addr('programdata-b', 'pda') } });
    const edges = db.peek('SELECT from_subject, to_subject, role FROM follows').sort((a, b) => a.to_subject.localeCompare(b.to_subject));
    assert.deepEqual(edges, [{ from_subject: PROGRAM, to_subject: V3, role: 'upgrade' }, { from_subject: PROGRAM_B, to_subject: CORAL, role: 'upgrade' }].sort((a, b) => a.to_subject.localeCompare(b.to_subject)));
    const found = await store.vaultControllers(db, [V3, AUTH1, SIGNER]);
    assert.deepEqual(found.get(V3), { multisig: V3, multisigKind: 'squads_v3', vaultIndex: 0, multisigFp: 'fp-v3', followed: true });
    assert.deepEqual(found.get(AUTH1), { multisig: V3, multisigKind: 'squads_v3', vaultIndex: 1, multisigFp: 'fp-v3', followed: true });
    assert.deepEqual(found.get(SIGNER), { multisig: CORAL, multisigKind: 'coral_multisig', vaultIndex: null, multisigFp: 'fp-coral', followed: true });
    assert.deepEqual(await store.watchersOf(db, [CORAL]), [{ chatId: 11, subject: CORAL, via: PROGRAM_B, viaKind: 'program' }, { chatId: 20, subject: CORAL }]);
    assert.equal(meta(db).count_full, '2', 'both are read with the full slice');
    assert.deepEqual(await store.programsWithAuthority(db, [V3, AUTH1]), [{ program: PROGRAM, authority: AUTH1 }]);
  });

  it('a vault row written without multisig_kind after the migration (version 1 code during a deploy) still belongs to its Squads v4 multisig', async () => {
    await addWatch(db, 20, MULTISIG, { now: NOW, row: multisigRow() });
    // The INSERT version 1 wrote: no multisig_kind column.
    await exec(db, ['INSERT INTO controllers (address, level, multisig, vault_index, checked_at) VALUES (?1, ?2, ?3, ?4, ?5)', VAULT0, 'verified', MULTISIG, 0, NOW]);
    assert.deepEqual(db.peek('SELECT multisig_kind FROM controllers WHERE address = ?1', VAULT0), [{ multisig_kind: null }]);
    assert.deepEqual((await store.vaultControllers(db, [VAULT0])).get(VAULT0), { multisig: MULTISIG, multisigKind: 'squads_v4', vaultIndex: 0, multisigFp: 'fp-ms', followed: true });
    await addWatch(db, 10, PROGRAM, { now: NOW, row: programRow(VAULT0) });
    assert.deepEqual(db.peek('SELECT from_subject, to_subject, role FROM follows'), [{ from_subject: PROGRAM, to_subject: MULTISIG, role: 'upgrade' }]);
  });

  it('no link to a multisig nobody watches, even with its vault rows kept', async () => {
    await addWatch(db, 20, MULTISIG, { now: NOW, row: multisigRow(), controllers: vaults() });
    assert.equal((await store.vaultControllers(db, [VAULT0])).get(VAULT0).followed, true);
    await store.removeWatch(db, 20, MULTISIG);
    assert.equal(count(db, 'controllers'), 2, 'verified vault rows stay');
    assert.deepEqual((await store.vaultControllers(db, [VAULT0])).get(VAULT0), { multisig: MULTISIG, multisigKind: 'squads_v4', vaultIndex: 0, multisigFp: null, followed: false });
    await addWatch(db, 10, PROGRAM, { now: NOW, row: programRow(VAULT0) });
    assert.equal(count(db, 'follows'), 0);
  });

  it('pages the chats to tell by chat id, with what is left after a page, and can leave out later watches', async () => {
    await addWatch(db, 10, PROGRAM, { now: NOW, row: programRow(VAULT0) });
    for (const chat of [-1003, 5, 20, 30]) await addWatch(db, chat, MULTISIG, { now: NOW, row: multisigRow(), controllers: vaults() });
    await addWatch(db, 40, MULTISIG, { now: NOW + 60000 });
    const first = await store.watchersPage(db, [MULTISIG], { limit: 3 });
    assert.deepEqual(first.watchers.map((w) => w.chatId), [-1003, 5, 10]);
    assert.deepEqual(first.watchers[2], { chatId: 10, subject: MULTISIG, via: PROGRAM, viaKind: 'program' });
    assert.deepEqual([first.lastChat, first.more], [10, true]);
    const rest = await store.watchersPage(db, [MULTISIG], { afterChat: first.lastChat, limit: 3, createdBefore: NOW });
    assert.deepEqual(rest.watchers.map((w) => w.chatId), [20, 30], 'chat 40 started watching after the change');
    assert.deepEqual([rest.lastChat, rest.more], [30, false]);
    assert.equal((await store.watchersOf(db, [MULTISIG])).length, 6, 'watchersOf is the whole list');
  });

  it('a direct watch wins over a follows edge for the same chat', async () => {
    await addWatch(db, 10, PROGRAM, { now: NOW, row: programRow(VAULT0) });
    await addWatch(db, 10, MULTISIG, { now: NOW, row: multisigRow(), controllers: vaults() });
    assert.deepEqual(await store.watchersOf(db, [MULTISIG]), [{ chatId: 10, subject: MULTISIG }]);
  });

  it('a followed multisig stays a subject while the program is watched, and goes with it', async () => {
    await addWatch(db, 10, PROGRAM, { now: NOW, row: programRow(VAULT0) });
    await addWatch(db, 20, MULTISIG, { now: NOW, row: multisigRow(), controllers: vaults() });
    await store.removeWatch(db, 20, MULTISIG);
    assert.deepEqual(db.peek('SELECT address FROM subjects ORDER BY address').map((r) => r.address).sort(), [PROGRAM, MULTISIG].sort());
    await store.removeWatch(db, 10, PROGRAM);
    assert.equal(count(db, 'follows'), 0);
    await store.runRetention(db, NOW);
    assert.equal(count(db, 'subjects'), 0);
  });

  it('commitTick replaces a follows edge when the authority moves', async () => {
    await addWatch(db, 10, PROGRAM, { now: NOW, row: programRow(VAULT0) });
    await addWatch(db, 20, MULTISIG, { now: NOW, row: multisigRow(), controllers: vaults() });
    await store.commitTick(db, { now: NOW, subjectUpdates: [{ address: PROGRAM, authority: addr('new-key'), fp: 'fp2', slot: 300, follows: [{ role: 'upgrade', to: null }] }] });
    assert.equal(count(db, 'follows'), 0);
    assert.deepEqual(db.peek('SELECT authority, fp, slot FROM subjects WHERE address = ?1', PROGRAM), [{ authority: addr('new-key'), fp: 'fp2', slot: 300 }]);
    await store.commitTick(db, { now: NOW, subjectUpdates: [{ address: PROGRAM, authority: VAULT1, follows: [{ role: 'upgrade', to: MULTISIG }] }] });
    assert.deepEqual(db.peek('SELECT from_subject, to_subject, role FROM follows'), [{ from_subject: PROGRAM, to_subject: MULTISIG, role: 'upgrade' }]);
  });

  it('a /watch whose read is older than the stored state links nothing by it: the tick that stored the state has set its edges', async () => {
    await addWatch(db, 20, MULTISIG, { now: NOW, row: multisigRow(), controllers: vaults() });
    const pool = addr('stake-pool');
    const poolRow = (slot) => ({ kind: 'stake_pool', poll_address: pool, slice: 'full', fp: 'fp-pool', slot, authority: null });
    const manager = [{ from: pool, to: MULTISIG, role: 'manager' }];
    await addWatch(db, 10, PROGRAM, { now: NOW, row: { ...programRow(addr('new-key')), slot: 300 } });
    await addWatch(db, 10, pool, { now: NOW, row: poolRow(300) });
    await addWatch(db, 11, PROGRAM, { now: NOW, row: { ...programRow(VAULT0), slot: 299 } });
    await addWatch(db, 11, pool, { now: NOW, row: poolRow(299), follows: manager });
    assert.equal(count(db, 'follows'), 0);
    await addWatch(db, 12, PROGRAM, { now: NOW, row: { ...programRow(VAULT0), slot: 300 } });
    await addWatch(db, 12, pool, { now: NOW, row: poolRow(300), follows: manager });
    assert.equal(count(db, 'follows'), 2, 'a read that is not older does');
  });

  it('keeps one edge per role: a mint whose two authorities are vaults of one multisig keeps the other when one changes', async () => {
    await addWatch(db, 20, MULTISIG, { now: NOW, row: multisigRow(), controllers: vaults() });
    await addWatch(db, 10, MINT, { now: NOW, row: mintRow(), follows: ['mint', 'freeze'].map((role) => ({ from: MINT, to: MULTISIG, role })) });
    assert.deepEqual(db.peek('SELECT role FROM follows ORDER BY role').map((r) => r.role), ['freeze', 'mint']);
    await store.commitTick(db, { now: NOW, subjectUpdates: [{ address: MINT, fp: 'fp-mint-2', follows: [{ role: 'mint', to: null }] }] });
    assert.deepEqual(db.peek('SELECT from_subject, to_subject, role FROM follows'), [{ from_subject: MINT, to_subject: MULTISIG, role: 'freeze' }]);
    assert.deepEqual(await store.watchersOf(db, [MULTISIG]), [{ chatId: 10, subject: MULTISIG, via: MINT, viaKind: 'mint' }, { chatId: 20, subject: MULTISIG }]);
  });

  it('names a stake pool as what a chat follows a multisig through, for each of its three roles, and lists the multisig under /list', async () => {
    const pool = addr('stake-pool');
    await addWatch(db, 20, MULTISIG, { now: NOW, row: multisigRow(), controllers: vaults() });
    for (const role of ['manager', 'staker', 'stake_deposit']) {
      await addWatch(db, 10, pool, { now: NOW, row: { kind: 'stake_pool', poll_address: pool, slice: 'full', fp: 'fp-pool', slot: 5, authority: null }, follows: [{ from: pool, to: MULTISIG, role }] });
      assert.deepEqual((await store.watchersOf(db, [MULTISIG]))[0], { chatId: 10, subject: MULTISIG, via: pool, viaKind: 'stake_pool' }, role);
      assert.deepEqual((await store.listWatches(db, 10)).followed.map((f) => [f.subject, f.via]), [[MULTISIG, pool]]);
      await store.removeWatch(db, 10, pool);
      assert.equal(count(db, 'follows'), 0);
    }
    assert.equal(meta(db).count_full, '1', 'the multisig alone is left');
  });
});

describe('commitTick', () => {
  it('writes fingerprints, outbox rows, controllers and meta in one batch', async () => {
    const db = await freshDb();
    await addWatch(db, 1, PROGRAM, { now: NOW, row: programRow() });
    const calls = db.calls;
    await store.commitTick(db, {
      now: NOW,
      subjectUpdates: [{ address: PROGRAM, fp: 'fp-new', slot: 500, misses: 0 }],
      outboxRows: [{ chatId: 1, text: 'changed' }],
      controllerUpdates: [{ address: addr('some-pda', 'pda'), level: 'pending', related: [PROGRAM] }],
      meta: { max_slot: 500, canary: { status: 'alive' } },
    });
    assert.equal(db.calls - calls, 1);
    assert.equal(db.peek('SELECT fp FROM subjects')[0].fp, 'fp-new');
    assert.deepEqual(db.peek('SELECT chat_id, text, silent FROM outbox'), [{ chat_id: 1, text: 'changed', silent: 0 }]);
    assert.equal(db.peek('SELECT level, related FROM controllers')[0].related, JSON.stringify([PROGRAM]));
    assert.equal(meta(db).max_slot, '500');
    assert.deepEqual(JSON.parse(meta(db).canary), { status: 'alive' });
  });

  it('is atomic: a failing statement rolls back the fingerprint and the outbox together', async () => {
    const db = await freshDb();
    await addWatch(db, 1, PROGRAM, { now: NOW, row: programRow() });
    await addWatch(db, 1, MINT, { now: NOW, row: mintRow() });
    await assert.rejects(
      store.commitTick(db, {
        now: NOW,
        subjectUpdates: [{ address: PROGRAM, fp: 'fp-new', slot: 500 }, { address: MINT, kind: 'not-a-kind' }],
        outboxRows: [{ chatId: 1, text: 'changed' }],
      }),
      /D1_ERROR: CHECK constraint failed/,
    );
    assert.equal(db.peek('SELECT fp FROM subjects WHERE address = ?1', PROGRAM)[0].fp, 'fp-program');
    assert.equal(count(db, 'outbox'), 0);

    db.failOn = (sql) => sql.startsWith('INSERT INTO outbox');
    await assert.rejects(store.commitTick(db, { now: NOW, subjectUpdates: [{ address: PROGRAM, fp: 'fp-new' }], outboxRows: [{ chatId: 1, text: 'x' }] }), /injected/);
    assert.equal(db.peek('SELECT fp FROM subjects WHERE address = ?1', PROGRAM)[0].fp, 'fp-program');
  });

  it('never turns a verified controller back into another level', async () => {
    const db = await freshDb();
    await store.commitTick(db, { now: NOW, controllerUpdates: vaults() });
    await store.commitTick(db, { now: NOW, controllerUpdates: [{ address: VAULT0, level: 'pending' }] });
    assert.equal(db.peek('SELECT level FROM controllers WHERE address = ?1', VAULT0)[0].level, 'verified');
  });

  it('spends no call when there is nothing to write', async () => {
    const db = await freshDb();
    const calls = db.calls;
    assert.deepEqual(await store.commitTick(db, { now: NOW }), { statements: 0, outbox: [] });
    assert.equal(db.calls, calls);
  });
});

describe('outbox', () => {
  it('gives the oldest due row of each chat, oldest first, so a chat never gets two in a tick', async () => {
    const db = await freshDb();
    await store.enqueue(db, [{ chatId: 1, text: '1a' }, { chatId: 1, text: '1b' }, { chatId: 2, text: '2a' }, { chatId: 3, text: '3a', notBefore: NOW + 60000 }], NOW);
    const { outboxDue } = await store.beginTick(db, { now: NOW, buckets: [] });
    assert.deepEqual(outboxDue.map((r) => r.text), ['1a', '2a']);
  });

  it('claims the rows a tick will send, so an overlapping tick does not send them again, until acknowledged or released', async () => {
    const db = await freshDb();
    await store.enqueue(db, [{ chatId: 1, text: '1a' }, { chatId: 2, text: '2a' }], NOW);
    const a = await store.beginTick(db, { now: NOW, buckets: [] });
    assert.deepEqual(a.outboxDue.map((r) => r.text), ['1a', '2a']);
    assert.deepEqual(db.peek('SELECT not_before FROM outbox ORDER BY id').map((r) => r.not_before), [NOW + store.CLAIM_MS, NOW + store.CLAIM_MS]);
    // The next minute's tick takes the expired lease while the first one is still sending.
    const b = await store.beginTick(db, { now: NOW + 60000, buckets: [] });
    assert.equal(b.leased, true);
    assert.deepEqual(b.outboxDue, [], 'claimed by the slow tick');
    await store.ackOutbox(db, { sent: [a.outboxDue[0].id], release: [a.outboxDue[1].id] });
    const c = await store.beginTick(db, { now: NOW + 120000, buckets: [] });
    assert.deepEqual(c.outboxDue.map((r) => r.text), ['2a'], 'a released row is due again');
    // A tick that loses the lease claims nothing, and nothing is claimed while Watch is paused.
    await store.ackOutbox(db, { release: [c.outboxDue[0].id] });
    const lost = await store.beginTick(db, { now: NOW + 130000, buckets: [] });
    assert.deepEqual([lost.leased, lost.outboxDue], [false, []]);
    await store.setMeta(db, { paused: '1' });
    const paused = await store.beginTick(db, { now: NOW + 240000, buckets: [] });
    assert.deepEqual([paused.leased, paused.outboxDue], [true, []]);
    assert.deepEqual(db.peek('SELECT not_before FROM outbox'), [{ not_before: 0 }]);
  });

  it('keeps a chat\'s order while its oldest row waits', async () => {
    const db = await freshDb();
    await store.enqueue(db, [{ chatId: 1, text: '1a', notBefore: NOW + 60000 }, { chatId: 1, text: '1b' }], NOW);
    const { outboxDue } = await store.beginTick(db, { now: NOW, buckets: [] });
    assert.deepEqual(outboxDue, []);
  });

  it('ackOutbox deletes sent rows, reschedules retries, drops rows at 5 attempts and cleans up gone chats', async () => {
    const db = await freshDb();
    await addWatch(db, 3, PROGRAM, { now: NOW, row: programRow() });
    await store.enqueue(db, [{ chatId: 1, text: 'sent' }, { chatId: 2, text: 'retry' }, { chatId: 3, text: 'gone' }, { chatId: 4, text: 'flood' }], NOW);
    db.sqlite.prepare('UPDATE outbox SET attempts = 4 WHERE text = ?').run('retry');
    const ids = Object.fromEntries(db.peek('SELECT id, text FROM outbox').map((r) => [r.text, r.id]));
    await store.ackOutbox(db, {
      sent: [ids.sent],
      retry: [{ id: ids.retry, notBefore: NOW + 60000 }, { id: ids.flood, notBefore: NOW + 5000, count: false }],
      dropChats: [3],
    });
    assert.deepEqual(db.peek('SELECT text, not_before, attempts FROM outbox'), [{ text: 'flood', not_before: NOW + 5000, attempts: 0 }]);
    assert.equal(count(db, 'watches'), 0);
    assert.equal(count(db, 'subjects'), 0);
  });

  it('moves a chat that became a supergroup, with its watches and queued rows', async () => {
    const db = await freshDb();
    await addWatch(db, -5, PROGRAM, { now: NOW, type: 'group', row: programRow() });
    await store.enqueue(db, [{ chatId: -5, text: 'queued' }], NOW);
    await store.ackOutbox(db, { moveChats: [{ from: -5, to: -1005 }] });
    assert.deepEqual(db.peek('SELECT chat_id, subject FROM watches'), [{ chat_id: -1005, subject: PROGRAM }]);
    assert.deepEqual(db.peek('SELECT chat_id, type FROM chats'), [{ chat_id: -1005, type: 'supergroup' }]);
    assert.equal(db.peek('SELECT chat_id FROM outbox')[0].chat_id, -1005);
  });
});

describe('command limits', () => {
  it('rateLimit counts commands per chat and minute', async () => {
    const db = await freshDb();
    const results = [];
    for (let i = 0; i < 12; i++) results.push(await store.rateLimit(db, 7, NOW + i, { limit: 10 }));
    assert.deepEqual(results, [...Array(10).fill(true), false, false]);
    assert.equal(await store.rateLimit(db, 7, NOW + 60000, { limit: 10 }), true, 'a new minute starts over');
    assert.equal(await store.rateLimit(db, 8, NOW, { limit: 10 }), true, 'per chat');
  });

  it('commandContext reads everything a command needs in one call', async () => {
    const db = await freshDb();
    await addWatch(db, 7, WALLET, { now: NOW, row: walletRow() });
    await addWatch(db, 7, PROGRAM, { now: NOW, row: programRow() });
    const calls = db.calls;
    const ctx = await store.commandContext(db, { chatId: 7, type: 'private', now: NOW, addresses: [WALLET, MINT] });
    assert.equal(db.calls - calls, 1);
    assert.equal(ctx.count, 1);
    assert.equal(ctx.watchCount, 2);
    assert.equal(ctx.walletCount, 1);
    assert.deepEqual(ctx.rows.map((r) => [r.subject, r.source, r.kind]).sort(), [[PROGRAM, '', 'program'], [WALLET, '', 'wallet']].sort());
    assert.deepEqual([...ctx.known], [[WALLET, 'wallet']], 'an address nobody follows is not known');
    assert.equal(ctx.chat.add_count, 2);
    assert.equal(ctx.meta.onboard_count, '2');
    assert.equal(ctx.meta.onboard_day, String(store.dayOf(NOW)));
  });

  it('daily counters start over on a new UTC day', async () => {
    const db = await freshDb();
    await addWatch(db, 7, PROGRAM, { now: NOW, row: programRow() });
    await store.countAttempt(db, 7, NOW);
    const tomorrow = NOW + 86400000;
    await store.countAttempt(db, 7, tomorrow);
    const ctx = await store.commandContext(db, { chatId: 7, type: 'private', now: tomorrow });
    assert.equal(ctx.chat.add_day, store.dayOf(tomorrow));
    assert.equal(ctx.chat.add_count, 1);
    assert.equal(ctx.meta.onboard_count, '1');
  });
});

describe('following a protocol', () => {
  const V4 = listedMultisig('listed-v4');
  const V3 = listedMultisig('listed-v3', 'squads_v3');
  const CORAL = listedMultisig('listed-coral', 'coral_multisig');
  /** proto-a has 5 addresses behind 2 multisigs, proto-b 2 behind 2; they share one program. */
  const protocols = () =>
    createProtocols({
      programs: { own1: V4.signers[0], own2: V3.signers[1], keyed: addr('some-key'), shared: V4.signers[1], onlyB: CORAL.signers[0] },
      pools: { pool: { manager: V4.signers[2], staker: V4.signers[2] } },
      multisigs: [V4, V3, CORAL],
      protocols: { 'proto-a': ['own1', 'own2', 'keyed', 'shared', 'pool'], 'proto-b': ['shared', 'onlyB'] },
    });
  let db;
  let p;
  beforeEach(async () => {
    db = await freshDb();
    p = protocols();
  });

  const follow = async (chatId, slug, { limit = 100, now = NOW } = {}) => {
    const read = await p.read(slug);
    createChat(db, chatId);
    return store.followProtocol(db, { chatId, slug, read, limit, now });
  };
  /** What a follow of proto-a returns when it is in place: three of its four programs and two authorities of its pool have a
   *  multisig. */
  const IN_PLACE = { added: true, gone: false, total: 5, missing: 0, dropped: 0, multisigs: 2, programs: 3, roles: 2 };
  const rows = (chatId) => db.peek('SELECT subject, source FROM watches WHERE chat_id = ?1 ORDER BY source, subject', chatId).map((r) => [r.source, r.subject]);
  const rowsOf = (...slugs) => slugs.flatMap((slug) => p.addresses(slug).sort().map((a) => [slug, a]));
  const polled = (address) => db.peek('SELECT COUNT(*) AS n FROM subjects WHERE address = ?1', address)[0].n === 1;
  const total = async (chatId) => (await store.commandContext(db, { chatId, type: 'private', now: NOW })).watchCount;
  const TABLES = ['watches', 'subjects', 'controllers', 'follows'];
  const dump = () => TABLES.map((t) => db.peek(`SELECT * FROM ${t} ORDER BY 1, 2, 3`));
  /** The counts in meta, which the limits and the stride use, are those of the table. */
  const consistent = () => {
    const n = (where) => String(db.peek(`SELECT COUNT(*) AS n FROM subjects WHERE ${where}`)[0].n);
    assert.deepEqual([meta(db).count_head, meta(db).count_full, meta(db).count_wallets], [n("slice = 'head'"), n("slice = 'full'"), n("kind = 'wallet'")]);
  };

  it('adds the addresses, their subjects, the multisigs behind them, the edges and the counts in one batch', async () => {
    const read = await p.read('proto-a');
    createChat(db, 1);
    const { calls } = db;
    const statements = db.statements.length;
    const result = await store.followProtocol(db, { chatId: 1, slug: 'proto-a', read, limit: 100, now: NOW });
    assert.deepEqual([db.calls - calls, db.statements.length - statements], [1, 21]);
    assert.deepEqual(result, IN_PLACE);
    assert.deepEqual(rows(1), rowsOf('proto-a'));
    assert.deepEqual(
      db.peek('SELECT address, kind, poll_address, slice, fp IS NULL AS unread, authority FROM subjects ORDER BY kind, address'),
      [
        ...['own1', 'own2', 'keyed', 'shared'].map((l) => ({ address: p.at(l), kind: 'program', poll_address: p.list.programData[p.at(l)], slice: 'head', unread: 0, authority: { own1: V4.signers[0], own2: V3.signers[1], keyed: addr('some-key'), shared: V4.signers[1] }[l] })),
        { address: p.at('pool'), kind: 'stake_pool', poll_address: p.at('pool'), slice: 'full', unread: 0, authority: null },
        ...[V3, V4].map((m) => ({ address: m.address, kind: m.kind, poll_address: m.address, slice: 'full', unread: 1, authority: null })),
      ].sort((a, b) => a.kind.localeCompare(b.kind) || (a.address < b.address ? -1 : 1)),
      'a multisig is not read yet',
    );
    const edges = db.peek('SELECT from_subject, to_subject, role FROM follows').map((e) => `${e.from_subject} ${e.role} ${e.to_subject}`).sort();
    assert.deepEqual(edges, [['own1', 'upgrade', V4], ['shared', 'upgrade', V4], ['own2', 'upgrade', V3], ['pool', 'manager', V4], ['pool', 'staker', V4]].map(([from, role, m]) => `${p.at(from)} ${role} ${m.address}`).sort());
    assert.deepEqual((await store.vaultControllers(db, [V3.signers[1]])).get(V3.signers[1]), { multisig: V3.address, multisigKind: 'squads_v3', vaultIndex: 1, multisigFp: null, followed: true });
    assert.equal(count(db, 'controllers'), 4 + 5 + 1, 'what every listed multisig signs with');
    assert.deepEqual(db.peek('SELECT add_count FROM chats'), [{ add_count: 1 }]);
    consistent();

    await follow(1, 'proto-b');
    assert.deepEqual((await store.vaultControllers(db, CORAL.signers)).get(CORAL.signers[0]).vaultIndex, null, 'a Coral signer has no index');
    consistent();
  });

  it('changes no row when the same follow is sent again, as Telegram may deliver an update twice', async () => {
    await follow(1, 'proto-a');
    const before = dump();
    assert.deepEqual(await follow(1, 'proto-a', { now: NOW + 5000 }), IN_PLACE);
    assert.deepEqual(dump(), before);
    consistent();
  });

  it('moves to a new list when it is sent again: new addresses come, those that left go with what only they needed', async () => {
    await follow(1, 'proto-a');
    await follow(2, 'proto-b');
    const entry = p.list.protocols['proto-a'];
    entry.programs = [p.at('own1'), p.at('keyed'), p.at('onlyB')];
    assert.deepEqual(await follow(1, 'proto-a'), { ...IN_PLACE, total: 4, dropped: 2, programs: 2 });
    assert.deepEqual(rows(1), rowsOf('proto-a'));
    assert.deepEqual([polled(p.at('own2')), polled(p.at('shared'))], [false, true], 'chat 2 still needs the shared program');
    assert.deepEqual(db.peek('SELECT COUNT(*) AS n FROM follows WHERE from_subject = ?1', p.at('own2')), [{ n: 0 }]);
    consistent();
    assert.equal(polled(V3.address), true, 'a multisig nothing points at stays until the daily clean-up');
    await store.runRetention(db, NOW);
    assert.equal(polled(V3.address), false);
    consistent();
  });

  it('refuses a follow that does not fit whole, and changes nothing but the daily counts', async () => {
    await addWatch(db, 1, MINT, { now: NOW, row: mintRow() });
    const before = dump();
    assert.deepEqual(await follow(1, 'proto-a', { limit: 5 }), { ...IN_PLACE, added: false, total: 1, missing: 5, multisigs: 0, programs: 0, roles: 0 });
    assert.deepEqual(dump(), before);
    assert.equal(db.peek('SELECT add_count FROM chats')[0].add_count, 2);
    consistent();
    assert.equal((await follow(1, 'proto-a', { limit: 6 })).added, true, 'one place more is enough');
    assert.equal(await total(1), 6);
  });

  it('keeps the old rows when a follow that grew does not fit any more', async () => {
    await follow(1, 'proto-a', { limit: 5 });
    const before = dump();
    p.list.protocols['proto-a'].programs.push(p.at('onlyB'));
    assert.deepEqual(await follow(1, 'proto-a', { limit: 5 }), { ...IN_PLACE, added: false, missing: 1 });
    assert.deepEqual(dump(), before);
  });

  it('lets a chat over a lowered limit repeat a follow, but not grow', async () => {
    await follow(1, 'proto-a');
    await addWatch(db, 1, MINT, { now: NOW, row: mintRow() });
    assert.deepEqual(await follow(1, 'proto-a', { limit: 3 }), { ...IN_PLACE, total: 6 });
    assert.deepEqual(await follow(1, 'proto-b', { limit: 3 }), { ...IN_PLACE, added: false, total: 6, missing: 1, multisigs: 1, programs: 1, roles: 0 });
  });

  it('refuses one of two follows at once that do not fit together', async () => {
    const results = await Promise.all([follow(1, 'proto-a', { limit: 5 }), follow(1, 'proto-b', { limit: 5 })]);
    assert.deepEqual(results.map((r) => r.added).sort(), [false, true]);
    assert.ok((await total(1)) <= 5);
    consistent();
  });

  it('an address of two protocols and a /watch is one subject, counts once and gets one alert, and stays until the last of the three goes', async () => {
    const shared = p.at('shared');
    const drop = {
      a: () => store.unfollowProtocol(db, 1, 'proto-a'),
      b: () => store.unfollowProtocol(db, 1, 'proto-b'),
      own: () => store.removeWatch(db, 1, shared),
    };
    for (const order of [['a', 'b', 'own'], ['a', 'own', 'b'], ['b', 'a', 'own'], ['b', 'own', 'a'], ['own', 'a', 'b'], ['own', 'b', 'a']]) {
      await follow(1, 'proto-a');
      assert.equal(await total(1), 5);
      assert.deepEqual(await store.watchersOf(db, [shared]), [{ chatId: 1, subject: shared, lists: 1 }]);
      await follow(1, 'proto-b');
      assert.equal(await total(1), 6, 'proto-b brings one address more, not two');
      assert.deepEqual(await store.watchersOf(db, [shared]), [{ chatId: 1, subject: shared, lists: 2 }]);
      await addWatch(db, 1, shared, { now: NOW, countAttempt: false });
      assert.equal(await total(1), 6);
      assert.deepEqual(await store.watchersOf(db, [shared]), [{ chatId: 1, subject: shared }], 'its own watch needs no reason');
      assert.equal(db.peek('SELECT COUNT(*) AS n FROM subjects WHERE address = ?1', shared)[0].n, 1);

      const left = new Set(order);
      for (const reason of order) {
        left.delete(reason);
        await drop[reason]();
        assert.equal(polled(shared), left.size > 0, `${order}: after ${reason}`);
        const expected = left.has('own') ? {} : { lists: left.size };
        assert.deepEqual(await store.watchersOf(db, [shared]), left.size ? [{ chatId: 1, subject: shared, ...expected }] : []);
        consistent();
      }
      assert.deepEqual(rows(1), []);
    }
  });

  it('/unfollow says how many addresses go and how many stay; a protocol the chat does not follow changes nothing', async () => {
    await follow(1, 'proto-a');
    await follow(1, 'proto-b');
    await addWatch(db, 1, p.at('keyed'), { now: NOW, countAttempt: false });
    await addWatch(db, 1, 'canary', { now: NOW, countAttempt: false });
    assert.deepEqual(await store.unfollowProtocol(db, 1, 'proto-a'), { removed: 3, stayed: 2, total: 3 });
    assert.deepEqual(rows(1).map(([, s]) => s).sort(), ['canary', p.at('keyed'), p.at('shared'), p.at('onlyB')].sort());
    const before = dump();
    for (const slug of ['proto-a', 'proto-c', 'canary']) assert.deepEqual(await store.unfollowProtocol(db, 1, slug), { removed: 0, stayed: 0, total: 3 });
    assert.deepEqual(await store.unfollowProtocol(db, 2, 'proto-b'), { removed: 0, stayed: 0, total: 0 });
    assert.deepEqual(dump(), before);
  });

  it('keeps the row and the fingerprint of an address somebody follows already, so a change since the last read is still reported', async () => {
    const old = { ...programRow(V4.signers[0]), poll_address: p.list.programData[p.at('own1')], fp: 'fp-before-the-change', slot: 7 };
    await addWatch(db, 9, p.at('own1'), { now: NOW, row: old });
    await follow(1, 'proto-a');
    assert.deepEqual(db.peek('SELECT fp, slot FROM subjects WHERE address = ?1', p.at('own1')), [{ fp: 'fp-before-the-change', slot: 7 }]);
    consistent();
  });

  it('links nothing by an authority that is older than the stored one, when the read came from a node that lags', async () => {
    await follow(9, 'proto-b');
    const read = await p.read('proto-a');
    // The next tick finds that the shared program moved to a key, and stores it before this follow is written.
    await store.commitTick(db, { now: NOW, subjectUpdates: [{ address: p.at('shared'), fp: 'fp-2', slot: read.slot + 1, authority: addr('new-key'), follows: [{ role: 'upgrade', to: null }] }] });
    createChat(db, 1);
    const edgesOf = (label) => db.peek('SELECT to_subject FROM follows WHERE from_subject = ?1', p.at(label)).map((r) => r.to_subject);
    assert.equal((await store.followProtocol(db, { chatId: 1, slug: 'proto-a', read, limit: 100, now: NOW })).programs, 2);
    assert.deepEqual([edgesOf('shared'), edgesOf('own1')], [[], [V4.address]]);
    // A redeploy under the same authority is newer too, and the edge is right.
    await store.commitTick(db, { now: NOW, subjectUpdates: [{ address: p.at('shared'), fp: 'fp-3', slot: read.slot + 2, authority: V4.signers[1] }] });
    await store.followProtocol(db, { chatId: 1, slug: 'proto-a', read, limit: 100, now: NOW });
    assert.deepEqual(edgesOf('shared'), [V4.address]);
  });

  it('adds nothing for a chat whose data a /stop or a kick deleted while the chain was read', async () => {
    const read = await p.read('proto-a');
    const result = await store.followProtocol(db, { chatId: 1, slug: 'proto-a', read, limit: 100, now: NOW });
    assert.deepEqual([result.added, result.gone], [false, true]);
    assert.deepEqual(['chats', ...TABLES].map((t) => count(db, t)), [0, 0, 0, 0, 0]);
    consistent();
  });

  it('a second reason to follow an address keeps the time of the one before, so an alert that is still going out reaches the chat', async () => {
    const shared = p.at('shared');
    const told = async (createdBefore) => (await store.watchersPage(db, [shared], { createdBefore })).watchers.map((w) => w.chatId);
    const later = NOW + 60000;
    await follow(1, 'proto-a');
    await addWatch(db, 1, shared, { now: later, countAttempt: false });
    await store.unfollowProtocol(db, 1, 'proto-a');
    await follow(2, 'proto-a');
    await follow(2, 'proto-b', { now: later });
    await store.unfollowProtocol(db, 2, 'proto-a');
    await follow(3, 'proto-b', { now: later });
    assert.deepEqual(await told(NOW), [1, 2], 'chat 3 started after the change');
    assert.deepEqual(await told(later), [1, 2, 3]);
  });

  it('stores what a listed address holds now when a chat followed it as a plain account before', async () => {
    for (const [chat, label] of [[7, 'own1'], [8, 'pool']]) await addWatch(db, chat, p.at(label), { now: NOW, row: { ...walletRow(), poll_address: p.at(label) } });
    const before = dump();
    await follow(1, 'proto-a', { limit: 4 });
    assert.deepEqual(dump(), before, 'a refused follow changes no row');
    await follow(1, 'proto-a');
    assert.deepEqual(['own1', 'pool'].map((l) => db.peek('SELECT kind, slice, slot FROM subjects WHERE address = ?1', p.at(l))[0]), [{ kind: 'program', slice: 'head', slot: 1000 }, { kind: 'stake_pool', slice: 'full', slot: 1000 }]);
    consistent();
  });

  it('keeps what each listed multisig signs with, so an alert can name one that an authority moves to, but links no program to a multisig that nothing reads', async () => {
    await addWatch(db, 9, PROGRAM, { now: NOW, row: programRow(CORAL.signers[0]) });
    await follow(1, 'proto-a');
    assert.deepEqual((await store.vaultControllers(db, CORAL.signers)).get(CORAL.signers[0]), { multisig: CORAL.address, multisigKind: 'coral_multisig', vaultIndex: null, multisigFp: null, followed: false });
    assert.deepEqual(db.peek('SELECT * FROM follows WHERE to_subject = ?1', CORAL.address), []);
    await follow(1, 'proto-b');
    assert.deepEqual(await store.watchersOf(db, [CORAL.address]), [{ chatId: 1, subject: CORAL.address, via: p.at('onlyB'), viaKind: 'program', lists: 1 }, { chatId: 9, subject: CORAL.address, via: PROGRAM, viaKind: 'program' }]);
  });

  it("links the programs other chats follow to a multisig that is new here, and this protocol's to one that others brought", async () => {
    await addWatch(db, 9, PROGRAM, { now: NOW, row: programRow(V4.signers[3]) });
    await store.commitTick(db, { now: NOW, controllerUpdates: [{ address: V4.signers[3], level: 'not_identified' }] });
    await addWatch(db, 20, MULTISIG, { now: NOW, row: multisigRow(), controllers: vaults() });
    p.setAuthority('keyed', VAULT1);
    const result = await follow(1, 'proto-a');
    assert.deepEqual([result.multisigs, result.programs], [3, 4], 'the authority read now decides, also when the list does not know it');
    assert.deepEqual((await store.watchersOf(db, [V4.address])).find((w) => w.chatId === 9), { chatId: 9, subject: V4.address, via: PROGRAM, viaKind: 'program' });
    assert.deepEqual((await store.watchersOf(db, [MULTISIG])).find((w) => w.chatId === 1), { chatId: 1, subject: MULTISIG, via: p.at('keyed'), viaKind: 'program', lists: 1 });
    assert.equal(db.peek('SELECT level FROM controllers WHERE address = ?1', V4.signers[3])[0].level, 'verified');
  });

  it('says once per chat through which address and from how many protocols a multisig is followed, page by page', async () => {
    const onlyShared = { ...p.list.protocols['proto-b'], programs: [p.at('shared')] };
    p.list.protocols['proto-c'] = onlyShared;
    for (const chat of [1, 2, 3, 4]) await follow(chat, 'proto-c');
    await follow(2, 'proto-b');
    await addWatch(db, 3, p.at('shared'), { now: NOW, countAttempt: false });
    await follow(4, 'proto-a');
    const via = (a, lists) => ({ via: a, viaKind: 'program', ...(lists ? { lists } : {}) });
    const low = ['own1', 'shared', 'pool'].map(p.at).sort()[0];
    const expected = [via(p.at('shared'), 1), via(p.at('shared'), 2), via(p.at('shared'), 0), { ...via(low, low === p.at('shared') ? 2 : 1), viaKind: low === p.at('pool') ? 'stake_pool' : 'program' }];
    const all = expected.map((w, i) => ({ chatId: i + 1, subject: V4.address, ...w }));
    assert.deepEqual(await store.watchersOf(db, [V4.address]), all);
    const page = await store.watchersPage(db, [V4.address], { limit: 2 });
    assert.deepEqual([page.watchers, page.lastChat, page.more], [all.slice(0, 2), 2, true]);
    const rest = await store.watchersPage(db, [V4.address], { afterChat: 2, limit: 2 });
    assert.deepEqual([rest.watchers, rest.lastChat, rest.more], [all.slice(2), 4, false]);
  });

  it('lists the addresses of one protocol, or those of the chat itself, with the multisigs behind each', async () => {
    await follow(1, 'proto-a');
    await follow(1, 'proto-b');
    await addWatch(db, 1, p.at('onlyB'), { now: NOW + 1, countAttempt: false });
    const listed = async (source) => {
      const { watches, followed } = await store.listWatches(db, 1, source);
      return [watches.map((w) => w.subject).sort(), followed.map((f) => f.subject).sort()];
    };
    assert.deepEqual(await listed('proto-a'), [p.addresses('proto-a').sort(), [V4.address, V3.address].sort()]);
    assert.deepEqual(await listed('proto-b'), [p.addresses('proto-b').sort(), [V4.address, CORAL.address].sort()]);
    assert.deepEqual(await listed(), [[p.at('onlyB')], [CORAL.address]]);
    const stats = await store.statsSnapshot(db, NOW);
    assert.deepEqual([stats.watches, stats.follows], [1, 2]);
  });

  it('goes with the chat, moves with it to a new id, and passes the daily clean-up', async () => {
    for (const [chat, slug] of [[1, 'proto-a'], [2, 'proto-a'], [2, 'proto-b'], [3, 'proto-b']]) await follow(chat, slug);
    await store.moveChat(db, 1, 2);
    assert.deepEqual([rows(1), rows(2)], [[], rowsOf('proto-a', 'proto-b')], 'both followed proto-a: the rows merge');
    await store.moveChat(db, 3, 30);
    assert.deepEqual(rows(30), rowsOf('proto-b'));
    const before = dump();
    await store.runRetention(db, NOW);
    assert.deepEqual(dump(), before);
    await store.deleteChat(db, 2);
    assert.deepEqual([rows(2), rows(30)], [[], rowsOf('proto-b')]);
    consistent();
    assert.equal(polled(p.at('own1')), false);
    await store.deleteChat(db, 30);
    await store.runRetention(db, NOW);
    assert.deepEqual(['watches', 'subjects', 'follows'].map((t) => count(db, t)), [0, 0, 0]);
    consistent();
  });
});

describe('retention', () => {
  it('drops old outbox rows, orphans, stale controllers and idle chats, and recounts', async () => {
    const db = await freshDb();
    const old = NOW - 2 * 86400000;
    await addWatch(db, 1, PROGRAM, { now: old, row: programRow(addr('stale-pda', 'pda')) });
    await store.enqueue(db, [{ chatId: 1, text: 'old' }], old);
    await store.enqueue(db, [{ chatId: 1, text: 'new' }], NOW);
    await store.commitTick(db, {
      now: NOW,
      controllerUpdates: [
        { address: addr('stale-pda', 'pda'), level: 'not_identified', checked_at: NOW - 8 * 86400000 },
        { address: addr('unused-pda', 'pda'), level: 'inferred', checked_at: NOW - 8 * 86400000 },
        { address: addr('fresh-pda', 'pda'), level: 'not_identified', checked_at: NOW - 86400000 },
        ...vaults().map((v) => ({ ...v, checked_at: 0 })),
      ],
    });
    db.sqlite.prepare("INSERT INTO subjects (address, kind, poll_address, slice, bucket, created_at) VALUES (?, 'mint', ?, 'head', 1, 0)").run(MINT, MINT);
    await store.rateLimit(db, 99, old);
    await store.setMeta(db, { count_head: '7' });
    await store.runRetention(db, NOW);
    assert.deepEqual(db.peek('SELECT text FROM outbox'), [{ text: 'new' }]);
    assert.deepEqual(db.peek('SELECT address FROM subjects'), [{ address: PROGRAM }]);
    const levels = Object.fromEntries(db.peek('SELECT address, level FROM controllers').map((r) => [r.address, r.level]));
    assert.equal(levels[addr('stale-pda', 'pda')], 'pending', 're-queued: a subject still names it');
    assert.equal(levels[addr('unused-pda', 'pda')], undefined);
    assert.equal(levels[addr('fresh-pda', 'pda')], 'not_identified');
    assert.equal(levels[VAULT0], 'verified');
    assert.deepEqual(db.peek('SELECT chat_id FROM chats'), [{ chat_id: 1 }]);
    assert.equal(meta(db).count_head, '1');
    assert.equal(meta(db).retention_day, String(store.dayOf(NOW)));
  });
});

describe('requests for access', () => {
  const asked = (db) => db.peek('SELECT chat_id, beta, asked_no, asked_for FROM chats ORDER BY chat_id');
  const ask = async (db, chatId, text = null, at = NOW, maxPending = 10) => {
    createChat(db, chatId);
    return store.askAccess(db, chatId, { text, maxPending, now: at });
  };

  it('number each request once, and keep the text a chat sent with it or after it', async () => {
    const db = await freshDb();
    assert.deepEqual(await ask(db, 1), { no: 1, added: true });
    assert.deepEqual(await ask(db, 2, 'Team B'), { no: 2, added: true });
    assert.deepEqual(await ask(db, 1, 'Team A'), { no: 1, added: false });
    assert.deepEqual(await ask(db, 1, 'Team C'), { no: 1, added: false });
    assert.deepEqual(asked(db), [{ chat_id: 1, beta: 0, asked_no: 1, asked_for: 'Team A' }, { chat_id: 2, beta: 0, asked_no: 2, asked_for: 'Team B' }]);
    assert.equal(meta(db).asked_seq, '2');
    assert.deepEqual(db.peek('SELECT week, k, n FROM week_counts'), [{ week: store.weekOf(NOW), k: 'asked', n: 2 }]);
  });

  it('take no new one while as many wait as may', async () => {
    const db = await freshDb();
    await ask(db, 1, null, NOW, 1);
    assert.deepEqual(await ask(db, 2, 'Team B', NOW, 1), { no: null, added: false });
    assert.deepEqual(asked(db)[1], { chat_id: 2, beta: 0, asked_no: null, asked_for: null });
    assert.equal(meta(db).asked_seq, '1');
    assert.deepEqual(await ask(db, 1, 'Team A', NOW, 1), { no: 1, added: false }, 'one that waits still takes its text');
  });

  it('leave nothing of an answered request but the count and the message to the chat', async () => {
    const db = await freshDb();
    await ask(db, 1, 'Team A');
    await ask(db, 2, 'Team B');
    await store.answerRequest(db, { no: 1, chatId: 1, approve: true, text: 'yes', now: NOW });
    await store.answerRequest(db, { no: 2, chatId: 2, approve: false, text: 'no', now: NOW });
    assert.deepEqual(asked(db), [1, 2].map((chat_id) => ({ chat_id, beta: chat_id === 1 ? 1 : 0, asked_no: null, asked_for: null })));
    assert.deepEqual(db.peek('SELECT chat_id, text FROM outbox ORDER BY id'), [{ chat_id: 1, text: 'yes' }, { chat_id: 2, text: 'no' }]);
    assert.deepEqual(await store.waitingRequests(db, 5), { requests: [], total: 0 });
    const { use } = await store.statsSnapshot(db, NOW + 7 * 86400000);
    assert.deepEqual([use.thisWeek, use.lastWeek], [{}, { asked: 2, approved: 1, declined: 1 }]);
  });

  it('end with the invite, move with the chat, and go after 30 days, while a chat that waits is kept', async () => {
    const db = await freshDb();
    for (const chat of [1, 2, 3]) await ask(db, chat, `Team ${chat}`);
    await store.redeemBeta(db, 1, 'private', NOW);
    await store.setWeekly(db, 2, false);
    await store.moveChat(db, 2, -1002);
    await store.runRetention(db, NOW + 29 * 86400000);
    assert.deepEqual(asked(db).map((r) => [r.chat_id, r.asked_no]), [[-1002, 2], [1, null], [3, 3]]);
    assert.equal(db.peek('SELECT weekly FROM chats WHERE chat_id = -1002')[0].weekly, 0);
    await store.runRetention(db, NOW + 31 * 86400000);
    assert.deepEqual(asked(db).map((r) => r.chat_id), [1], 'the chat with access stays');
  });
});

describe('the D1 shim', () => {
  it('refuses undefined, explicit transactions, and prefixes errors like D1', async () => {
    const db = await freshDb();
    assert.throws(() => db.prepare('SELECT ?1').bind(undefined), /D1_TYPE_ERROR/);
    await assert.rejects(db.prepare('BEGIN').run(), /D1_ERROR/);
    await assert.rejects(db.prepare('SELECT * FROM nope').all(), /D1_ERROR: no such table/);
    assert.equal(await db.prepare("SELECT 'x' AS v").first('v'), 'x');
    await assert.rejects(db.prepare("SELECT 'x' AS v").first('w'), /D1_COLUMN_NOTFOUND/);
    assert.deepEqual(await db.prepare('SELECT 1 AS a, 2 AS b').raw({ columnNames: true }), [['a', 'b'], [1, 2]]);
  });

  it('binds integers as INTEGER, so they compare and print as integers', async () => {
    const db = await freshDb();
    await store.setMeta(db, { lease: '0' });
    await db.prepare("UPDATE meta SET v = ?1 WHERE k = 'lease'").bind(5).run();
    assert.equal(meta(db).lease, '5');
  });
});
