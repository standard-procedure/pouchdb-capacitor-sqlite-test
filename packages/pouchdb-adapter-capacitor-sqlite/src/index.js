// PouchDB adapter backed by @capacitor-community/sqlite.
//
// Mirrors upstream's pouchdb-adapter-nodesqlite: the vendored WebSQL core
// adapter, given an openDatabase() built by @neighbourhoodie/websql's custom
// entry point around our plugin-backed database class.
import { CapacitorSQLite, SQLiteConnection } from '@capacitor-community/sqlite';
import customOpenDatabase from '@neighbourhoodie/websql/custom';
import { createError, MISSING_DOC } from 'pouchdb-errors';
import { safeJsonParse } from 'pouchdb-json';

import CoreWebsqlPouch from '../../../vendor/pouchdb-adapter-websql-core/src/index.js';
import { DOC_STORE } from '../../../vendor/pouchdb-adapter-websql-core/src/constants.js';
import { createDatabaseClass } from './CapacitorSQLiteDatabase.js';

export const ADAPTER_NAME = 'capacitor-sqlite';

// Builds a PouchDB plugin that registers the adapter, using the given
// SQLiteConnection (one is created if not supplied).
//
// options:
//   batchInserts (default true): send runs of single-row INSERTs as one
//     executeSet call.
//   batchSelects (default true): combine runs of identical SELECTs into one
//     UNION ALL query.
// Both only cut native bridge round trips; switch one off if a platform's
// SQLite misbehaves with it.
export function capacitorSQLiteAdapter(
  sqlite = new SQLiteConnection(CapacitorSQLite),
  options = {},
) {
  const openDatabase = customOpenDatabase(createDatabaseClass(sqlite, options));

  // websql-core opens each database once and caches it (per name, for the
  // life of the page); keep the same objects so revision tree lookups can
  // use the same transaction queue as everything else.
  const websqlDatabases = new Map();
  function openAndRemember(name, ...rest) {
    const db = openDatabase(name, ...rest);
    websqlDatabases.set(name, db);
    return db;
  }

  function CapacitorSQLitePouch(opts, callback) {
    CoreWebsqlPouch.call(this, { websql: openAndRemember, ...opts }, callback);
    const db = websqlDatabases.get(opts.name);
    if (db) {
      this._getRevisionTree = batchedRevisionTrees(db, this._getRevisionTree);
    }
  }
  CapacitorSQLitePouch.valid = () => true;
  CapacitorSQLitePouch.use_prefix = false;

  return function (PouchDB) {
    PouchDB.adapter(ADAPTER_NAME, CapacitorSQLitePouch, true);
  };
}

// PouchDB core's revsDiff (the first step of every replication batch) and
// bulkGet call _getRevisionTree once per document, all in the same tick, and
// websql-core gives each call its own read transaction: one plugin call per
// document. Collect the ids requested in one tick and look them all up in
// one transaction with WHERE id IN (...).
const MAX_IDS_PER_QUERY = 500; // under SQLite's older 999 bound-args limit

function batchedRevisionTrees(db, fallback) {
  let pending = null; // id -> [callback]

  function flush() {
    const requests = pending;
    pending = null;
    const ids = [...requests.keys()];
    const found = new Map();
    db.readTransaction((tx) => {
      for (let i = 0; i < ids.length; i += MAX_IDS_PER_QUERY) {
        const chunk = ids.slice(i, i + MAX_IDS_PER_QUERY);
        const sql = `SELECT id, json AS metadata FROM ${DOC_STORE} WHERE id IN (${chunk.map(() => '?').join(',')})`;
        tx.executeSql(sql, chunk, (_tx, res) => {
          for (let r = 0; r < res.rows.length; r++) {
            const row = res.rows.item(r);
            found.set(row.id, row.metadata);
          }
        });
      }
    }, () => {
      // Fall back to one lookup per id, so each caller gets its own answer.
      requests.forEach((callbacks, id) => callbacks.forEach((cb) => fallback(id, cb)));
    }, () => {
      requests.forEach((callbacks, id) => {
        const metadata = found.get(id);
        callbacks.forEach((cb) => (metadata === undefined
          ? cb(createError(MISSING_DOC))
          : cb(null, safeJsonParse(metadata).rev_tree)));
      });
    });
  }

  return function getRevisionTree(docId, callback) {
    if (!pending) {
      pending = new Map();
      Promise.resolve().then(flush);
    }
    if (!pending.has(docId)) pending.set(docId, []);
    pending.get(docId).push(callback);
  };
}

export default capacitorSQLiteAdapter();
