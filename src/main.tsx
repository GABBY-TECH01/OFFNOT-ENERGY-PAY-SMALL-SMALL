import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/dm-sans/400.css';
import '@fontsource/dm-sans/500.css';
import '@fontsource/dm-sans/600.css';
import '@fontsource/dm-sans/700.css';
import '@fontsource/plus-jakarta-sans/500.css';
import '@fontsource/plus-jakarta-sans/600.css';
import '@fontsource/plus-jakarta-sans/700.css';
import '@fontsource/plus-jakarta-sans/800.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/600.css';
import App from './App.tsx';
import './index.css';

// Ignore uncaught errors injected solely by third-party browser extensions (e.g. chrome-extension://)
window.addEventListener(
  'error',
  (event) => {
    const filename = typeof event.filename === 'string' ? event.filename : '';
    const stack = event.error instanceof Error && typeof event.error.stack === 'string' ? event.error.stack : '';
    if (
      filename.startsWith('chrome-extension://') ||
      filename.startsWith('moz-extension://') ||
      stack.includes('chrome-extension://')
    ) {
      event.preventDefault();
    }
  },
  true
);

// Clear any legacy Service Workers and Cache Storage so visitors always load live assets & data
try {
  if ('serviceWorker' in navigator) {
    void navigator.serviceWorker
      .getRegistrations()
      .then((registrations) => {
        for (const reg of registrations) {
          void reg.unregister();
        }
      })
      .catch(() => undefined);
  }
  if ('caches' in window) {
    void caches
      .keys()
      .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
      .catch(() => undefined);
  }
} catch {
  // Ignore in restricted iframe/non-SW contexts
}

const CHUNK_RELOAD_STORAGE_KEY = 'offnot_chunk_reload_at_v1';

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  try {
    const lastReload = Number(sessionStorage.getItem(CHUNK_RELOAD_STORAGE_KEY) || '0');
    if (Date.now() - lastReload < 15_000) return;
    sessionStorage.setItem(CHUNK_RELOAD_STORAGE_KEY, String(Date.now()));
  } catch {
    // Ignore storage access errors in private iframes
  }
  window.location.reload();
});

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  (window as unknown as { __offnotDeferredPrompt?: Event }).__offnotDeferredPrompt = e;
  window.dispatchEvent(new CustomEvent('offnot-pwa-prompt-ready'));
});

window.addEventListener('appinstalled', () => {
  (window as unknown as { __offnotDeferredPrompt?: Event }).__offnotDeferredPrompt = undefined;
});

// Google Maps Platform Case A Tier 1 Quota & Auth Failure Listener
(window as unknown as { gm_authFailure?: () => void }).gm_authFailure = () => {
  window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
};

const origConsoleError = console.error;
console.error = (...args: unknown[]) => {
  origConsoleError.apply(console, args);
  const msg = args.map((a) => String(a)).join(' ');
  if (msg.includes('OverQuotaMapError') || msg.includes('Google Maps JavaScript API error: OverQuota')) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
};

const rootEl = document.getElementById('root');
if (rootEl) {
  try {
    createRoot(rootEl).render(
      <StrictMode>
        <App />
      </StrictMode>
    );
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Unexpected startup error.';
    rootEl.innerHTML = `<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;font-family:sans-serif;background:#f8fafc;color:#0f172a;"><div style="max-width:460px;width:100%;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:28px;text-align:center;"><h2 style="margin:0 0 8px;font-size:20px;">OFFNOT ENERGY</h2><p style="margin:0 0 16px;font-size:14px;color:#475569;">We encountered a startup issue: ${errMsg.replace(/[<>&]/g, '')}</p><button onclick="window.location.reload()" style="background:#047857;color:#fff;border:none;border-radius:8px;padding:10px 18px;font-weight:700;cursor:pointer;">Reload Page</button></div></div>`;
  }
}
