# Vendored: PouchDB integration tests

Copied unmodified from the PouchDB monorepo so we can run upstream's own
integration suite against the capacitor-sqlite adapter.

| | |
|---|---|
| Upstream | https://github.com/pouchdb/pouchdb/tree/master/tests |
| Commit | `f1212d0c138dd6ad7440fc17152d5429b1df5ead` (2026-11-30), same as `vendor/pouchdb-adapter-websql-core` |
| Copied | 2026-12-02 |
| Licence | Apache-2.0 (see `LICENSE`) |
| Files | `common-utils.js`, `integration/utils.js`, `integration/test.*.js`, `integration/deps/bigimage.js` |
| Local changes | None. `package.json` (`"type": "commonjs"`) is ours. |

These are master's tests run against PouchDB 9.0.0, so tests for
post-9.0.0 features fail on every adapter; those are listed in
`../known-failures.json`.

The harness around them (`../index.html`, `../harness.js`, `../run.mjs`,
`../coverage-shim.js`) replaces upstream's `bin/test-browser.js`,
browserify'd `utils-bundle.js` and `pouchdb-for-coverage` build.

## Updating

Copy the same files from a newer commit (keep it in step with the
vendored websql-core), update the commit above, and re-run
`npm run test:pouchdb` and `npm run test:pouchdb -- --adapter=indexeddb`
to refresh `known-failures.json`.
