import React from 'react';
import { RefreshCw } from 'lucide-react';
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
      role="status"
      className={`rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/90 ${
        compact ? 'px-4 py-3.5 sm:px-5' : 'p-6 sm:p-8 text-center'
      } flex ${
        compact
          ? 'flex-col sm:flex-row sm:items-center justify-between gap-3'
          : 'flex-col items-center gap-3.5'
      }`}
    >
      <div className={compact ? 'min-w-0' : 'max-w-md space-y-1'}>
        <p className="text-[11px] font-extrabold tracking-wider uppercase">
          <span className="text-emerald-700 dark:text-emerald-400">OFFNOT</span>{' '}
          <span className="text-orange-600 dark:text-orange-400">ENERGY</span>
        </p>
        <p className="text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 leading-relaxed">
          {catalogError}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2.5 shrink-0">
        <button
          type="button"
          onClick={() => void retryCatalogLoad()}
          disabled={retryingCatalog}
          className="min-h-[38px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${retryingCatalog ? 'animate-spin' : ''}`} />
          {retryingCatalog ? 'Retrying...' : 'Retry'}
        </button>
        {onBackHome && (
          <button
            type="button"
            onClick={onBackHome}
            className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            Back to Home
          </button>
        )}
      </div>
    </div>
  );
}

