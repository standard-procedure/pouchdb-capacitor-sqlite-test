import { CapacitorSQLite, SQLiteConnection } from '@capacitor-community/sqlite';
import { describe, expect, it } from 'vitest';

import { createDatabaseClass } from '../src/CapacitorSQLiteDatabase.js';

const sqlite = new SQLiteConnection(CapacitorSQLite);
const CapacitorSQLiteDatabase = createDatabaseClass(sqlite);

let counter = 0;
const uniqueName = () => `dbtest_${Date.now()}_${counter++}`;

// `exec` follows @neighbourhoodie/websql's callback contract.
const exec = (db, queries, readOnly = false) =>
  new Promise((resolve, reject) => {
    db.exec(queries, readOnly, (err, results) =>
      err ? reject(err) : resolve(results));
  });

describe('CapacitorSQLiteDatabase#exec', () => {
  it('returns the rows of a SELECT', async () => {
    const db = new CapacitorSQLiteDatabase(uniqueName());

    const [result] = await exec(db, [
      { sql: "SELECT 1 AS one, 'two' AS two", args: [] },
    ]);

    expect(result.error).toBeNull();
    expect(result.rowsAffected).toBe(0);
    expect(result.rows).toEqual([{ one: 1, two: 'two' }]);
  });

  it('reports insertId and rowsAffected for writes', async () => {
    const db = new CapacitorSQLiteDatabase(uniqueName());

    const [create, first, second, select] = await exec(db, [
      { sql: 'CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)', args: [] },
      { sql: 'INSERT INTO t (v) VALUES (?)', args: ['a'] },
      { sql: 'INSERT INTO t (v) VALUES (?)', args: ['b'] },
      { sql: 'SELECT id, v FROM t ORDER BY id', args: [] },
    ]);

    expect(create.error).toBeNull();
    expect(first).toMatchObject({ error: null, insertId: 1, rowsAffected: 1 });
    expect(second).toMatchObject({ error: null, insertId: 2, rowsAffected: 1 });
    expect(select.rows).toEqual([{ id: 1, v: 'a' }, { id: 2, v: 'b' }]);
  });

  it('returns a failing statement as an error result and carries on', async () => {
    const db = new CapacitorSQLiteDatabase(uniqueName());

    const [badSelect, badWrite, ok] = await exec(db, [
      { sql: 'SELECT * FROM missing_table', args: [] },
      { sql: 'INSERT INTO missing_table VALUES (1)', args: [] },
      { sql: 'SELECT 1 AS one', args: [] },
    ]);

    expect(badSelect.error).toBeInstanceOf(Error);
    expect(badSelect.error.message).toMatch(/no such table/);
    expect(badWrite.error).toBeInstanceOf(Error);
    expect(badWrite.error.message).toMatch(/no such table/);
    expect(ok).toMatchObject({ error: null, rows: [{ one: 1 }] });
  });

  it('refuses writes in a read-only call', async () => {
    const db = new CapacitorSQLiteDatabase(uniqueName());
    await exec(db, [{ sql: 'CREATE TABLE t (v TEXT)', args: [] }]);

    const [write, read] = await exec(db, [
      { sql: 'INSERT INTO t VALUES (?)', args: ['x'] },
      { sql: 'SELECT COUNT(*) AS n FROM t', args: [] },
    ], true);

    expect(write.error.message).toMatch(/not authorized/);
    expect(read).toMatchObject({ error: null, rows: [{ n: 0 }] });
  });

  it('passes BEGIN/ROLLBACK/END through so transactions work', async () => {
    const db = new CapacitorSQLiteDatabase(uniqueName());
    await exec(db, [{ sql: 'CREATE TABLE t (v TEXT)', args: [] }]);

    const rolledBack = await exec(db, [
      { sql: 'BEGIN;', args: [] },
      { sql: 'INSERT INTO t VALUES (?)', args: ['discarded'] },
      { sql: 'ROLLBACK;', args: [] },
    ]);
    const committed = await exec(db, [
      { sql: 'BEGIN;', args: [] },
      { sql: 'INSERT INTO t VALUES (?)', args: ['kept'] },
      { sql: 'END;', args: [] },
    ]);
    const [select] = await exec(db, [{ sql: 'SELECT v FROM t', args: [] }]);

    expect(rolledBack.map((r) => r.error)).toEqual([null, null, null]);
    expect(committed.map((r) => r.error)).toEqual([null, null, null]);
    expect(select.rows).toEqual([{ v: 'kept' }]);
  });

  // The iOS plugin truncates bound strings at the first NUL, so the class
  // escapes \u0000-\u0002 in args and unescapes them in results.
  it('round-trips strings containing NUL and other low control chars', async () => {
    const db = new CapacitorSQLiteDatabase(uniqueName());
    const values = ['\u0000', '\u0000foo\u0000bar', '\u0001\u0002x', 'plain'];
    await exec(db, [{ sql: 'CREATE TABLE t (v TEXT)', args: [] }]);

    await exec(db, values.map((v) => ({ sql: 'INSERT INTO t VALUES (?)', args: [v] })));
    const [select] = await exec(db, [{ sql: 'SELECT v FROM t ORDER BY rowid', args: [] }]);
    const [lookup] = await exec(db, [
      { sql: 'SELECT v FROM t WHERE v = ?', args: ['\u0000foo\u0000bar'] },
    ]);

    expect(select.rows.map((r) => r.v)).toEqual(values);
    expect(lookup.rows).toEqual([{ v: '\u0000foo\u0000bar' }]);
  });

  it('keeps escaped strings in their original sort order', async () => {
    const db = new CapacitorSQLiteDatabase(uniqueName());
    const sorted = ['\u0000', '\u0000a', '\u0001', '\u0001a', '\u0002', 'a'];
    await exec(db, [{ sql: 'CREATE TABLE t (v TEXT)', args: [] }]);

    await exec(db, [...sorted].reverse().map((v) => ({
      sql: 'INSERT INTO t VALUES (?)', args: [v],
    })));
    const [select] = await exec(db, [{ sql: 'SELECT v FROM t ORDER BY v', args: [] }]);

    expect(select.rows.map((r) => r.v)).toEqual(sorted);
  });

  it('shares one plugin connection between instances with the same name', async () => {
    const name = uniqueName();
    const a = new CapacitorSQLiteDatabase(name);
    const b = new CapacitorSQLiteDatabase(name);

    await exec(a, [{ sql: 'CREATE TABLE t (v TEXT)', args: [] }]);
    const [insert] = await exec(b, [{ sql: "INSERT INTO t VALUES ('x')", args: [] }]);
    const [select] = await exec(a, [{ sql: 'SELECT v FROM t', args: [] }]);

    expect(insert.error).toBeNull();
    expect(select.rows).toEqual([{ v: 'x' }]);
  });
});
