import React from 'react';
import { ArrowRight, Flame, ShieldCheck, Users, X } from 'lucide-react';
import type { FlashSale } from '../types';
import { formatNgn } from '../utils/instalments';
import { sanitizeCatalogImageUrl } from '../utils/sanitize';
import { ProductVisual } from './ProductVisual';

interface FlashSaleModalProps {
  sale: FlashSale;
  onClaimAndCheckout: (sale: FlashSale) => void;
  onViewItem: (sale: FlashSale) => void;
  onDismiss: () => void;
}

export function FlashSaleModal({
  sale,
  onClaimAndCheckout,
  onViewItem,
  onDismiss,
}: FlashSaleModalProps) {
  const maxBuyers = Math.max(1, Number(sale.maxBuyers) || 1);
  const claimedCount = Math.min(maxBuyers, Math.max(0, Number(sale.claimedCount) || 0));
  const remainingSlots = Math.max(0, maxBuyers - claimedCount);
  const progressPct = Math.round((claimedCount / maxBuyers) * 100);
  const safeTargetImageUrl = sanitizeCatalogImageUrl(sale.targetImageUrl);
  const savingsNgn = Math.max(0, (sale.originalPriceNgn || 0) - (sale.flashPriceNgn || 0));
  const savingsPct =
    sale.originalPriceNgn > 0
      ? Math.round((savingsNgn / sale.originalPriceNgn) * 100)
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="flash-sale-modal-title"
    >
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-lg w-full overflow-hidden shadow-2xl">
        {/* Top editorial banner */}
        <div className="bg-slate-900 dark:bg-slate-950 px-5 py-4 flex items-center justify-between gap-3 border-b border-slate-800">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-orange-600 text-white text-[10px] font-extrabold uppercase tracking-wider shrink-0">
              <Flame className="w-3 h-3" />
              {sale.badgeText || 'SLASH SALE'}
            </span>
            <span className="text-xs font-semibold text-emerald-400 truncate font-mono-num">
              {remainingSlots} of {maxBuyers} slot{maxBuyers === 1 ? '' : 's'} left
            </span>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Close flash sale popup"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Visual + Item Summary */}
        <div className="p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-4">
            {safeTargetImageUrl ? (
              <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden shrink-0">
                <ProductVisual
                  imageUrl={safeTargetImageUrl}
                  alt={sale.targetName}
                  priority
                  isCatalogLoading={false}
                  className="w-full h-full border-b-0 p-1.5"
                />
              </div>
            ) : null}
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-bold uppercase tracking-wider text-orange-600 dark:text-orange-400">
                Limited Customer Offer ·{' '}
                {sale.targetType === 'package' ? 'Solar Package' : 'Solar Product'}
              </p>
              <h2
                id="flash-sale-modal-title"
                className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white leading-snug mt-0.5"
              >
                {sale.title}
              </h2>
              <p className="text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-300 mt-1">
                {sale.targetName}
              </p>
            </div>
          </div>

          {sale.description && (
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {sale.description}
            </p>
          )}

          {/* Price Slash Comparison */}
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/35 p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 block">
                Slash Price
              </span>
              <div className="flex items-baseline gap-2.5 mt-0.5">
                <span className="text-2xl font-extrabold font-mono-num text-emerald-800 dark:text-emerald-400">
                  {formatNgn(sale.flashPriceNgn)}
                </span>
                {sale.originalPriceNgn > sale.flashPriceNgn && (
                  <span className="text-sm font-mono-num text-slate-400 line-through">
                    {formatNgn(sale.originalPriceNgn)}
                  </span>
                )}
              </div>
            </div>
            {savingsNgn > 0 && (
              <div className="text-right">
                <span className="inline-block px-2.5 py-1 rounded bg-orange-600 text-white text-xs font-extrabold font-mono-num">
                  Save {formatNgn(savingsNgn)} ({savingsPct}% OFF)
                </span>
              </div>
            )}
          </div>

          {/* Buyer Limit Progress */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-bold text-slate-800 dark:text-slate-200">
                <Users className="w-3.5 h-3.5 text-orange-600 dark:text-orange-400" />
                First {maxBuyers} Paid Buyer{maxBuyers === 1 ? '' : 's'} Only
              </span>
              <span className="font-mono-num font-extrabold text-orange-700 dark:text-orange-400">
                {claimedCount} / {maxBuyers} claimed
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-orange-600 transition-all"
                style={{ width: `${Math.max(4, progressPct)}%` }}
              />
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
              First user(s) to complete verified payment lock in the slot automatically.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => onClaimAndCheckout(sale)}
              className="flex-1 py-3 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              Claim Slash Price Now
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onViewItem(sale)}
              className="py-3 px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs sm:text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Inspect Details
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
