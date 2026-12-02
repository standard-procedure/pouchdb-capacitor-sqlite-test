#!/usr/bin/env node
// Runs PouchDB's upstream integration suite against the capacitor-sqlite
// adapter and prints a per-file summary.
//
// In headless Chromium (plugin web build, jeep-sqlite):
//   npm run test:pouchdb [-- --files=basics,changes] [--grep=pattern] [--headed]
//                        [--adapter=idb|indexeddb]  (baseline comparison)
//
// On a booted iOS simulator / Android emulator (native plugin):
//   npm run test:pouchdb -- --device=ios|android [--target=<device id>]
//
// Benchmark instead of the suite (any of the above targets):
//   npm run test:pouchdb -- --bench [--device=…] [--docs=5000] [--puts=200] [--batchSizes=100,500]
//                           [--runs=1] [--adapters=capacitor-sqlite,indexeddb,idb]
//
// Common: [--verbose] [--timeout=minutes] [--stall=minutes without progress, default 10]
//
// Env: COUCH_HOST (default http://admin:harness@localhost:5985), the
// throwaway CouchDB used by remote/replication tests.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import { createServer } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(here, '../../../..');
const generated = join(here, '.generated');
const PORT = 5180;

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, ...v] = a.replace(/^--/, '').split('=');
  return [k, v.length ? v.join('=') : true];
}));
const device = args.device; // 'ios' | 'android' | undefined
if (device && !['ios', 'android'].includes(device)) {
  console.error('--device must be ios or android');
  process.exit(2);
}
const expectedAdapter = args.adapter ?? 'capacitor-sqlite';
const timeoutMinutes = Number(args.timeout ?? (device ? 60 : 30));

// The iOS simulator shares the Mac's network, and on Android we
// `adb reverse` the ports, so the device reaches Vite and CouchDB on
// localhost either way.
const hostName = 'localhost';
const couchHost = process.env.COUCH_HOST ?? 'http://admin:harness@localhost:5985';

const adb = join(process.env.ANDROID_HOME ?? join(homedir(), 'Library/Android/sdk'),
  'platform-tools/adb');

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

// 2. Serve the project with the app's Vite config, rooted at the project,
//    plus an endpoint the harness page POSTs progress and results to.
let finish;
const finished = new Promise((r) => { finish = r; });
let lastHeard = Date.now();
const resultsEndpoint = {
  name: 'suite-results',
  configureServer(server) {
    server.middlewares.use('/__suite-results', (req, res) => {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        res.end('ok');
        const data = JSON.parse(body);
        lastHeard = Date.now();
        if (data.progress) {
          const n = data.passes + data.failures;
          console.log(`  ${n} run (${data.failures} failed)… ${data.current ?? ''}`.slice(0, 160));
        } else {
          finish(data);
        }
      });
    });
  },
};

const server = await createServer({
  configFile: join(projectRoot, 'vite.config.ts'),
  root: projectRoot,
  publicDir: join(projectRoot, 'src/public'),
  plugins: [resultsEndpoint],
  // No HMR or file watching: editing code mid-run must not reload the page.
  server: { port: PORT, strictPort: true, host: device ? true : 'localhost', hmr: false, watch: null },
  logLevel: 'warn',
});
await server.listen();

const query = new URLSearchParams({ couchHost });
for (const key of ['files', 'grep', 'adapter', 'docs', 'puts', 'runs', 'adapters', 'batchSizes']) {
  if (args[key]) query.set(key, args[key]);
}
let pagePath = relative(projectRoot, here);
if (args.bench) {
  pagePath = relative(projectRoot, join(here, '../bench'));
  query.set('source', await seedBenchSource(Number(args.docs ?? 5000)));
}
const url = `http://${hostName}:${PORT}/${pagePath}/index.html?${query}`;

// The benchmark replicates from a CouchDB db of N generated docs; create it
// once and reuse it on later runs.
async function seedBenchSource(count) {
  const { makeDoc } = await import('../bench/docs.js');
  const { origin, username, password } = new URL(couchHost);
  const auth = { authorization: `Basic ${btoa(`${decodeURIComponent(username)}:${decodeURIComponent(password)}`)}` };
  const name = `bench-source-${count}`;
  const info = await fetch(`${origin}/${name}`, { headers: auth });
  if (info.ok && (await info.json()).doc_count === count) return name;
  await fetch(`${origin}/${name}`, { method: 'DELETE', headers: auth });
  await fetch(`${origin}/${name}`, { method: 'PUT', headers: auth });
  for (let i = 0; i < count; i += 1000) {
    const docs = Array.from({ length: Math.min(1000, count - i) }, (_, k) => makeDoc(i + k));
    const res = await fetch(`${origin}/${name}/_bulk_docs`, {
      method: 'POST', headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ docs }),
    });
    if (!res.ok) throw new Error(`seeding ${name} failed: ${res.status}`);
  }
  console.log(`Seeded CouchDB ${name} with ${count} docs`);
  return name;
}
const redact = (s) => s.replace(/\/\/[^@/]*@/g, '//***@').replace(/%2F%2F[^%]*%3A[^%]*%40/g, '%2F%2F***%40');

// 3. Run it, in Chromium or on the device.
const started = Date.now();
// Give up on the overall timeout, or when the page has sent nothing for
// --stall minutes (e.g. the app never loaded on the device). Pages report
// progress every 25 tests / every bench run.
const stallMinutes = Number(args.stall ?? 10);
let timeoutReason = '';
lastHeard = Date.now();
const timedOut = new Promise((r) => {
  setTimeout(() => { timeoutReason = `Timed out after ${timeoutMinutes} minutes with no final results.`; r(null); },
    timeoutMinutes * 60_000).unref();
  setInterval(() => {
    if (Date.now() - lastHeard > stallMinutes * 60_000) {
      timeoutReason = `No progress from the page for ${stallMinutes} minutes; giving up.`;
      r(null);
    }
  }, 15_000).unref();
});
let cleanup = async () => {};

const cap = (cmd, env = {}) => {
  const r = spawnSync('npx', ['cap', ...cmd], {
    cwd: projectRoot, stdio: args.verbose ? 'inherit' : 'pipe',
    env: { ...process.env, ...env }, encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error(`npx cap ${cmd.join(' ')} failed:\n${r.stderr ?? ''}${r.stdout ?? ''}`);
};

function bootedTarget() {
  if (args.target) return args.target;
  if (device === 'ios') {
    const { devices } = JSON.parse(execFileSync('xcrun', ['simctl', 'list', 'devices', 'booted', '-j'], { encoding: 'utf8' }));
    const booted = Object.values(devices).flat().find((d) => d.state === 'Booted');
    if (!booted) throw new Error('No booted iOS simulator');
    return booted.udid;
  }
  const line = execFileSync(adb, ['devices'], { encoding: 'utf8' })
    .split('\n').find((l) => /^emulator-\d+\s+device/.test(l));
  if (!line) throw new Error('No running Android emulator');
  return line.split(/\s+/)[0];
}

console.log(`Running ${redact(url)}`);
if (device) {
  const target = bootedTarget();
  if (device === 'android') {
    for (const port of [PORT, new URL(couchHost).port || '5984']) {
      execFileSync(adb, ['-s', target, 'reverse', `tcp:${port}`, `tcp:${port}`]);
    }
  }
  console.log(`Installing on ${device} ${target} with server.url pointing at the harness…`);
  cap(['copy', device], {
    CAP_SERVER_URL: url,
    ...(args.bench && { CAP_LOGGING: 'none' }),
  });
  cap(['run', device, '--no-sync', '--target', target]);

  // Put the app back to its bundled web assets afterwards.
  cleanup = async () => {
    console.log(`Restoring the app on ${target}…`);
    cap(['copy', device]);
    cap(['run', device, '--no-sync', '--target', target]);
  };
} else {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: !args.headed });
  const page = await browser.newPage();
  page.on('pageerror', (err) => console.error('[pageerror]', err.message));
  page.on('response', (r) => {
    if (r.status() >= 400 && !r.url().includes(':5985')) console.error('[http]', r.status(), r.url());
  });
  if (args.verbose) page.on('console', (m) => console.log(`[console.${m.type()}]`, m.text()));
  await page.goto(url);
  cleanup = async () => { if (!args.headed) await browser.close(); };
}

let results = await Promise.race([finished, timedOut]);
const seconds = ((Date.now() - started) / 1000).toFixed(0);
await cleanup();
await server.close();

if (!results) {
  console.error(timeoutReason);
  process.exit(1);
}

const reportName = `${args.bench ? 'bench' : 'report'}-${device ?? args.adapter ?? 'chromium'}.json`;
writeFileSync(join(generated, reportName), JSON.stringify(results, null, 2));

if (results.fatal) {
  console.error('Harness failed to start:\n', results.fatal);
  process.exit(2);
}

if (args.bench) {
  printBench(results);
  console.log(`\nFull report: ${relative(projectRoot, join(generated, reportName))}`);
  process.exit(0);
}

function printBench(r) {
  const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  const firstRun = Object.values(r.adapters)[0][0];
  const rows = [
    ['bulkInsert', `bulkDocs ${r.docs}`],
    ['readAll', 'allDocs include_docs'],
    ['sequentialPuts', `${r.puts} sequential puts`],
    ...Object.keys(firstRun).filter((k) => k.startsWith('replicateFromCouch')).map((k) => [
      k, `replicate ${r.docs} (batch ${firstRun[k].batchSize ?? 100})`,
    ]),
  ];
  const names = Object.keys(r.adapters);
  console.log(`\nPlatform: ${r.platform}; median of ${r.runs} run(s), ms (plugin calls) [max main-thread lag ms]`);
  console.log('Scenario'.padEnd(32) + names.map((a) => a.padStart(26)).join(''));
  for (const [key, label] of rows) {
    const cells = names.map((a) => {
      const runs = r.adapters[a].map((x) => x[key]);
      const ms = median(runs.map((x) => x.ms));
      const pc = median(runs.map((x) => x.pluginCalls));
      const lag = median(runs.map((x) => x.maxLagMs ?? 0));
      return `${ms}${pc ? ` (${pc})` : ''} [${lag}]`.padStart(26);
    });
    console.log(label.padEnd(32) + cells.join(''));
  }
}

if (results.localAdapter !== expectedAdapter) {
  console.error(`Local databases used the "${results.localAdapter}" adapter, not ${expectedAdapter}.`);
  process.exit(2);
}
console.log(`Platform: ${results.platform}; local adapter: ${results.localAdapter}`);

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
console.log(`Full report: ${relative(projectRoot, join(generated, reportName))}`);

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
process.exit(unexpected.length ? 1 : 0);
