'use strict';

// Our own adapter tests, written in the same style as upstream's so the
// harness can run them in Chromium and on iOS/Android devices alike.
// Globals: PouchDB, testUtils, should, assert, __sqlite (SQLiteConnection),
// __sqlitePlugin (the raw CapacitorSQLite plugin).

describe('capacitor-sqlite: plugin string handling', function () {
  var name;
  var conn;

  beforeEach(async function () {
    name = testUtils.safeRandomDBName();
    conn = await __sqlite.createConnection(name, false, 'no-encryption', 1, false);
    await conn.open();
  });

  afterEach(async function () {
    await __sqlite.closeConnection(name, false);
  });

  // Records the plugin behaviour our NUL escaping works around: the iOS
  // plugin truncates bound strings at the first NUL. If this starts failing
  // on iOS, the plugin has been fixed and the escaping in
  // CapacitorSQLiteDatabase may no longer be needed.
  // (hex() rather than length(): SQLite's length() stops at the first NUL.)
  it('binds NUL-containing strings intact, except on iOS', async function () {
    var res = await conn.query('SELECT hex(?) AS h', ['\u0000foo']);
    var ios = window.Capacitor && window.Capacitor.getPlatform() === 'ios';
    res.values[0].h.should.equal(ios ? '' : '00666F6F');
  });
});

describe('capacitor-sqlite: database names', function () {
  it('opens a plugin connection for a database named __proto__', async function () {
    var conn = await __sqlite.createConnection('__proto__', false, 'no-encryption', 1, false);
    try {
      await conn.open();
      var res = await conn.query('SELECT 1 AS one', []);
      res.values[0].one.should.equal(1);
    } finally {
      await __sqlite.closeConnection('__proto__', false);
    }
  });
});

describe('capacitor-sqlite: after a WebView reload', function () {
  // Native connections outlive a page reload, but the JS SQLiteConnection
  // (and our adapter) start empty. Simulate that by opening the native
  // connection directly through the plugin, behind SQLiteConnection's back.
  it('opens a database whose native connection is still open', async function () {
    var name = testUtils.safeRandomDBName();
    await __sqlitePlugin.createConnection({
      database: name, encrypted: false, mode: 'no-encryption', version: 1, readonly: false,
    });
    await __sqlitePlugin.open({ database: name, readonly: false });

    var db = new PouchDB(name);
    await db.put({ _id: 'x' });
    (await db.get('x'))._id.should.equal('x');
    await db.destroy();
  });
});

describe('capacitor-sqlite: document ids', function () {
  var dbName;

  beforeEach(function () {
    dbName = testUtils.safeRandomDBName();
  });

  afterEach(function () {
    return new PouchDB(dbName).destroy();
  });

  it('keeps ids that differ only after a NUL distinct', async function () {
    var db = new PouchDB(dbName);
    await db.put({ _id: '\u0000' });
    await db.put({ _id: '\u0000foo' });
    var res = await db.allDocs();
    res.rows.map(function (r) { return r.id; })
      .should.deep.equal(['\u0000', '\u0000foo']);
    (await db.get('\u0000foo'))._id.should.equal('\u0000foo');
  });
});

// Insert batching goes through the plugin's executeSet + SAVEPOINT, whose
// error handling is native code; check it on each platform.
describe('capacitor-sqlite: insert batching', function () {
  var Db = null;
  var db;

  function exec(queries, readOnly) {
    return new Promise(function (resolve, reject) {
      db.exec(queries, !!readOnly, function (err, res) { return err ? reject(err) : resolve(res); });
    });
  }
  function insert(table, v) {
    return { sql: 'INSERT INTO ' + table + ' (v) VALUES (?)', args: [v] };
  }

  beforeEach(function () {
    Db = Db || __createDatabaseClass(__sqlite);
    db = new Db(testUtils.safeRandomDBName());
  });

  it('returns per-table insertIds for a batch spanning tables', async function () {
    await exec([
      { sql: 'CREATE TABLE a (id INTEGER PRIMARY KEY AUTOINCREMENT, v TEXT)', args: [] },
      { sql: 'CREATE TABLE b (id INTEGER PRIMARY KEY AUTOINCREMENT, v TEXT)', args: [] },
      insert('b', 'seed'),
    ]);
    var res = await exec([insert('a', 'a1'), insert('a', 'a2'), insert('b', 'b1'), insert('b', 'b2')]);
    res.map(function (r) { return [r.error, r.insertId, r.rowsAffected]; })
      .should.deep.equal([[null, 1, 1], [null, 2, 1], [null, 2, 1], [null, 3, 1]]);
  });

  it('keeps per-statement results when one insert in a batch fails', async function () {
    await exec([{ sql: 'CREATE TABLE t (v TEXT UNIQUE)', args: [] }]);
    var res = await exec([insert('t', 'a'), insert('t', 'b'), insert('t', 'a'), insert('t', 'c')]);
    var sel = await exec([{ sql: 'SELECT v FROM t ORDER BY v', args: [] }]);
    res.map(function (r) { return r.error === null; }).should.deep.equal([true, true, false, true]);
    sel[0].rows.map(function (r) { return r.v; }).should.deep.equal(['a', 'b', 'c']);
  });

  it('rolls a batch back with an outer ROLLBACK', async function () {
    await exec([{ sql: 'CREATE TABLE t (v TEXT)', args: [] }]);
    await exec([{ sql: 'BEGIN;', args: [] }, insert('t', 'x'), insert('t', 'y'), { sql: 'ROLLBACK;', args: [] }]);
    var sel = await exec([{ sql: 'SELECT COUNT(*) AS n FROM t', args: [] }]);
    sel[0].rows.should.deep.equal([{ n: 0 }]);
  });
});

// Select batching sends one UNION ALL query to the platform's SQLite build.
describe('capacitor-sqlite: select batching', function () {
  var Db = null;
  var db;

  function exec(queries) {
    return new Promise(function (resolve, reject) {
      db.exec(queries, true, function (err, res) { return err ? reject(err) : resolve(res); });
    });
  }
  function write(queries) {
    return new Promise(function (resolve, reject) {
      db.exec(queries, false, function (err, res) { return err ? reject(err) : resolve(res); });
    });
  }
  function lookup(id) {
    return { sql: 'SELECT json FROM t WHERE id = ?', args: [id] };
  }

  beforeEach(async function () {
    Db = Db || __createDatabaseClass(__sqlite);
    db = new Db(testUtils.safeRandomDBName());
    await write([{ sql: 'CREATE TABLE t (id TEXT PRIMARY KEY, grp TEXT, json TEXT)', args: [] }]
      .concat([['a', 'g1'], ['b', 'g1'], ['c', 'g2'], ['\u0000x', 'g3']].map(function (r) {
        return { sql: 'INSERT INTO t (id, grp, json) VALUES (?, ?, ?)', args: [r[0], r[1], 'j:' + r[0]] };
      })));
  });

  it('returns each lookup its own rows', async function () {
    var res = await exec(['a', 'missing', 'c', '\u0000x'].map(lookup));
    res.map(function (r) { return r.rows; }).should.deep.equal([
      [{ json: 'j:a' }], [], [{ json: 'j:c' }], [{ json: 'j:\u0000x' }],
    ]);
  });

  it('keeps multi-row results apart', async function () {
    var res = await exec(['g1', 'g2', 'none'].map(function (g) {
      return { sql: 'SELECT id FROM t WHERE grp = ?', args: [g] };
    }));
    res.map(function (r) { return r.rows.map(function (x) { return x.id; }).sort(); })
      .should.deep.equal([['a', 'b'], ['c'], []]);
  });

  it('handles more lookups than fit in one combined query', async function () {
    var ids = [];
    for (var i = 0; i < 450; i++) { ids.push(i % 3 === 0 ? 'a' : 'nope' + i); }
    var res = await exec(ids.map(lookup));
    res.length.should.equal(450);
    res.forEach(function (r, i) { r.rows.length.should.equal(i % 3 === 0 ? 1 : 0); });
  });
});
