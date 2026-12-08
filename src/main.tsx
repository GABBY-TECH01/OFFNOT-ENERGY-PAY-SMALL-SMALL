import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

try {
  if (import.meta.env.PROD) {
    registerSW({ immediate: true });
  } else if ('serviceWorker' in navigator) {
    void navigator.serviceWorker
      .getRegistrations()
      .then((registrations) => {
        for (const reg of registrations) {
          void reg.unregister();
        }
      })
      .catch(() => undefined);
    if ('caches' in window) {
      void caches
        .keys()
        .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
        .catch(() => undefined);
    }
  }
} catch {
  // Ignore in restricted iframe/non-SW contexts
}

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
