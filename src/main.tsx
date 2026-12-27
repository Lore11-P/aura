import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource-variable/outfit';
import '@fontsource/anton';
import './styles/base.css';
import './styles/solaris.css';
import './styles/nebula.css';
import './styles/ember.css';
import './styles/duo.css';
import './styles/pablo.css';
import App from './App';
import { audioEngine } from './audio/engine';
import { getPlayerState, seek } from './player/store';

// Spotify accepts plain-HTTP OAuth redirect URIs only for the loopback IP 127.0.0.1
// (not for "localhost"), so canonicalise the default dev/preview ports onto 127.0.0.1.
if (
  window.location.hostname === 'localhost' &&
  window.location.protocol === 'http:' &&
  (window.location.port === '4173' || window.location.port === '5173')
) {
  const canonical = new URL(window.location.href);
  canonical.hostname = '127.0.0.1';
  window.location.replace(canonical.toString());
}

// Tiny diagnostics hook for automated QA: open the app with ?debug=1
if (new URLSearchParams(window.location.search).has('debug')) {
  (window as unknown as { __AURA__: unknown }).__AURA__ = {
    audioEngine,
    player: {
      state: getPlayerState,
      seek,
    },
  };
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* offline support is optional */
    });
  });
}
