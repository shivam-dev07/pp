import { ToastProvider } from '@party/ui';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { registerSW } from 'virtual:pwa-register';

import { App } from './App';
import { installGlobalErrorHandlers } from './lib/error-reporting';
import { loadWebfonts } from './net/fonts';
import { SessionProvider } from './net/session-provider';
import './i18n';
import './styles.css';

// Catches what a render boundary cannot: errors thrown in event handlers, timers and unawaited
// promises. Reporting is off by default — nothing leaves the browser until a reporter is installed.
installGlobalErrorHandlers();

// Non-blocking, CSP-clean webfont load. Must run before paint work so the swap is early, but it is not
// awaited: the fallback stack is already applied and text is readable without it.
if (import.meta.env.VITE_LAN_ONLY !== '1') loadWebfonts();

// Registers the offline shell. autoUpdate keeps a long-lived party on the newest build after a
// refresh, which matters more than avoiding one extra reload.
registerSW({ immediate: true });

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Missing #root element');

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <BrowserRouter>
      <SessionProvider>
        <ToastProvider>
          <App />
        </ToastProvider>
      </SessionProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
