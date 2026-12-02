import { Capacitor } from '@capacitor/core';
import { SplashScreen } from '@capacitor/splash-screen';
import { defineCustomElements } from '@ionic/core/loader';
import PouchDB from 'pouchdb-browser';

import {
  ADAPTER_NAME,
  capacitorSQLiteAdapter,
} from '../../packages/pouchdb-adapter-capacitor-sqlite/src/index.js';
import { initSQLite, sqlite } from './sqlite.js';

import '@ionic/core/css/ionic.bundle.css';
import '../css/style.css';

defineCustomElements(window);

const setText = (id, text) => {
  document.getElementById(id).textContent = text;
};

setText('platform', `Platform: ${Capacitor.getPlatform()}`);
setText('pouchdb', `v${PouchDB.version}`);

// Count app launches in a PouchDB doc, to show data written through the
// adapter survives restarts.
async function recordLaunch(db) {
  const doc = await db.get('launches').catch((err) => {
    if (err.status === 404) return { _id: 'launches', count: 0 };
    throw err;
  });
  doc.count += 1;
  await db.put(doc);
  return doc.count;
}

async function start() {
  const echo = await initSQLite();
  setText('sqlite', `ready (echo: ${echo})`);

  PouchDB.plugin(capacitorSQLiteAdapter(sqlite));
  const db = new PouchDB('harness', { adapter: ADAPTER_NAME });
  const count = await recordLaunch(db);
  setText('adapter', db.adapter);
  setText('launches', String(count));
}

start().catch((err) => {
  console.error('Startup failed', err);
  setText('adapter', `error: ${err.message ?? err}`);
});

SplashScreen.hide();
