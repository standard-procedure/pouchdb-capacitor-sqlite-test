import { Capacitor } from '@capacitor/core';
import { SplashScreen } from '@capacitor/splash-screen';
import { defineCustomElements } from '@ionic/core/loader';
import PouchDB from 'pouchdb-browser';

import { initSQLite } from './sqlite.js';

import '@ionic/core/css/ionic.bundle.css';
import '../css/style.css';

defineCustomElements(window);

const setText = (id, text) => {
  document.getElementById(id).textContent = text;
};

setText('platform', `Platform: ${Capacitor.getPlatform()}`);
setText('pouchdb', `v${PouchDB.version}`);

initSQLite()
  .then((echo) => setText('sqlite', `ready (echo: ${echo})`))
  .catch((err) => {
    console.error('SQLite init failed', err);
    setText('sqlite', `error: ${err.message ?? err}`);
  });

SplashScreen.hide();
