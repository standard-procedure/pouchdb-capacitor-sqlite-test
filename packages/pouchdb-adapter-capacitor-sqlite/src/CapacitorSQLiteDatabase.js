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
      for (const { sql, args } of queries) {
        try {
          results.push(await runOne(db, sql, args, readOnly));
        } catch (err) {
          results.push(result(toError(err)));
        }
      }
      return results;
    }
  };
}
