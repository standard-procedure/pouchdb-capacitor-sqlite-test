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
