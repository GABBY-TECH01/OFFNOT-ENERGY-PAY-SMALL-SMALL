import React from 'react';
import { WifiOff } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function OfflineIndicator() {
  const { isOnline } = usePWAInstall();

  if (isOnline) return null;

  return (
    <div className="bg-amber-600 text-white px-4 py-2 text-xs font-semibold flex items-center justify-center gap-2 sticky top-0 z-50">
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>
        You are currently offline. Cached catalog and recent data remain visible — payments &amp;
        orders will sync once your connection returns.
      </span>
    </div>
  );
}
