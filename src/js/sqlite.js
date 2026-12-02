import { Capacitor } from '@capacitor/core';
import { CapacitorSQLite, SQLiteConnection } from '@capacitor-community/sqlite';

export const sqlite = new SQLiteConnection(CapacitorSQLite);

// On native platforms the plugin talks to the OS's SQLite directly. In the
// browser it is backed by jeep-sqlite (sql.js persisted to IndexedDB), which
// must be present in the DOM and initialised before any connection is made.
export async function initSQLite() {
  if (Capacitor.getPlatform() === 'web') {
    const { defineCustomElements } = await import('jeep-sqlite/loader');
    defineCustomElements(window);
    const jeep = document.createElement('jeep-sqlite');
    document.body.appendChild(jeep);
    await customElements.whenDefined('jeep-sqlite');
    await sqlite.initWebStore();
  }
  const { value } = await sqlite.echo('ok');
  return value;
}
