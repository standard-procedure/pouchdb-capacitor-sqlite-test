// Mirrors the result object @neighbourhoodie/websql expects from exec().
function result(error, insertId, rowsAffected, rows) {
  return { error, insertId, rowsAffected, rows };
}

// Same heuristic as @neighbourhoodie/websql's own SQLiteDatabase.
const isSelect = (sql) => /^\s*SELECT\b/i.test(sql);

// The plugin rejects with strings on some platforms; WebSQL callers expect
// Error objects with a message.
const toError = (err) => (err instanceof Error ? err : new Error(String(err)));

// Matches the error @neighbourhoodie/websql's SQLiteDatabase returns.
const readOnlyError = () =>
  new Error('could not prepare statement (23 not authorized)');

// The iOS plugin truncates bound strings at the first NUL (and sql.js
// truncates returned ones), so NUL never reaches SQLite: escape it the same
// way websql-core escapes attachment data. The encoding is prefix-free and
// order-preserving, so comparisons and ORDER BY behave as on the raw strings.
const NEEDS_ESCAPE = /[\u0000-\u0002]/;

const escapeString = (s) => s
  .replace(/\u0002/g, '\u0002\u0002')
  .replace(/\u0001/g, '\u0001\u0002')
  .replace(/\u0000/g, '\u0001\u0001');

const unescapeString = (s) => s.replace(
  /\u0001\u0001|\u0001\u0002|\u0002\u0002/g,
  (pair) => ({ '\u0001\u0001': '\u0000', '\u0001\u0002': '\u0001', '\u0002\u0002': '\u0002' })[pair],
);

const escapeArgs = (args = []) => args.map((a) =>
  (typeof a === 'string' && NEEDS_ESCAPE.test(a) ? escapeString(a) : a));

function unescapeRows(rows = []) {
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      const v = row[key];
      if (typeof v === 'string' && (v.includes('\u0001') || v.includes('\u0002'))) {
        row[key] = unescapeString(v);
      }
    }
  }
  return rows;
}

async function runOne(db, sql, rawArgs, readOnly) {
  const args = escapeArgs(rawArgs);
  if (isSelect(sql)) {
    const { values } = await db.query(sql, args);
    return result(null, undefined, 0, unescapeRows(values));
  }
  if (readOnly) {
    return result(readOnlyError());
  }
  // transaction=false: the WebSQL layer sends its own BEGIN/END.
  const { changes } = await db.run(sql, args, false);
  return result(null, changes.lastId, changes.changes, []);
}

// --- Insert batching -------------------------------------------------------
//
// Every plugin call is a round trip over the native bridge (~0.2 ms), and
// websql-core issues ~3 statements per document, so bulk writes are
// bridge-bound. Runs of single-row INSERTs in one exec() batch are sent with
// executeSet instead: one call per run of same-table inserts, inside a
// SAVEPOINT.
//
// executeSet only reports the total rows changed and the last rowid, so
// per-statement results are derived: each statement inserted one row
// (checked: total === count), and rowids within a run on one table are
// consecutive. That holds because exec() batches run one at a time and the
// inserts don't supply their own rowid/INTEGER PRIMARY KEY (websql-core's
// by-sequence insert leaves `seq` to AUTOINCREMENT). If the set fails or the
// count doesn't match - e.g. the UNIQUE violation websql-core recovers from
// (pouchdb#1638) - roll back to the savepoint and replay one statement at a
// time, so results and errors are exactly as without batching.
//
// Only plain `INSERT INTO t (cols) VALUES (...)` is batched: not INSERT OR …
// (rows may be skipped), INSERT … SELECT (several rows), UPDATE or DELETE
// (websql-core reads their rowsAffected).
const SINGLE_ROW_INSERT =
  /^\s*INSERT\s+INTO\s+('[^']+'|"[^"]+"|`[^`]+`|\[[^\]]+\]|[^\s(]+)\s*\([^()]*\)\s*VALUES\s*\([^()]*\)\s*;?\s*$/i;
const SAVEPOINT = 'capacitor_sqlite_batch';

const insertTable = (sql) => SINGLE_ROW_INSERT.exec(sql)?.[1];

async function runOneSafely(db, sql, args, readOnly) {
  try {
    return await runOne(db, sql, args, readOnly);
  } catch (err) {
    return result(toError(err));
  }
}

async function runInsertBatch(db, batch) {
  // Consecutive inserts into the same table share one executeSet.
  const groups = [];
  for (const q of batch) {
    const last = groups[groups.length - 1];
    if (last && last.table === q.table) last.items.push(q);
    else groups.push({ table: q.table, items: [q] });
  }

  await db.run(`SAVEPOINT ${SAVEPOINT}`, [], false);
  let results;
  try {
    results = [];
    for (const { items } of groups) {
      const { changes } = await db.executeSet(
        items.map((q) => ({ statement: q.sql, values: escapeArgs(q.args) })),
        false,
      );
      if (changes.changes !== items.length) {
        throw new Error(`batch changed ${changes.changes} rows, expected ${items.length}`);
      }
      const firstId = changes.lastId - items.length + 1;
      items.forEach((_, i) => results.push(result(null, firstId + i, 1, [])));
    }
  } catch {
    await db.run(`ROLLBACK TO ${SAVEPOINT}`, [], false);
    results = [];
    for (const q of batch) {
      results.push(await runOneSafely(db, q.sql, q.args, false));
    }
  }
  await db.run(`RELEASE ${SAVEPOINT}`, [], false);
  return results;
}

export function createDatabaseClass(sqlite) {
  // One plugin connection per database name, opened on first use and shared
  // by every instance (the plugin allows only one connection per name).
  const connections = new Map();

  const create = (name) =>
    sqlite.createConnection(name, false, 'no-encryption', 1, false);

  // Native connections outlive a WebView reload, but SQLiteConnection (and
  // this map) start empty, so createConnection then fails for any database
  // that was open before the reload. Close that one leftover native
  // connection via the raw plugin and try again. (Not
  // checkConnectionsConsistency(): that would also close connections the
  // app opened through its own SQLiteConnection.)
  async function createConnection(name) {
    try {
      return await create(name);
    } catch (err) {
      try {
        await sqlite.sqlite.closeConnection({ database: name, readonly: false });
      } catch {
        throw err; // nothing to close: the original error stands
      }
      return create(name);
    }
  }

  function connect(name) {
    if (!connections.has(name)) {
      const opening = (async () => {
        const db = await createConnection(name);
        await db.open();
        return db;
      })();
      // Don't cache a failed open, so a later call can retry.
      opening.catch(() => connections.delete(name));
      connections.set(name, opening);
    }
    return connections.get(name);
  }

  return class CapacitorSQLiteDatabase {
    constructor(name) {
      this.name = name;
    }

    exec(queries, readOnly, callback) {
      this._run(queries, readOnly).then(
        (results) => callback(null, results),
        (err) => callback(err),
      );
    }

    async _run(queries, readOnly) {
      const db = await connect(this.name);
      const results = [];
      let i = 0;
      while (i < queries.length) {
        // Collect a run of batchable inserts starting here.
        const batch = [];
        while (!readOnly && i + batch.length < queries.length) {
          const q = queries[i + batch.length];
          const table = insertTable(q.sql);
          if (!table) break;
          batch.push({ ...q, table });
        }
        if (batch.length > 1) {
          results.push(...await runInsertBatch(db, batch));
          i += batch.length;
        } else {
          const { sql, args } = queries[i];
          results.push(await runOneSafely(db, sql, args, readOnly));
          i += 1;
        }
      }
      return results;
    }
  };
}
