import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.c8online.experimental.pouchdbsqlite',
  appName: 'PouchDB Sqlite Harness',
  webDir: 'dist',
  plugins: {
    SplashScreen: {
      launchAutoHide: false,
    },
  },
};

// Device test runs (npm run test:pouchdb -- --device=ios|android) load the
// PouchDB suite harness from the Vite dev server instead of the bundled
// app. Only set while syncing for a test run; the runner re-syncs without
// it afterwards.
if (process.env.CAP_SERVER_URL) {
  config.server = { url: process.env.CAP_SERVER_URL, cleartext: true };
}

// Benchmark runs turn off Capacitor's per-call logging, which otherwise
// dominates plugin call timings in debug builds.
if (process.env.CAP_LOGGING) {
  config.loggingBehavior = process.env.CAP_LOGGING as CapacitorConfig['loggingBehavior'];
}

export default config;
