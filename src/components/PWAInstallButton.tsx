import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, Laptop, PlusSquare, Share, Smartphone, X } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton() {
  const { appIconUrl } = useStore();
  const { isInstalled, devicePlatform, isInIframe, canDirectInstall, promptInstall } =
    usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);

  // If opened in standalone mode with ?install=1 and browser fires beforeinstallprompt, prompt immediately
  useEffect(() => {
    if (typeof window === 'undefined' || isInIframe || isInstalled) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('install') === '1' && canDirectInstall) {
      window.history.replaceState({}, document.title, window.location.pathname);
      void promptInstall();
    }
  }, [isInIframe, isInstalled, canDirectInstall, promptInstall]);

  if (isInstalled) {
    return (
      <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 px-4 py-3 flex items-center gap-2.5 text-xs text-emerald-900 dark:text-emerald-200">
        <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
        <span className="font-semibold">
          OE Pay-Small is installed on this device.
        </span>
      </div>
    );
  }

  const handleClick = async () => {
    if (canDirectInstall) {
      const outcome = await promptInstall();
      if (outcome === 'manual') {
        setShowGuideModal(true);
      }
    } else {
      setShowGuideModal(true);
    }
  };

  const platformLabel =
    devicePlatform === 'ios'
      ? 'iPhone / iPad'
      : devicePlatform === 'android'
        ? 'Android'
        : devicePlatform === 'windows'
          ? 'Windows PC'
          : devicePlatform === 'mac'
            ? 'Mac'
            : 'All Devices';

  const standaloneInstallUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/?route=auth&install=1` : '/?route=auth';

  return (
    <>
      <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/60 dark:bg-emerald-950/30 p-4 space-y-2.5">
        <div className="flex items-center gap-3">
          <img
            src={appIconUrl}
            alt="OE Pay-Small App Icon"
            className="w-11 h-11 rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-white object-contain shrink-0 shadow-2xs"
          />
          <div className="min-w-0">
            <p className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
              Download OE Pay-Small App
            </p>
            <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 leading-relaxed">
              Install directly on Android, iPhone, iPad, Windows &amp; Mac for fast access,
              instalment reminders &amp; instant order tracking.
            </p>
          </div>
        </div>
        {!canDirectInstall && isInIframe ? (
          <a
            href={standaloneInstallUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full py-2.5 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors"
          >
            <Download className="w-4 h-4" />
            Download &amp; Install OE Pay-Small ({platformLabel})
          </a>
        ) : (
          <button
            type="button"
            onClick={() => void handleClick()}
            className="w-full py-2.5 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4" />
            {canDirectInstall
              ? `Install OE Pay-Small (${platformLabel})`
              : `Download OE Pay-Small for ${platformLabel}`}
          </button>
        )}
      </div>

      {showGuideModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-md w-full p-6 space-y-4 shadow-2xl text-slate-900 dark:text-slate-100">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-3">
                <img
                  src={appIconUrl}
                  alt="OE Pay-Small App Icon"
                  className="w-10 h-10 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white object-contain shrink-0"
                />
                <div>
                  <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                    Install OE Pay-Small App
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Works on Android, iPhone/iPad, Windows, Mac &amp; Chromebook — no App Store needed.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                aria-label="Close install instructions"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div
                className={`rounded-xl border p-3.5 space-y-1.5 ${
                  devicePlatform === 'ios'
                    ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/40'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60'
                }`}
              >
                <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Share className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  iPhone &amp; iPad (Safari)
                </p>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                  1. Open this website in <strong>Safari</strong>.
                  <br />
                  2. Tap the <strong>Share</strong> icon (square with upward arrow) at the bottom/top bar.
                  <br />
                  3. Scroll down and tap{' '}
                  <strong className="inline-flex items-center gap-1">
                    <PlusSquare className="w-3.5 h-3.5 inline" /> Add to Home Screen
                  </strong>{' '}
                  → tap <strong>Add</strong>.
                </p>
              </div>

              <div
                className={`rounded-xl border p-3.5 space-y-1.5 ${
                  devicePlatform === 'android'
                    ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/40'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60'
                }`}
              >
                <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Smartphone className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  Android Phone / Tablet (Standalone App — No Chrome Bar)
                </p>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                  1. Open this store directly in <strong>Google Chrome</strong> (not inside a preview tab).
                  <br />
                  2. Tap the menu (<strong>⋮</strong>) at the top right → choose <strong>Add to Home screen</strong> → tap <strong>Install app</strong> (not &ldquo;Create shortcut&rdquo;) so it installs as a full standalone app without browser bars.
                </p>
              </div>

              <div
                className={`rounded-xl border p-3.5 space-y-1.5 ${
                  devicePlatform === 'windows' || devicePlatform === 'mac' || devicePlatform === 'desktop'
                    ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/40'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60'
                }`}
              >
                <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Laptop className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  Windows &amp; Mac Desktop (Chrome / Edge / Safari Mac)
                </p>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                  • <strong>Chrome / Edge:</strong> Click the <strong>Install App</strong> icon in the
                  top-right address bar (or menu → <em>Save and Share → Install page as app</em>).
                  <br />• <strong>Mac Safari:</strong> Click <strong>File → Add to Dock…</strong>.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowGuideModal(false)}
              className="w-full py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer"
            >
              Got It
            </button>
          </div>
        </div>
      )}
    </>
  );
}
