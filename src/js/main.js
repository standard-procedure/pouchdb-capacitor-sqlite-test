import { Capacitor } from '@capacitor/core';
import { SplashScreen } from '@capacitor/splash-screen';
import { defineCustomElements } from '@ionic/core/loader';

import '@ionic/core/css/ionic.bundle.css';
import '../css/style.css';

defineCustomElements(window);

document.getElementById('platform').textContent =
  `Platform: ${Capacitor.getPlatform()}`;

SplashScreen.hide();
