import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';
import { copySqlWasm, define } from './vite.config';

// Tests run in a real browser so @capacitor-community/sqlite uses its web
// implementation (jeep-sqlite + sql.js), the same code path as the app's
// web build.
export default defineConfig({
  define,
  plugins: [copySqlWasm()],
  publicDir: 'src/public',
  test: {
    include: ['packages/**/test/**/*.test.js'],
    setupFiles: ['packages/pouchdb-adapter-capacitor-sqlite/test/setup.js'],
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      instances: [{ browser: 'chromium' }],
    },
  },
});
