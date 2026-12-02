// PouchDB adapter backed by @capacitor-community/sqlite.
//
// Mirrors upstream's pouchdb-adapter-nodesqlite: the vendored WebSQL core
// adapter, given an openDatabase() built by @neighbourhoodie/websql's custom
// entry point around our plugin-backed database class.
import { CapacitorSQLite, SQLiteConnection } from '@capacitor-community/sqlite';
import customOpenDatabase from '@neighbourhoodie/websql/custom';

import CoreWebsqlPouch from '../../../vendor/pouchdb-adapter-websql-core/src/index.js';
import { createDatabaseClass } from './CapacitorSQLiteDatabase.js';

export const ADAPTER_NAME = 'capacitor-sqlite';

// Builds a PouchDB plugin that registers the adapter, using the given
// SQLiteConnection (one is created if not supplied).
export function capacitorSQLiteAdapter(
  sqlite = new SQLiteConnection(CapacitorSQLite),
) {
  const openDatabase = customOpenDatabase(createDatabaseClass(sqlite));

  function CapacitorSQLitePouch(opts, callback) {
    CoreWebsqlPouch.call(this, { websql: openDatabase, ...opts }, callback);
  }
  CapacitorSQLitePouch.valid = () => true;
  CapacitorSQLitePouch.use_prefix = false;

  return function (PouchDB) {
    PouchDB.adapter(ADAPTER_NAME, CapacitorSQLitePouch, true);
  };
}

export default capacitorSQLiteAdapter();
