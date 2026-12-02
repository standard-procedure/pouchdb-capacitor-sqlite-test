import PouchDB from 'pouchdb-browser';
import { describe, expect, it } from 'vitest';

import CapacitorSQLiteAdapter from '../src/index.js';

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
