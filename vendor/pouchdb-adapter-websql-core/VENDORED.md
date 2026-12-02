# Vendored: pouchdb-adapter-websql-core

Copied from the PouchDB monorepo because the current version is not
published to npm (npm only has 7.0.0, which predates PouchDB 9).

| | |
|---|---|
| Upstream | https://github.com/pouchdb/pouchdb/tree/master/packages/node_modules/pouchdb-adapter-websql-core |
| Commit | `f1212d0c138dd6ad7440fc17152d5429b1df5ead` (2026-11-30) |
| Copied | 2026-12-02 |
| Licence | Apache-2.0 (see `LICENSE`) |
| Local changes | None — `src/` is byte-for-byte upstream |

## Dependencies

`src/` imports from `pouchdb-adapter-utils`, `pouchdb-binary-utils`,
`pouchdb-errors`, `pouchdb-json`, `pouchdb-merge` and `pouchdb-utils`.
Upstream's `package.json` still says `^7.2.2`, but in the monorepo these
are built at the PouchDB version. They are pinned in our `package.json` at
exactly the PouchDB version we use (9.0.0); these packages are
"semver-free", so keep them in lock-step with `pouchdb-browser`.

## Updating

1. Diff upstream `src/` at the new commit against this copy
   (also check `pouchdb-adapter-nodesqlite/src/index.js`, which our
   adapter mirrors).
2. Copy the new `src/` over, re-apply any local changes, and update the
   commit/date above.
3. Re-run the adapter test suite.
