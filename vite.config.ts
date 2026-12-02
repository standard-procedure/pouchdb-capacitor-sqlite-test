import { copyFileSync, mkdirSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

// jeep-sqlite (the web implementation of @capacitor-community/sqlite) loads
// sql.js's WebAssembly binary from `assets/sql-wasm.wasm` at runtime. Copy it
// into Vite's public dir so it is served in dev and emitted into dist/.
function copySqlWasm(): Plugin {
  return {
    name: 'copy-sql-wasm',
    buildStart() {
      mkdirSync('src/public/assets', { recursive: true });
      copyFileSync(
        'node_modules/sql.js/dist/sql-wasm.wasm',
        'src/public/assets/sql-wasm.wasm',
      );
    },
  };
}

export default defineConfig({
  root: './src',
  plugins: [copySqlWasm()],
  build: {
    outDir: '../dist',
    minify: false,
    emptyOutDir: true,
  },
});
