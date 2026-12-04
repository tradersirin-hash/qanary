// A Cloudflare D1 binding on node:sqlite, for tests. It follows the D1 Worker API that Watch uses (prepare, bind,
// first, all, run, raw, batch) and D1's behaviour where it matters:
// - bind() refuses undefined and turns booleans into 0 or 1; integral numbers bind as INTEGER (node:sqlite would
//   bind every number as REAL);
// - batch() is one transaction: if any statement fails, none of them stays;
// - errors carry D1's "D1_ERROR: " prefix, so "no such table" reads the same as on D1;
// - BEGIN, COMMIT and SAVEPOINT are refused, as on D1.
// It also counts what a Worker would pay for: `calls` (each first/all/run/raw/batch is one subrequest) and
// `rowsWritten` (rows changed by INSERT, UPDATE and DELETE). A shared `meter` ({ d1 }) is incremented too.

import { DatabaseSync } from 'node:sqlite';

const WRITE = /^\s*(?:WITH\b[\s\S]*?\)\s*)?(?:INSERT|UPDATE|DELETE|REPLACE)\b/i;
const TRANSACTION = /^\s*(?:BEGIN|COMMIT|END|ROLLBACK|SAVEPOINT|RELEASE)\b/i;

function d1Error(e) {
  const err = new Error(`D1_ERROR: ${e.message}`);
  err.cause = e;
  return err;
}

function toParam(value, index) {
  if (value === undefined) throw new Error(`D1_TYPE_ERROR: Type 'undefined' not supported for value 'undefined' at parameter ${index + 1}`);
  if (typeof value === 'boolean') return value ? 1n : 0n;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return value;
}

const plain = (row) => (row ? { ...row } : row);

export function createD1({ path = ':memory:', meter } = {}) {
  const sqlite = new DatabaseSync(path);
  const cache = new Map();
  const db = { calls: 0, rowsWritten: 0, statements: [], failOn: null, sqlite };

  const prepared = (sql) => {
    if (!cache.has(sql)) cache.set(sql, sqlite.prepare(sql));
    return cache.get(sql);
  };

  /** Runs one bound statement and returns D1's result shape. */
  function execute(sql, params) {
    if (TRANSACTION.test(sql)) throw new Error('D1_ERROR: transactions are managed by D1; use batch()');
    if (db.failOn?.(sql, params)) throw new Error(`D1_ERROR: injected failure: ${sql.trim().split('\n')[0]}`);
    db.statements.push(sql);
    let rows;
    try {
      rows = prepared(sql).all(...params).map(plain);
    } catch (e) {
      throw d1Error(e);
    }
    let changes = 0;
    let lastRowId = 0;
    if (WRITE.test(sql)) {
      const info = sqlite.prepare('SELECT changes() AS c, last_insert_rowid() AS r').get();
      changes = info.c;
      lastRowId = info.r;
      db.rowsWritten += changes;
    }
    return {
      success: true,
      results: rows,
      meta: { changes, last_row_id: lastRowId, rows_written: changes, rows_read: rows.length, changed_db: changes > 0, duration: 0 },
    };
  }

  const count = () => {
    db.calls++;
    if (meter) meter.d1 = (meter.d1 ?? 0) + 1;
  };

  function statement(sql, params = []) {
    return {
      sql,
      params,
      bind: (...values) => statement(sql, values.map(toParam)),
      async all() {
        count();
        return execute(sql, params);
      },
      async run() {
        count();
        return execute(sql, params);
      },
      async first(column) {
        count();
        const row = execute(sql, params).results[0] ?? null;
        if (column === undefined) return row;
        if (row === null) return null;
        if (!(column in row)) throw new Error(`D1_COLUMN_NOTFOUND: Column not found: ${column}`);
        return row[column];
      },
      async raw({ columnNames = false } = {}) {
        count();
        const { results } = execute(sql, params);
        const rows = results.map((r) => Object.values(r));
        return columnNames ? [prepared(sql).columns().map((c) => c.name), ...rows] : rows;
      },
    };
  }

  db.prepare = (sql) => statement(sql);
  db.batch = async (statements) => {
    count();
    sqlite.exec('BEGIN');
    try {
      const results = statements.map((s) => execute(s.sql, s.params));
      sqlite.exec('COMMIT');
      return results;
    } catch (e) {
      sqlite.exec('ROLLBACK');
      throw e;
    }
  };
  db.exec = async (sql) => {
    count();
    try {
      sqlite.exec(sql);
    } catch (e) {
      throw d1Error(e);
    }
    return { count: sql.split(';').filter((s) => s.trim()).length, duration: 0 };
  };
  /** Synchronous reads for assertions; they are not counted. */
  db.peek = (sql, ...params) => prepared(sql).all(...params.map(toParam)).map(plain);
  db.close = () => sqlite.close();
  return db;
}
