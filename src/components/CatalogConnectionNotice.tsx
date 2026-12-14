import React from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';
import { useStore } from '../context/StoreContext';

interface CatalogConnectionNoticeProps {
  compact?: boolean;
  onBackHome?: () => void;
}

export function CatalogConnectionNotice({
  compact = false,
  onBackHome,
}: CatalogConnectionNoticeProps) {
  const { catalogError, retryingCatalog, retryCatalogLoad } = useStore();

  if (!catalogError) return null;

  return (
    <div
      role="alert"
      className={`rounded-2xl border border-orange-200 dark:border-orange-900/70 bg-orange-50/75 dark:bg-orange-950/30 ${
        compact ? 'p-4 sm:p-5' : 'p-6 sm:p-8 text-center'
      } flex ${
        compact ? 'flex-col sm:flex-row sm:items-center justify-between gap-4' : 'flex-col items-center gap-3'
      }`}
    >
      <div className={`flex ${compact ? 'items-start gap-3' : 'flex-col items-center gap-2'}`}>
        <div className="w-10 h-10 rounded-xl bg-white dark:bg-slate-900 border border-orange-200 dark:border-orange-800 flex items-center justify-center shrink-0">
          <WifiOff className="w-5 h-5 text-orange-600 dark:text-orange-400" />
        </div>
        <div className={compact ? '' : 'max-w-md'}>
          <p className="text-sm font-bold text-slate-900 dark:text-white">
            Unable to load live store prices right now
          </p>
          <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 leading-relaxed">
            {catalogError}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2.5 shrink-0">
        <button
          type="button"
          onClick={() => void retryCatalogLoad()}
          disabled={retryingCatalog}
          className="min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${retryingCatalog ? 'animate-spin' : ''}`} />
          {retryingCatalog ? 'Retrying...' : 'Retry Connection'}
        </button>
        {onBackHome && (
          <button
            type="button"
            onClick={onBackHome}
            className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            Back to Home
          </button>
        )}
      </div>
    </div>
  );
}
