#!/usr/bin/env node
// Runs PouchDB's upstream integration suite against the capacitor-sqlite
// adapter in headless Chromium, and prints a per-file summary.
//
//   npm run test:pouchdb [-- --files=basics,changes] [--grep=pattern] [--headed]
//                        [--verbose] [--timeout=minutes]
//                        [--adapter=idb|indexeddb]  (baseline comparison)
//
// Env: COUCH_HOST (default http://admin:harness@localhost:5985), the
// throwaway CouchDB used by remote/replication tests.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(here, '../../../..');
const generated = join(here, '.generated');

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, v] = a.replace(/^--/, '').split('=');
  return [k, v ?? true];
}));
const couchHost = process.env.COUCH_HOST ?? 'http://admin:harness@localhost:5985';

// 1. Bundle upstream's CommonJS test utils for the browser (upstream uses
//    browserify), swapping its internal pouchdb-for-coverage for our shim.
mkdirSync(generated, { recursive: true });
await build({
  entryPoints: [join(here, 'upstream/integration/utils.js')],
  outfile: join(generated, 'utils-bundle.js'),
  bundle: true,
  format: 'iife',
  platform: 'browser',
  define: { global: 'globalThis' },
  logLevel: 'warning',
  plugins: [{
    name: 'coverage-shim',
    setup(b) {
      b.onResolve({ filter: /pouchdb-for-coverage$/ },
        () => ({ path: join(here, 'coverage-shim.js') }));
    },
  }],
});

// 2. Serve the project with the app's Vite config, rooted at the project.
const server = await createServer({
  configFile: join(projectRoot, 'vite.config.ts'),
  root: projectRoot,
  publicDir: join(projectRoot, 'src/public'),
  server: { port: 5180, strictPort: false },
  logLevel: 'warn',
});
await server.listen();
const { port } = server.httpServer.address();

const query = new URLSearchParams({ couchHost });
if (args.files) query.set('files', args.files);
if (args.grep) query.set('grep', args.grep);
const expectedAdapter = args.adapter ?? 'capacitor-sqlite';
if (args.adapter) query.set('adapter', args.adapter);
const url = `http://localhost:${port}/${relative(projectRoot, here)}/index.html?${query}`;

// 3. Run it.
const browser = await chromium.launch({ headless: !args.headed });
const page = await browser.newPage();
page.on('pageerror', (err) => console.error('[pageerror]', err.message));
page.on('response', (r) => { if (r.status() >= 400 && !r.url().includes(':5985')) console.error('[http]', r.status(), r.url()); });
if (args.verbose) page.on('console', (m) => console.log(`[console.${m.type()}]`, m.text()));

const started = Date.now();
console.log(`Running ${url.replace(/\/\/[^@]*@/, '//***@')}`);
await page.goto(url);

// Overall limit (minutes) so a hung adapter can't stall the run forever.
const deadline = started + Number(args.timeout ?? 30) * 60_000;

let lastCount = -1;
let results;
for (;;) {
  results = await page.evaluate(() => window.__suiteResults);
  if (results?.done) break;
  if (Date.now() > deadline) {
    console.error(`Timed out after ${args.timeout ?? 30} minutes; partial results follow.`);
    results = { ...(results ?? { passes: [], failures: [], pending: [] }), timedOut: true };
    break;
  }
  const count = results ? results.passes.length + results.failures.length : 0;
  if (count !== lastCount && count % 100 === 0) {
    process.stdout.write(`  ${count} tests run…\n`);
  }
  lastCount = count;
  await new Promise((r) => setTimeout(r, 1000));
}
const seconds = ((Date.now() - started) / 1000).toFixed(0);

if (!args.headed) await browser.close();
await server.close();

writeFileSync(join(generated, 'report.json'), JSON.stringify(results, null, 2));

if (results.fatal) {
  console.error('Harness failed to start:\n', results.fatal);
  process.exit(2);
}

if (results.localAdapter !== expectedAdapter) {
  console.error(`Local databases used the "${results.localAdapter}" adapter, not ${expectedAdapter}.`);
  process.exit(2);
}
console.log(`Local adapter: ${results.localAdapter}`);

// 4. Summarise per upstream file (top-level describe title).
const byFile = new Map();
const bump = (t, key) => {
  const f = t.file ?? '(unknown)';
  if (!byFile.has(f)) byFile.set(f, { pass: 0, fail: 0, pending: 0 });
  byFile.get(f)[key] += 1;
};
results.passes.forEach((t) => bump(t, 'pass'));
results.failures.forEach((t) => bump(t, 'fail'));
results.pending.forEach((t) => bump(t, 'pending'));

console.log('\nSuite'.padEnd(46) + 'pass  fail  pending');
for (const [file, c] of byFile) {
  console.log(`${file.slice(0, 44).padEnd(45)}${String(c.pass).padStart(4)}  ${String(c.fail).padStart(4)}  ${String(c.pending).padStart(7)}`);
}
const total = (k) => results[k].length;
console.log(`\n${total('passes')} passed, ${total('failures')} failed, ${total('pending')} pending in ${seconds}s`);
console.log(`Full report: ${relative(projectRoot, join(generated, 'report.json'))}`);

// Failures that also happen on PouchDB's own adapters are listed (with
// reasons) in known-failures.json and don't fail the run.
const known = JSON.parse(readFileSync(join(here, 'known-failures.json'), 'utf8')).failures;
const isKnown = (f) => known.some((k) => f.title.endsWith(k.title));
const expected = results.failures.filter(isKnown);
const unexpected = results.failures.filter((f) => !isKnown(f));

if (expected.length) {
  console.log(`\nKnown failures (also fail on PouchDB's own adapters; see known-failures.json): ${expected.length}`);
  for (const f of expected) console.log(`  ~ ${f.title}`);
}
if (unexpected.length) {
  console.log(`\nUnexpected failures: ${unexpected.length}`);
  for (const f of unexpected) console.log(`  ✗ ${f.title}\n      ${f.error}`);
}
process.exit(unexpected.length || results.timedOut ? 1 : 0);
