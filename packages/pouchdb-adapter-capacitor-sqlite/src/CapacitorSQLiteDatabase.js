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

async function runOne(db, sql, args, readOnly) {
  if (isSelect(sql)) {
    const { values } = await db.query(sql, args);
    return result(null, undefined, 0, values);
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

  function connect(name) {
    if (!connections.has(name)) {
      const opening = (async () => {
        const db = await sqlite.createConnection(
          name, false, 'no-encryption', 1, false);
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
