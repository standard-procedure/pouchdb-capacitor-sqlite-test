// Runs PouchDB's upstream integration tests in the browser against the
// capacitor-sqlite adapter (backed here by jeep-sqlite, the plugin's web
// implementation).
//
// URL params (in addition to upstream's, e.g. couchHost, grep):
//   files=basics,bulk_docs   upstream test.<name>.js files to load
//   adapter=indexeddb        run against another local adapter (baseline);
//                            default capacitor-sqlite
import PouchDB from 'pouchdb-browser';
import IndexedDBAdapter from 'pouchdb-adapter-indexeddb';

import '../setup.js'; // registers <jeep-sqlite> and initialises the web store
import CapacitorSQLiteAdapter, { ADAPTER_NAME } from '../../src/index.js';

export const DEFAULT_FILES = [
  'basics', 'bulk_docs', 'all_docs', 'changes', 'attachments',
  'conflicts', 'replication', 'local_docs',
];

const params = new URLSearchParams(location.search);
const files = params.get('files')?.split(',') ?? DEFAULT_FILES;
const adapter = params.get('adapter') ?? ADAPTER_NAME;

// Always-on upstream setup files, then the selected suites.
const scripts = [
  'test.setup_global_hooks.js',
  'test.aa.setup.js',
  ...files.map((f) => `test.${f}.js`),
];

const loadScript = (src) => new Promise((resolve, reject) => {
  const el = document.createElement('script');
  el.src = src;
  el.onload = resolve;
  el.onerror = () => reject(new Error(`failed to load ${src}`));
  document.body.append(el);
});

// Results collected for the Node runner (run.mjs).
const results = { passes: [], failures: [], pending: [], done: false };
window.__suiteResults = results;

const describeTest = (test, err) => ({
  file: test.file,
  title: test.fullTitle(),
  duration: test.duration,
  ...(err && { error: err.message, stack: err.stack }),
});

async function main() {
  PouchDB.plugin(CapacitorSQLiteAdapter);
  PouchDB.plugin(IndexedDBAdapter); // `idb` is built into pouchdb-browser

  // utils-bundle.js is upstream's tests/integration/utils.js, built by
  // run.mjs (upstream uses browserify for the same thing).
  await loadScript('../../.generated/utils-bundle.js');
  const { testUtils } = window;

  // Upstream's loader fetches dist/pouchdb.js; hand it our build instead.
  // (loadPouchDB calls it on the shared commonUtils object, which testUtils
  // inherits from.) loadPouchDB() then sets our adapter as preferred.
  Object.getPrototypeOf(testUtils).loadPouchDBForBrowser =
    () => Promise.resolve(PouchDB);
  window.PouchDB = await testUtils.loadPouchDB({ adapters: [adapter] });

  // Record which adapter local databases really get, so the runner can
  // refuse to report results that silently ran on IndexedDB.
  const probe = new window.PouchDB(`harness_probe_${Date.now()}`);
  results.localAdapter = probe.adapter;
  await probe.destroy();

  for (const src of scripts) {
    await loadScript(src);
  }

  const runner = mocha.run();
  let currentFile = null;
  runner.on('suite', (suite) => {
    if (suite.parent?.root) currentFile = suite.title;
  });
  runner.on('test', (test) => { test.file = currentFile; });
  runner.on('pass', (test) => results.passes.push(describeTest(test)));
  runner.on('fail', (test, err) => results.failures.push(describeTest(test, err)));
  runner.on('pending', (test) => results.pending.push(describeTest(test)));
  runner.on('end', () => { results.done = true; });
}

main().catch((err) => {
  results.fatal = err.stack ?? String(err);
  results.done = true;
  throw err;
});
