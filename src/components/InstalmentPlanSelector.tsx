import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Award,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Lock,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { PaymentFrequency } from '../types';
import { formatNgn, type InstalmentCalculation } from '../utils/instalments';
import { PolicyProtectionAccordion } from './TrustNotices';

export interface PlanComparisonRow {
  key: string;
  label: string;
  pct: number;
  charge: number;
  total: number;
  perPeriod: string;
  active: boolean;
  onPick: () => void;
}

interface InstalmentPlanSelectorProps {
  /** 'product' or 'package' for copy clarity */
  itemKind: 'product' | 'package';
  /** Whether weekly/monthly instalment plans are enabled for this item */
  eligible: boolean;
  /** Message displayed when item is Pay-Once only */
  ineligibleMessage?: string;
  /** Optional Add to Cart callback (shown on ineligible products) */
  onAddToCart?: () => void;
  /** Callback for Pay Once outright purchase */
  onBuyOnce?: () => void;
  /** Disables purchase buttons (e.g., out of stock) */
  disabled?: boolean;
  payOnceRatePct: number;
  payOnceTotalNgn: number;
  selectedFreq: PaymentFrequency;
  selectedCount: number;
  onSelectFreq: (freq: PaymentFrequency) => void;
  onSelectDuration: (freq: PaymentFrequency, count: number) => void;
  monthlyPlans: InstalmentCalculation[];
  weeklyPlans: InstalmentCalculation[];
  activeCalculation: InstalmentCalculation;
  comparisonRows: PlanComparisonRow[];
  onProceed: () => void;
  primaryCtaVerb?: 'Proceed' | 'Start';
}

const COMPACT_WEEKLY_MILESTONES = new Set([1, 2, 4, 6, 8, 12, 16, 20, 24, 26, 30, 36, 40, 48, 52]);

const TRUST_BADGES = [
  { label: 'No Hidden Fees', icon: ShieldCheck },
  { label: 'Flexible Top-Ups', icon: RefreshCw },
  { label: 'Verified Warranty', icon: Award },
  { label: 'Locked Price Guarantee', icon: Lock },
] as const;

export function InstalmentPlanSelector({
  itemKind,
  eligible,
  ineligibleMessage,
  onAddToCart,
  onBuyOnce,
  disabled = false,
  payOnceRatePct,
  payOnceTotalNgn,
  selectedFreq,
  selectedCount,
  onSelectFreq,
  onSelectDuration,
  monthlyPlans,
  weeklyPlans,
  activeCalculation,
  comparisonRows,
  onProceed,
  primaryCtaVerb = 'Proceed',
}: InstalmentPlanSelectorProps) {
  const [showComparisonTable, setShowComparisonTable] = useState(false);
  const [showSchedule, setShowSchedule] = useState(false);
  const [showAllWeeks, setShowAllWeeks] = useState(false);

  const hasMonthly = eligible && monthlyPlans.length > 0;
  const hasWeekly = eligible && weeklyPlans.length > 0;
  const hasAnyInstalment = hasMonthly || hasWeekly;

  const isZeroCharge = activeCalculation.approvedServiceChargePercent === 0;
  const priceLabel = itemKind === 'package' ? 'Original Package Price' : 'Original Price';

  // Keep weekly pill grid scannable even if all 52 weeks are turned on in Admin
  const visibleWeeklyPlans = useMemo(() => {
    if (showAllWeeks || weeklyPlans.length <= 16) {
      return weeklyPlans;
    }
    const compact = weeklyPlans.filter(
      (p) => COMPACT_WEEKLY_MILESTONES.has(p.durationCount) || p.durationCount === selectedCount
    );
    return compact.length > 0 ? compact : weeklyPlans.slice(0, 12);
  }, [showAllWeeks, weeklyPlans, selectedCount]);

  const hiddenWeekCount = weeklyPlans.length - visibleWeeklyPlans.length;

  const handleFrequencySwitch = (freq: PaymentFrequency) => {
    if (freq === 'full') {
      onSelectFreq('full');
      onSelectDuration('full', 1);
      return;
    }
    if (freq === 'monthly' && hasMonthly) {
      const target = monthlyPlans.some((p) => p.durationCount === selectedCount)
        ? selectedCount
        : monthlyPlans.find((p) => p.durationCount === 3)?.durationCount ??
          monthlyPlans.find((p) => p.durationCount === 6)?.durationCount ??
          monthlyPlans[0].durationCount;
      onSelectFreq('monthly');
      onSelectDuration('monthly', target);
      return;
    }
    if (freq === 'weekly' && hasWeekly) {
      const target = weeklyPlans.some((p) => p.durationCount === selectedCount)
        ? selectedCount
        : weeklyPlans.find((p) => p.durationCount === 12)?.durationCount ??
          weeklyPlans[0].durationCount;
      onSelectFreq('weekly');
      onSelectDuration('weekly', target);
    }
  };

  const formatPeriodShort = (freq: PaymentFrequency) => (freq === 'weekly' ? 'wk' : 'mo');
  const formatPeriodWord = (freq: PaymentFrequency) => (freq === 'weekly' ? 'week' : 'month');

  const ctaLabel =
    selectedFreq === 'full'
      ? `Proceed with Pay Once · ${formatNgn(activeCalculation.totalPayableNgn)}`
      : `${primaryCtaVerb} ${activeCalculation.durationCount}-${selectedFreq === 'weekly' ? 'Week' : 'Month'} Plan · ${formatNgn(activeCalculation.initialDepositNgn)} today`;

  return (
    <section
      aria-label="Payment plan selector"
      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-5 shadow-2xs"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5 min-w-0">
          <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight">
            Choose Your Payment Plan
          </h3>
          <p className="text-xs sm:text-[13px] text-slate-600 dark:text-slate-400 leading-relaxed">
            {hasAnyInstalment
              ? 'Pick how you want to pay. Any service charge is applied once—never compounded.'
              : ineligibleMessage ||
                `This ${itemKind} is currently available for Pay Once (${payOnceRatePct}% service charge).`}
          </p>
        </div>

        {hasAnyInstalment && comparisonRows.length > 1 && (
          <button
            type="button"
            onClick={() => setShowComparisonTable((prev) => !prev)}
            className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:text-emerald-800 dark:hover:text-emerald-300 cursor-pointer shrink-0 whitespace-nowrap py-1"
          >
            <span>{showComparisonTable ? 'Hide table' : 'Compare all plans'}</span>
            {showComparisonTable ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </button>
        )}
      </div>

      {hasAnyInstalment ? (
        <div className="space-y-4">
          {/* 1. Simple Frequency Toggle */}
          <div
            role="tablist"
            aria-label="Payment frequency"
            className={`grid gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/90 ${
              hasMonthly && hasWeekly ? 'grid-cols-3' : 'grid-cols-2'
            }`}
          >
            <button
              type="button"
              role="tab"
              aria-selected={selectedFreq === 'full'}
              onClick={() => handleFrequencySwitch('full')}
              className={`min-h-[42px] px-2 sm:px-3 py-2 rounded-lg text-xs sm:text-[13px] font-bold transition-all cursor-pointer whitespace-nowrap truncate ${
                selectedFreq === 'full'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Pay Once ({payOnceRatePct}%)
            </button>

            {hasMonthly && (
              <button
                type="button"
                role="tab"
                aria-selected={selectedFreq === 'monthly'}
                onClick={() => handleFrequencySwitch('monthly')}
                className={`min-h-[42px] px-2 sm:px-3 py-2 rounded-lg text-xs sm:text-[13px] font-bold transition-all cursor-pointer whitespace-nowrap truncate ${
                  selectedFreq === 'monthly'
                    ? 'bg-white dark:bg-slate-950 text-emerald-700 dark:text-emerald-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Monthly
              </button>
            )}

            {hasWeekly && (
              <button
                type="button"
                role="tab"
                aria-selected={selectedFreq === 'weekly'}
                onClick={() => handleFrequencySwitch('weekly')}
                className={`min-h-[42px] px-2 sm:px-3 py-2 rounded-lg text-xs sm:text-[13px] font-bold transition-all cursor-pointer whitespace-nowrap truncate ${
                  selectedFreq === 'weekly'
                    ? 'bg-white dark:bg-slate-950 text-emerald-700 dark:text-emerald-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Weekly
              </button>
            )}
          </div>

          {/* 2. Clean Duration Pills (wrapping grid — zero horizontal scrolling) */}
          {selectedFreq === 'monthly' && hasMonthly && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                  Select repayment duration
                </p>
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                  {monthlyPlans.length} {monthlyPlans.length === 1 ? 'option' : 'options'}
                </span>
              </div>
              <div className="grid grid-cols-4 sm:grid-cols-6 gap-2">
                {monthlyPlans.map((plan) => {
                  const active = selectedCount === plan.durationCount;
                  const freeFee = plan.approvedServiceChargePercent === 0;
                  return (
                    <button
                      key={`dur-m-${plan.durationCount}`}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onSelectDuration('monthly', plan.durationCount)}
                      className={`min-h-[50px] px-2 py-2 rounded-xl border text-center transition-colors cursor-pointer flex flex-col items-center justify-center gap-0.5 ${
                        active
                          ? 'border-emerald-700 dark:border-emerald-500 bg-emerald-700 dark:bg-emerald-600 text-white shadow-xs'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 hover:border-emerald-600/60 dark:hover:border-emerald-500/60 hover:bg-emerald-50/40 dark:hover:bg-emerald-950/30'
                      }`}
                    >
                      <span className="text-sm font-bold leading-none tabular-nums">
                        {plan.durationCount}m
                      </span>
                      <span
                        className={`text-[10px] font-medium leading-none tabular-nums ${
                          active
                            ? 'text-emerald-100'
                            : freeFee
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {freeFee ? '0% fee' : `${plan.approvedServiceChargePercent}% fee`}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {selectedFreq === 'weekly' && hasWeekly && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                  Select weekly duration
                </p>
                {hiddenWeekCount > 0 || showAllWeeks ? (
                  <button
                    type="button"
                    onClick={() => setShowAllWeeks((prev) => !prev)}
                    className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                  >
                    {showAllWeeks ? 'Show popular' : `Show all ${weeklyPlans.length} weeks`}
                  </button>
                ) : (
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                    {weeklyPlans.length} {weeklyPlans.length === 1 ? 'option' : 'options'}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-4 sm:grid-cols-6 gap-2">
                {visibleWeeklyPlans.map((plan) => {
                  const active = selectedCount === plan.durationCount;
                  const freeFee = plan.approvedServiceChargePercent === 0;
                  return (
                    <button
                      key={`dur-w-${plan.durationCount}`}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onSelectDuration('weekly', plan.durationCount)}
                      className={`min-h-[50px] px-2 py-2 rounded-xl border text-center transition-colors cursor-pointer flex flex-col items-center justify-center gap-0.5 ${
                        active
                          ? 'border-emerald-700 dark:border-emerald-500 bg-emerald-700 dark:bg-emerald-600 text-white shadow-xs'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 hover:border-emerald-600/60 dark:hover:border-emerald-500/60 hover:bg-emerald-50/40 dark:hover:bg-emerald-950/30'
                      }`}
                    >
                      <span className="text-sm font-bold leading-none tabular-nums">
                        {plan.durationCount}w
                      </span>
                      <span
                        className={`text-[10px] font-medium leading-none tabular-nums ${
                          active
                            ? 'text-emerald-100'
                            : freeFee
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {freeFee ? '0% fee' : `${plan.approvedServiceChargePercent}% fee`}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Optional Comparison Table */}
          {showComparisonTable && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
              <table className="w-full text-xs text-left min-w-[480px]">
                <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-3 py-2.5 font-semibold">Plan</th>
                    <th className="px-3 py-2.5 font-semibold">Rate</th>
                    <th className="px-3 py-2.5 font-semibold">Service Charge</th>
                    <th className="px-3 py-2.5 font-semibold">Total</th>
                    <th className="px-3 py-2.5 font-semibold">Per Payment</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {comparisonRows.map((row) => (
                    <tr
                      key={row.key}
                      onClick={row.onPick}
                      className={`cursor-pointer transition-colors ${
                        row.active
                          ? 'bg-emerald-50/80 dark:bg-emerald-950/40 font-semibold'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="px-3 py-2.5 text-slate-900 dark:text-white whitespace-nowrap">
                        {row.label}
                      </td>
                      <td className="px-3 py-2.5 font-mono-num text-slate-700 dark:text-slate-300">
                        {row.pct === 0 ? (
                          <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                            0%
                          </span>
                        ) : (
                          `${row.pct}%`
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-mono-num text-slate-700 dark:text-slate-300">
                        {row.charge === 0 ? '₦0' : `+${formatNgn(row.charge)}`}
                      </td>
                      <td className="px-3 py-2.5 font-mono-num font-bold text-slate-900 dark:text-white">
                        {formatNgn(row.total)}
                      </td>
                      <td className="px-3 py-2.5 font-mono-num font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                        {row.perPeriod}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* 3. Single Prominent Payment Summary Card */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/70 p-4 sm:p-5 space-y-4">
            {/* Hero Per-Period Amount */}
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  {selectedFreq === 'full'
                    ? 'Total due today (Pay Once)'
                    : `Estimated ${formatPeriodWord(selectedFreq)}ly payment`}
                </p>
                <div className="flex items-baseline gap-1.5 mt-0.5 flex-wrap">
                  <span className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white font-mono-num tracking-tight">
                    {selectedFreq === 'full'
                      ? formatNgn(activeCalculation.totalPayableNgn)
                      : formatNgn(activeCalculation.periodInstalmentNgn)}
                  </span>
                  {selectedFreq !== 'full' && (
                    <span className="text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-400">
                      /{formatPeriodShort(selectedFreq)} × {activeCalculation.durationCount}
                    </span>
                  )}
                </div>
              </div>

              {isZeroCharge ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-100 dark:bg-emerald-950/80 border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-[11px] font-bold whitespace-nowrap">
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  0% Service Charge
                </span>
              ) : (
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap pt-1">
                  {activeCalculation.approvedServiceChargePercent}% one-time rate
                </span>
              )}
            </div>

            {/* Clean Hairline Breakdown (no nested bordered boxes) */}
            <dl className="divide-y divide-slate-200/80 dark:divide-slate-800 text-xs sm:text-[13px] border-t border-slate-200/80 dark:border-slate-800">
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-slate-600 dark:text-slate-400">{priceLabel}</dt>
                <dd className="font-semibold font-mono-num text-slate-900 dark:text-slate-100">
                  {formatNgn(activeCalculation.basePriceNgn)}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-slate-600 dark:text-slate-400">
                  Service Charge
                  {!isZeroCharge && (
                    <span className="text-slate-500 dark:text-slate-500">
                      {' '}
                      ({activeCalculation.approvedServiceChargePercent}% once)
                    </span>
                  )}
                </dt>
                <dd
                  className={`font-semibold font-mono-num ${
                    isZeroCharge
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-900 dark:text-slate-100'
                  }`}
                >
                  {isZeroCharge ? '₦0 (0%)' : `+${formatNgn(activeCalculation.serviceChargeNgn)}`}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="font-bold text-slate-900 dark:text-white">Total Repayment</dt>
                <dd className="text-sm sm:text-base font-extrabold font-mono-num text-emerald-700 dark:text-emerald-400">
                  {formatNgn(activeCalculation.totalPayableNgn)}
                </dd>
              </div>
              {selectedFreq !== 'full' &&
                activeCalculation.durationCount > 1 &&
                activeCalculation.finalInstalmentNgn !== activeCalculation.periodInstalmentNgn && (
                  <div className="py-2 flex items-center justify-between gap-3 text-xs">
                    <dt className="text-slate-500 dark:text-slate-400">
                      Final payment (rounding adjustment)
                    </dt>
                    <dd className="font-semibold font-mono-num text-slate-700 dark:text-slate-300">
                      {formatNgn(activeCalculation.finalInstalmentNgn)}
                    </dd>
                  </div>
                )}
            </dl>

            {/* Visual Release Milestone Bar */}
            <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                <span>Full payment verified → Delivery &amp; Installation</span>
              </div>
              <div
                aria-label="Order release progress milestones"
                className="grid grid-cols-3 gap-2 relative"
              >
                <div className="space-y-1.5">
                  <div className="h-1.5 rounded-full bg-emerald-600 dark:bg-emerald-500" />
                  <p className="text-[11px] font-semibold text-slate-800 dark:text-slate-200 leading-tight">
                    1. Start plan
                  </p>
                </div>
                <div className="space-y-1.5">
                  <div className="h-1.5 rounded-full bg-emerald-300 dark:bg-emerald-800" />
                  <p className="text-[11px] font-medium text-slate-600 dark:text-slate-400 leading-tight">
                    2. Full payment
                  </p>
                </div>
                <div className="space-y-1.5">
                  <div className="h-1.5 rounded-full bg-slate-300 dark:bg-slate-700" />
                  <p className="text-[11px] font-medium text-slate-600 dark:text-slate-400 leading-tight">
                    3. Delivery &amp; install
                  </p>
                </div>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                Save toward your solar system like ajo/esusu—not a loan. Your price is{' '}
                <strong className="text-slate-800 dark:text-slate-200">100% locked</strong>,{' '}
                <strong className="text-slate-800 dark:text-slate-200">early payoff is allowed</strong>{' '}
                anytime, and every payment issues a sealed{' '}
                <span className="font-mono-num font-semibold text-slate-800 dark:text-slate-200">
                  RCP-*
                </span>{' '}
                official receipt.
              </p>
            </div>
          </div>

          {/* Collapsible Delivery, Cancellation & Protection Policy */}
          <PolicyProtectionAccordion />

          {/* 4. CTA Row */}
          <div className="flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              disabled={disabled}
              onClick={onProceed}
              className="flex-1 min-h-[48px] py-3 px-5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
            >
              <span className="truncate">{ctaLabel}</span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </button>
            <button
              type="button"
              onClick={() => setShowSchedule((s) => !s)}
              className="min-h-[48px] px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-xs sm:text-[13px] font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Calendar className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
              <span>
                {showSchedule
                  ? 'Hide Schedule'
                  : `View Schedule (${activeCalculation.schedule.length})`}
              </span>
            </button>
          </div>

          {showSchedule && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 divide-y divide-slate-100 dark:divide-slate-800 max-h-56 overflow-y-auto text-xs">
              {activeCalculation.schedule.map((item) => (
                <div
                  key={item.instalmentNumber}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-2"
                >
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-slate-100">
                      {item.label}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num">
                      Due: {item.dueDate}
                    </p>
                  </div>
                  <span className="font-bold font-mono-num text-slate-900 dark:text-slate-100">
                    {formatNgn(item.amountNgn)}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* 5. Compact Trust Badges */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-2.5 pt-3 border-t border-slate-200/80 dark:border-slate-800">
            {TRUST_BADGES.map(({ label, icon: Icon }) => (
              <div
                key={label}
                className="flex items-center gap-1.5 text-[11px] sm:text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                <Icon className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                <span className="leading-tight">{label}</span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        /* Pay-Once Only Fallback */
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/70 p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Total due today (Pay Once)
                </p>
                <p className="text-2xl font-extrabold font-mono-num text-slate-900 dark:text-white">
                  {formatNgn(payOnceTotalNgn)}
                </p>
              </div>
              {payOnceRatePct === 0 && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-100 dark:bg-emerald-950/80 border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-[11px] font-bold">
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  0% Service Charge
                </span>
              )}
            </div>

            <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 space-y-2">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Full payment verified → Delivery &amp; Installation
              </p>
              <div className="grid grid-cols-3 gap-2">
                <div className="h-1.5 rounded-full bg-emerald-600 dark:bg-emerald-500" />
                <div className="h-1.5 rounded-full bg-emerald-300 dark:bg-emerald-800" />
                <div className="h-1.5 rounded-full bg-slate-300 dark:bg-slate-700" />
              </div>
            </div>
          </div>

          <PolicyProtectionAccordion />

          <div className="flex flex-col sm:flex-row gap-2.5">
            {onBuyOnce && (
              <button
                type="button"
                disabled={disabled}
                onClick={onBuyOnce}
                className="flex-1 min-h-[48px] py-3 px-5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <span>Pay Once · {formatNgn(payOnceTotalNgn)}</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
            )}
            {onAddToCart && (
              <button
                type="button"
                disabled={disabled}
                onClick={onAddToCart}
                className="min-h-[48px] px-5 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors disabled:opacity-50 cursor-pointer"
              >
                Add to Cart
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-2.5 pt-3 border-t border-slate-200/80 dark:border-slate-800">
            {TRUST_BADGES.map(({ label, icon: Icon }) => (
              <div
                key={label}
                className="flex items-center gap-1.5 text-[11px] sm:text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                <Icon className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                <span className="leading-tight">{label}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
