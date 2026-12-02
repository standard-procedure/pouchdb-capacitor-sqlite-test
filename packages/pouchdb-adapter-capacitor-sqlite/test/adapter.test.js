import PouchDB from 'pouchdb-browser';
import { describe, expect, it } from 'vitest';

import { CapacitorSQLite, SQLiteConnection } from '@capacitor-community/sqlite';
import CapacitorSQLiteAdapter, { capacitorSQLiteAdapter } from '../src/index.js';

PouchDB.plugin(CapacitorSQLiteAdapter);

let counter = 0;
const uniqueName = () => `adaptertest_${Date.now()}_${counter++}`;

describe('capacitor-sqlite PouchDB adapter', () => {
  it('stores and reads back documents', async () => {
    const db = new PouchDB(uniqueName(), { adapter: 'capacitor-sqlite' });

    const { rev } = await db.put({ _id: 'doc1', title: 'hello' });
    await db.bulkDocs([{ _id: 'doc2' }, { _id: 'doc3' }]);

    expect(db.adapter).toBe('capacitor-sqlite');
    expect(await db.get('doc1')).toEqual({ _id: 'doc1', _rev: rev, title: 'hello' });
    const { total_rows, rows } = await db.allDocs();
    expect(total_rows).toBe(3);
    expect(rows.map((r) => r.id)).toEqual(['doc1', 'doc2', 'doc3']);
  });
});

describe('revision tree lookups', () => {
  // A separate PouchDB class with its own adapter instance, counting plugin
  // queries.
  function countingPouch() {
    const sqlite = new SQLiteConnection(CapacitorSQLite);
    const calls = { query: 0 };
    const original = sqlite.createConnection.bind(sqlite);
    sqlite.createConnection = async (...args) => {
      const conn = await original(...args);
      const query = conn.query.bind(conn);
      conn.query = (...a) => { calls.query += 1; return query(...a); };
      return conn;
    };
    const Pouch = PouchDB.defaults({});
    Pouch.plugin(capacitorSQLiteAdapter(sqlite));
    return { Pouch, calls };
  }

  it('looks up the revision trees for a revsDiff in one query', async () => {
    const { Pouch, calls } = countingPouch();
    const db = new Pouch(uniqueName(), { adapter: 'capacitor-sqlite' });
    const docs = await db.bulkDocs(Array.from({ length: 50 }, (_, i) => ({ _id: `d${i}` })));
    calls.query = 0;

    const req = {};
    docs.forEach(({ id, rev }) => { req[id] = [rev, '9-x']; });
    req.unknown = ['1-a'];
    req['\u0000nul'] = ['1-b'];
    const diff = await db.revsDiff(req);

    expect(calls.query).toBe(1);
    expect(diff.d0).toEqual({ missing: ['9-x'] });
    expect(diff.d49).toEqual({ missing: ['9-x'] });
    expect(diff.unknown).toEqual({ missing: ['1-a'] });
    expect(diff['\u0000nul']).toEqual({ missing: ['1-b'] });
    expect(Object.keys(diff)).toHaveLength(52);
  });

  it('still gets single documents and reports missing ones', async () => {
    const { Pouch } = countingPouch();
    const db = new Pouch(uniqueName(), { adapter: 'capacitor-sqlite' });
    const { rev } = await db.put({ _id: 'x', n: 1 });
    await db.put({ _id: 'x', _rev: rev, n: 2 });

    expect((await db.get('x', { revs: true }))._revisions.ids).toHaveLength(2);
    await expect(db.get('nope')).rejects.toMatchObject({ status: 404 });
  });
});
