// Compares capacitor-sqlite with PouchDB's IndexedDB adapters on the
// current platform. Run via: npm run test:pouchdb -- --bench [--device=…]
//
// URL params: couchHost, source (CouchDB db to replicate from),
//   adapters=capacitor-sqlite,indexeddb,idb  docs=5000  puts=200  runs=1
import { SQLiteDBConnection } from '@capacitor-community/sqlite';
import { Capacitor } from '@capacitor/core';
import { SplashScreen } from '@capacitor/splash-screen';
import PouchDB from 'pouchdb-browser';
import IndexedDBAdapter from 'pouchdb-adapter-indexeddb';

import '../setup.js'; // jeep-sqlite on web; no-op on native
import CapacitorSQLiteAdapter from '../../src/index.js';
import { makeDoc } from './docs.js';

PouchDB.plugin(CapacitorSQLiteAdapter);
PouchDB.plugin(IndexedDBAdapter);

const params = new URLSearchParams(location.search);
const adapters = (params.get('adapters') ?? 'capacitor-sqlite,indexeddb,idb').split(',');
const DOCS = Number(params.get('docs') ?? 5000);
const PUTS = Number(params.get('puts') ?? 200);
const RUNS = Number(params.get('runs') ?? 1);
// Replication is measured once per batch_size (PouchDB's default is 100).
const BATCH_SIZES = (params.get('batchSizes') ?? '100,500').split(',').map(Number);
const remoteUrl = `${params.get('couchHost')}/${params.get('source')}`;

const logEl = document.getElementById('log');
const log = (line) => { logEl.textContent += `${line}\n`; console.log(line); };
const report = (body) => fetch('/__suite-results', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
}).catch(() => {});

// Count native plugin round trips (only capacitor-sqlite makes any).
const calls = { query: 0, run: 0 };
for (const method of ['query', 'run']) {
  const original = SQLiteDBConnection.prototype[method];
  SQLiteDBConnection.prototype[method] = function (...args) {
    calls[method] += 1;
    return original.apply(this, args);
  };
}

// Main-thread responsiveness: a 16 ms timer runs during each scenario and
// we record how late it fires. Long JS-thread work (JSON, bridge
// serialisation) shows up as lag; waiting on native work doesn't.
function lagMonitor() {
  const INTERVAL = 16;
  let last = performance.now();
  let max = 0;
  let over50 = 0;
  const id = setInterval(() => {
    const now = performance.now();
    const lag = now - last - INTERVAL;
    if (lag > max) max = lag;
    if (lag > 50) over50 += 1;
    last = now;
  }, INTERVAL);
  return () => {
    clearInterval(id);
    return { maxLagMs: Math.round(max), stallsOver50ms: over50 };
  };
}

async function measure(fn) {
  calls.query = 0;
  calls.run = 0;
  const stopLag = lagMonitor();
  const start = performance.now();
  const detail = await fn();
  return {
    ms: Math.round(performance.now() - start),
    pluginCalls: calls.query + calls.run,
    ...stopLag(),
    ...detail,
  };
}

let n = 0;
const freshDb = (adapter) =>
  new PouchDB(`bench_${adapter.replace(/\W/g, '_')}_${Date.now()}_${n++}`, { adapter });

async function scenarios(adapter) {
  const out = {};

  const db = freshDb(adapter);
  const docs = Array.from({ length: DOCS }, (_, i) => makeDoc(i));
  out.bulkInsert = await measure(async () => {
    const res = await db.bulkDocs(docs);
    return { errors: res.filter((r) => r.error).length };
  });
  log(`  bulkDocs ${DOCS}: ${out.bulkInsert.ms} ms`);

  out.readAll = await measure(async () => {
    const res = await db.allDocs({ include_docs: true });
    return { rows: res.rows.length };
  });
  log(`  allDocs include_docs: ${out.readAll.ms} ms`);

  out.sequentialPuts = await measure(async () => {
    for (let i = 0; i < PUTS; i += 1) {
      await db.put(makeDoc(DOCS + i));
    }
    return {};
  });
  out.sequentialPuts.msPerPut = +(out.sequentialPuts.ms / PUTS).toFixed(2);
  log(`  ${PUTS} sequential puts: ${out.sequentialPuts.ms} ms (${out.sequentialPuts.msPerPut} ms/put)`);
  await db.destroy();

  for (const batchSize of BATCH_SIZES) {
    const key = batchSize === 100 ? 'replicateFromCouch' : `replicateFromCouch_b${batchSize}`;
    const target = freshDb(adapter);
    out[key] = await measure(async () => {
      const res = await PouchDB.replicate(
        new PouchDB(remoteUrl, { skip_setup: true }), target, { batch_size: batchSize },
      );
      return { docsWritten: res.docs_written, ok: res.ok, batchSize };
    });
    log(`  replicate ${out[key].docsWritten} docs from CouchDB, batch_size ${batchSize}: ${out[key].ms} ms`);
    await target.destroy();
  }

  return out;
}

async function main() {
  if (Capacitor.isNativePlatform()) await SplashScreen.hide();
  const results = {
    bench: true,
    platform: Capacitor.getPlatform(),
    userAgent: navigator.userAgent,
    docs: DOCS, puts: PUTS, runs: RUNS,
    adapters: {},
  };
  log(`Platform: ${results.platform}`);

  for (const adapter of adapters) {
    results.adapters[adapter] = [];
    for (let run = 1; run <= RUNS; run += 1) {
      log(`${adapter} (run ${run}/${RUNS})`);
      results.adapters[adapter].push(await scenarios(adapter));
      report({ progress: true, passes: 0, failures: 0, current: `${adapter} run ${run} done` });
    }
  }
  results.done = true;
  report(results);
  log('Done.');
}

main().catch((err) => {
  log(`FAILED: ${err.stack ?? err}`);
  report({ bench: true, fatal: err.stack ?? String(err), done: true });
});
