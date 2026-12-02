import { CapacitorSQLite, SQLiteConnection } from '@capacitor-community/sqlite';
import { defineCustomElements } from 'jeep-sqlite/loader';

// The plugin's web implementation needs a <jeep-sqlite> element in the DOM
// and an initialised web store before any connection can be created.
if (!document.querySelector('jeep-sqlite')) {
  defineCustomElements(window);
  const jeep = document.createElement('jeep-sqlite');
  jeep.setAttribute('wasmpath', '/assets');
  document.body.appendChild(jeep);
  await customElements.whenDefined('jeep-sqlite');
  await new SQLiteConnection(CapacitorSQLite).initWebStore();
}
