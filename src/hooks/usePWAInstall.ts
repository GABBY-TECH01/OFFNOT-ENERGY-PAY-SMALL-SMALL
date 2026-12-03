import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

export type DevicePlatform = 'android' | 'ios' | 'windows' | 'mac' | 'desktop';

function detectPlatform(): DevicePlatform {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent || '';
  const platform = (navigator as { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || '';
  const isTouchMac = /Macintosh/i.test(ua) && navigator.maxTouchPoints > 1;
  if (/iPhone|iPad|iPod/i.test(ua) || isTouchMac) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  if (/Win/i.test(platform) || /Windows/i.test(ua)) return 'windows';
  if (/Mac/i.test(platform) || /Macintosh/i.test(ua)) return 'mac';
  return 'desktop';
}

function getGlobalDeferredPrompt(): BeforeInstallPromptEvent | null {
  if (typeof window === 'undefined') return null;
  return (
    (window as unknown as { __offnotDeferredPrompt?: BeforeInstallPromptEvent })
      .__offnotDeferredPrompt || null
  );
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() =>
    getGlobalDeferredPrompt()
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as { standalone?: boolean }).standalone === true
    );
  });
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [devicePlatform] = useState<DevicePlatform>(() => detectPlatform());
  const isInIframe =
    typeof window !== 'undefined' &&
    (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();

  useEffect(() => {
    const media = window.matchMedia('(display-mode: standalone)');
    const updateStandalone = () => {
      const standalone =
        media.matches || (window.navigator as { standalone?: boolean }).standalone === true;
      setIsInstalled(standalone);
    };

    const syncFromGlobal = () => {
      const existing = getGlobalDeferredPrompt();
      if (existing) setDeferredPrompt(existing);
    };

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      (window as unknown as { __offnotDeferredPrompt?: BeforeInstallPromptEvent }).__offnotDeferredPrompt =
        e as BeforeInstallPromptEvent;
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      (window as unknown as { __offnotDeferredPrompt?: BeforeInstallPromptEvent }).__offnotDeferredPrompt =
        undefined;
    };

    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    syncFromGlobal();
    window.addEventListener('offnot-pwa-prompt-ready', syncFromGlobal);
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    media.addEventListener?.('change', updateStandalone);

    return () => {
      window.removeEventListener('offnot-pwa-prompt-ready', syncFromGlobal);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      media.removeEventListener?.('change', updateStandalone);
    };
  }, []);

  const promptInstall = async (): Promise<'accepted' | 'dismissed' | 'manual'> => {
    const activePrompt = deferredPrompt || getGlobalDeferredPrompt();
    if (!activePrompt) return 'manual';
    try {
      await activePrompt.prompt();
      const { outcome } = await activePrompt.userChoice;
      if (outcome === 'accepted') {
        setIsInstalled(true);
      }
      setDeferredPrompt(null);
      (window as unknown as { __offnotDeferredPrompt?: BeforeInstallPromptEvent }).__offnotDeferredPrompt =
        undefined;
      return outcome;
    } catch {
      return 'manual';
    }
  };

  return {
    isInstalled,
    isOnline,
    devicePlatform,
    isIOS: devicePlatform === 'ios',
    isInIframe,
    canDirectInstall: Boolean(deferredPrompt),
    promptInstall,
  };
}
