/**
 * OFFNOT ENERGY — Single Authoritative Instalment Pricing & Monetary Calculation Engine
 * Shared by both browser UI (src/utils/instalments.ts) and backend server (server.ts).
 *
 * STRICT BUSINESS FORMULAS:
 *   Service Charge  = Original Product Price × Approved Percentage / 100  (applied ONCE, NEVER compounded)
 *   Total Repayment = Original Product Price + Service Charge
 *   Instalment      = Total Repayment / Number of Payment Periods (final instalment adjusted for rounding)
 *   Pay Once        = Configurable Super Admin rate (defaults to 0% if unconfigured)
 *
 * SUPPORTED REPAYMENT WINDOWS:
 *   Monthly: 1 to 12 months (up to 1 Year)
 *   Weekly : 1 to 52 weeks  (up to 1 Year)
 */

export type InstalmentFrequency = 'full' | 'monthly' | 'weekly';

export interface DurationRateOption {
  percent: number;
  active: boolean;
}

export interface InstalmentPricingConfig {
  maxApprovedMonths: number;
  payOnceRate?: DurationRateOption;
  monthlyRates: Record<string, DurationRateOption>;
  weeklyRates: Record<string, DurationRateOption>;
}

export interface ItemInstalmentConfig {
  allowInstalment?: boolean;
  maxDurationMonths?: number;
  maxDurationWeeks?: number;
  minInitialDepositPercent?: number;
  payOnceRate?: DurationRateOption;
  allowedMonthlyDurations?: number[];
  allowedWeeklyDurations?: number[];
  monthlyRates?: Record<string, DurationRateOption>;
  weeklyRates?: Record<string, DurationRateOption>;
}

export interface OrderPricingSnapshot {
  version: 1;
  calculatedAt: string;
  paymentFrequency: InstalmentFrequency;
  durationCount: number;
  durationMonths: number;
  originalProductPriceNgn: number;
  approvedServiceChargePercent: number;
  serviceChargeNgn: number;
  serviceChargeKobo: number;
  feesNgn: number;
  totalRepaymentNgn: number;
  totalRepaymentKobo: number;
  perInstalmentNgn: number;
  finalInstalmentNgn: number;
  scheduleAmountsNgn: number[];
}

export const STRICT_RELEASE_POLICY_COPY =
  'Your product will be delivered or installed after successful completion and verification of your full payment.';

export const MAX_MONTHLY_DURATION = 12;
export const MAX_WEEKLY_DURATION = 52;

export const APPROVED_MONTHLY_DURATIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;
export const ALL_MONTHLY_CONFIG_DURATIONS = APPROVED_MONTHLY_DURATIONS;

export const APPROVED_WEEKLY_DURATIONS = [1, 2, 4, 6, 8, 12, 16, 20, 24, 26, 30, 36, 40, 48, 52] as const;
export const ALL_WEEKLY_CONFIG_DURATIONS: readonly number[] = Array.from(
  { length: MAX_WEEKLY_DURATION },
  (_, idx) => idx + 1
);

export function getDefaultMonthlyServiceChargePercent(_months: number): number {
  return 0;
}

export function getDefaultWeeklyServiceChargePercent(_weeks: number): number {
  return 0;
}

export function createDefaultInstalmentPricingConfig(): InstalmentPricingConfig {
  const monthlyRates: Record<string, DurationRateOption> = {};
  for (const m of APPROVED_MONTHLY_DURATIONS) {
    monthlyRates[String(m)] = {
      percent: 0,
      active: true,
    };
  }

  const weeklyRates: Record<string, DurationRateOption> = {};
  for (const w of ALL_WEEKLY_CONFIG_DURATIONS) {
    weeklyRates[String(w)] = {
      percent: 0,
      active: false,
    };
  }

  return {
    maxApprovedMonths: MAX_MONTHLY_DURATION,
    payOnceRate: { percent: 0, active: true },
    monthlyRates,
    weeklyRates,
  };
}

export function applyDefaultPricingRates(
  existing?: Partial<InstalmentPricingConfig> | null
): InstalmentPricingConfig {
  const defaults = createDefaultInstalmentPricingConfig();
  if (!existing) return defaults;
  const current = normalizePricingConfig(existing);
  const monthlyRates: Record<string, DurationRateOption> = {};
  for (const m of APPROVED_MONTHLY_DURATIONS) {
    const k = String(m);
    monthlyRates[k] = {
      percent: 0,
      active: current.monthlyRates[k]?.active ?? true,
    };
  }
  const weeklyRates: Record<string, DurationRateOption> = {};
  for (const w of ALL_WEEKLY_CONFIG_DURATIONS) {
    const k = String(w);
    weeklyRates[k] = {
      percent: 0,
      active: current.weeklyRates[k]?.active ?? false,
    };
  }
  return {
    maxApprovedMonths: current.maxApprovedMonths,
    payOnceRate: { percent: 0, active: true },
    monthlyRates,
    weeklyRates,
  };
}

export const DEFAULT_INSTALMENT_PRICING_CONFIG: InstalmentPricingConfig =
  createDefaultInstalmentPricingConfig();

export function roundPercent(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.min(100, Math.round(parsed * 100) / 100);
}

export function normalizePricingConfig(
  raw?: Partial<InstalmentPricingConfig> | null
): InstalmentPricingConfig {
  const defaults = createDefaultInstalmentPricingConfig();
  if (!raw || typeof raw !== 'object') {
    return defaults;
  }

  const rawMonthly =
    raw.monthlyRates && typeof raw.monthlyRates === 'object' ? raw.monthlyRates : null;
  const rawWeekly =
    raw.weeklyRates && typeof raw.weeklyRates === 'object' ? raw.weeklyRates : null;

  const maxApprovedMonths = MAX_MONTHLY_DURATION;
  const maxWeeksCap = MAX_WEEKLY_DURATION;

  const monthlyRates: Record<string, DurationRateOption> = {};
  for (const m of APPROVED_MONTHLY_DURATIONS) {
    const key = String(m);
    const hasEntry = Boolean(
      rawMonthly && Object.prototype.hasOwnProperty.call(rawMonthly, key) && rawMonthly[key]
    );
    const entry = hasEntry ? rawMonthly![key] : undefined;

    const resolvedPercent = hasEntry ? roundPercent(entry?.percent) : 0;
    const resolvedActive = hasEntry
      ? Boolean(entry?.active)
      : rawMonthly === null
        ? true
        : false;

    monthlyRates[key] = {
      percent: resolvedPercent,
      active: m <= maxApprovedMonths ? resolvedActive : false,
    };
  }

  const weeklyRates: Record<string, DurationRateOption> = {};
  for (const w of ALL_WEEKLY_CONFIG_DURATIONS) {
    const key = String(w);
    const hasEntry = Boolean(
      rawWeekly && Object.prototype.hasOwnProperty.call(rawWeekly, key) && rawWeekly[key]
    );
    const entry = hasEntry ? rawWeekly![key] : undefined;

    const resolvedPercent = hasEntry ? roundPercent(entry?.percent) : 0;
    const resolvedActive = hasEntry ? Boolean(entry?.active) : false;

    weeklyRates[key] = {
      percent: resolvedPercent,
      active: w <= maxWeeksCap ? resolvedActive : false,
    };
  }

  const payOnceRate: DurationRateOption = {
    percent: roundPercent(raw.payOnceRate?.percent ?? 0),
    active: true,
  };

  return {
    maxApprovedMonths,
    payOnceRate,
    monthlyRates,
    weeklyRates,
  };
}

export function validatePricingConfigInput(
  raw: unknown
): { valid: true; config: InstalmentPricingConfig } | { valid: false; message: string } {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, message: 'Pricing configuration payload must be an object.' };
  }
  const obj = raw as {
    maxApprovedMonths?: unknown;
    payOnceRate?: { percent?: unknown; active?: unknown };
    monthlyRates?: Record<string, { percent?: unknown; active?: unknown }>;
    weeklyRates?: Record<string, { percent?: unknown; active?: unknown }>;
  };

  if (obj.maxApprovedMonths !== undefined) {
    const maxM = Number(obj.maxApprovedMonths);
    if (!Number.isInteger(maxM) || maxM < 1 || maxM > MAX_MONTHLY_DURATION) {
      return { valid: false, message: 'Maximum approved duration must be between 1 and 12 months.' };
    }
  }

  if (obj.payOnceRate !== undefined) {
    if (!obj.payOnceRate || typeof obj.payOnceRate !== 'object') {
      return { valid: false, message: 'Pay Once rate configuration must be an object.' };
    }
    const payOncePct = Number(obj.payOnceRate.percent);
    if (!Number.isFinite(payOncePct) || Number.isNaN(payOncePct) || payOncePct < 0 || payOncePct > 100) {
      return { valid: false, message: 'Pay Once service charge percentage must be between 0% and 100%.' };
    }
  }

  const checkGroup = (
    group: Record<string, { percent?: unknown; active?: unknown }> | undefined,
    minKey: number,
    maxKey: number,
    unitLabel: string
  ): string | null => {
    if (!group || typeof group !== 'object') return null;
    for (const key of Object.keys(group)) {
      const numKey = Number(key);
      if (!Number.isInteger(numKey) || numKey < minKey || numKey > maxKey) {
        return `Unsupported ${unitLabel} duration "${key}". Must be between ${minKey} and ${maxKey}.`;
      }
      const item = group[key];
      if (!item || typeof item !== 'object') {
        return `Invalid rate entry for ${key} ${unitLabel}.`;
      }
      const pct = Number(item.percent);
      if (!Number.isFinite(pct) || Number.isNaN(pct) || pct < 0 || pct > 100) {
        return `Percentage rate for ${key} ${unitLabel} must be between 0% and 100%.`;
      }
    }
    return null;
  };

  const monthlyErr = checkGroup(obj.monthlyRates, 1, MAX_MONTHLY_DURATION, 'month(s)');
  if (monthlyErr) return { valid: false, message: monthlyErr };

  const weeklyErr = checkGroup(obj.weeklyRates, 1, MAX_WEEKLY_DURATION, 'week(s)');
  if (weeklyErr) return { valid: false, message: weeklyErr };

  return { valid: true, config: normalizePricingConfig(obj as Partial<InstalmentPricingConfig>) };
}

export function resolveEffectiveItemPricingConfig(
  globalConfig?: InstalmentPricingConfig | null,
  itemConfig?: ItemInstalmentConfig | null,
  legacyAllowedMonths?: number[] | null
): InstalmentPricingConfig {
  const base = normalizePricingConfig(globalConfig);

  const maxMonths = itemConfig?.maxDurationMonths
    ? Math.min(base.maxApprovedMonths, Math.max(1, Math.round(itemConfig.maxDurationMonths)))
    : base.maxApprovedMonths;
  const maxWeeks = itemConfig?.maxDurationWeeks
    ? Math.min(MAX_WEEKLY_DURATION, Math.max(1, Math.round(itemConfig.maxDurationWeeks)))
    : maxMonths === 12
      ? MAX_WEEKLY_DURATION
      : Math.min(MAX_WEEKLY_DURATION, Math.ceil(maxMonths * 4.34));

  const allowedMonthSet = Array.isArray(itemConfig?.allowedMonthlyDurations)
    ? new Set(itemConfig!.allowedMonthlyDurations)
    : Array.isArray(legacyAllowedMonths)
      ? new Set(legacyAllowedMonths)
      : null;

  const allowedWeekSet = Array.isArray(itemConfig?.allowedWeeklyDurations)
    ? new Set(itemConfig!.allowedWeeklyDurations)
    : null;

  const monthlyRates: Record<string, DurationRateOption> = {};
  for (const m of APPROVED_MONTHLY_DURATIONS) {
    const k = String(m);
    const override = itemConfig?.monthlyRates?.[k];
    const baseEntry = base.monthlyRates[k] ?? { percent: 0, active: false };
    const monthPermitted = m <= maxMonths && (!allowedMonthSet || allowedMonthSet.has(m));
    monthlyRates[k] = {
      percent: roundPercent(override ? override.percent : baseEntry.percent),
      active: monthPermitted ? Boolean(override ? override.active : baseEntry.active) : false,
    };
  }

  const weeklyRates: Record<string, DurationRateOption> = {};
  const allWeekKeys = new Set<string>([
    ...Object.keys(base.weeklyRates),
    ...(itemConfig?.weeklyRates ? Object.keys(itemConfig.weeklyRates) : []),
  ]);
  for (const k of allWeekKeys) {
    const w = Number(k);
    if (!Number.isInteger(w) || w < 1 || w > MAX_WEEKLY_DURATION) continue;
    const override = itemConfig?.weeklyRates?.[k];
    const baseEntry = base.weeklyRates[k] ?? { percent: 0, active: false };
    const weekPermitted = w <= maxWeeks && (!allowedWeekSet || allowedWeekSet.has(w));
    weeklyRates[k] = {
      percent: roundPercent(override ? override.percent : baseEntry.percent),
      active: weekPermitted ? Boolean(override ? override.active : baseEntry.active) : false,
    };
  }

  const payOnceRate: DurationRateOption = {
    percent: roundPercent(itemConfig?.payOnceRate?.percent ?? base.payOnceRate?.percent ?? 0),
    active: true,
  };

  return {
    maxApprovedMonths: maxMonths,
    payOnceRate,
    monthlyRates,
    weeklyRates,
  };
}

export function getActiveMonthlyDurations(config?: InstalmentPricingConfig | null): number[] {
  const norm = normalizePricingConfig(config);
  return APPROVED_MONTHLY_DURATIONS.filter((m) => norm.monthlyRates[String(m)]?.active);
}

export function getActiveWeeklyDurations(config?: InstalmentPricingConfig | null): number[] {
  const norm = normalizePricingConfig(config);
  return Object.keys(norm.weeklyRates)
    .map(Number)
    .filter((w) => Number.isInteger(w) && w >= 1 && w <= MAX_WEEKLY_DURATION && norm.weeklyRates[String(w)]?.active)
    .sort((a, b) => a - b);
}

export function resolveApprovedServiceChargePercent(
  config: InstalmentPricingConfig | null | undefined,
  frequency: InstalmentFrequency,
  durationCount: number
): { percent: number; active: boolean } {
  const norm = normalizePricingConfig(config);
  if (frequency === 'full') {
    return {
      percent: roundPercent(norm.payOnceRate?.percent ?? 0),
      active: true,
    };
  }
  const key = String(Math.max(1, Math.round(durationCount)));
  const entry = frequency === 'weekly' ? norm.weeklyRates[key] : norm.monthlyRates[key];
  if (!entry) {
    return { percent: 0, active: false };
  }
  return {
    percent: roundPercent(entry.percent),
    active: Boolean(entry.active),
  };
}

/**
 * Splits any total integer kobo amount across `periodCount` equal instalments,
 * adjusting ONLY the final instalment for rounding differences so
 * sum(periods) === totalKobo holds with 100% precision.
 */
export function splitKoboAcrossPeriods(totalKobo: number, periodCount: number): number[] {
  const safeTotal = Math.max(0, Math.round(totalKobo));
  const safeCount = Math.max(1, Math.round(periodCount));
  if (safeCount === 1) return [safeTotal];

  const baseNaira = Math.floor(safeTotal / 100 / safeCount);
  const totalWholeNaira = Math.round(safeTotal / 100);
  // Keep every instalment cleanly aligned to whole Naira so NGN DB balances & Paystack kobo always match 1:1
  if (baseNaira * 100 * safeCount <= safeTotal && totalWholeNaira * 100 === safeTotal) {
    const periods: number[] = [];
    for (let i = 0; i < safeCount; i++) {
      const ngn = i < safeCount - 1 ? baseNaira : totalWholeNaira - baseNaira * (safeCount - 1);
      periods.push(ngn * 100);
    }
    return periods;
  }

  const baseKobo = Math.floor(safeTotal / safeCount);
  const remainderKobo = safeTotal - baseKobo * safeCount;
  return Array.from({ length: safeCount }, (_, i) =>
    i === safeCount - 1 ? baseKobo + remainderKobo : baseKobo
  );
}

export interface CorePricingInput {
  originalPriceNgn: number;
  paymentFrequency: InstalmentFrequency;
  durationCount: number;
  pricingConfig?: InstalmentPricingConfig | null;
  explicitPercentOverride?: number;
  feesNgn?: number;
  startDate?: Date;
}

export interface CorePricingScheduleItem {
  instalmentNumber: number;
  label: string;
  dueDate: string;
  amountNgn: number;
  amountKobo: number;
  status: 'PENDING' | 'PAID';
}

export interface CorePricingResult {
  paymentFrequency: InstalmentFrequency;
  durationCount: number;
  durationMonths: number;
  isOptionActive: boolean;
  originalProductPriceNgn: number;
  approvedServiceChargePercent: number;
  serviceChargeNgn: number;
  serviceChargeKobo: number;
  feesNgn: number;
  productRepaymentNgn: number;
  totalPayableNgn: number;
  totalPayableKobo: number;
  perInstalmentNgn: number;
  finalInstalmentNgn: number;
  firstInstalmentNgn: number;
  nextPaymentDueDate: string;
  schedule: CorePricingScheduleItem[];
  snapshot: OrderPricingSnapshot;
}

export function addDaysIso(baseDate: Date, days: number): string {
  const copy = new Date(baseDate.getTime());
  copy.setDate(copy.getDate() + days);
  return copy.toISOString().split('T')[0];
}

export function addMonthsIso(baseDate: Date, months: number): string {
  const copy = new Date(baseDate.getTime());
  copy.setMonth(copy.getMonth() + months);
  return copy.toISOString().split('T')[0];
}

/**
 * Computes exact non-compounded OFFNOT ENERGY instalment schedule.
 *   Service Charge  = round(Original Price × Approved % / 100)
 *   Total Repayment = Original Price + Service Charge (+ optional delivery/install fees)
 *   Each Period     = floor(Total Repayment / Periods), Final Period adjusted for remainder
 */
export function computeAuthoritativeInstalmentPricing(input: CorePricingInput): CorePricingResult {
  const startDate = input.startDate ?? new Date();
  const rawPrice = Math.max(0, Math.round(Number(input.originalPriceNgn) || 0));
  const feesNgn = Math.max(0, Math.round(Number(input.feesNgn) || 0));
  const freq: InstalmentFrequency = input.paymentFrequency || 'full';

  const durationCount =
    freq === 'full'
      ? 1
      : freq === 'weekly'
        ? Math.min(MAX_WEEKLY_DURATION, Math.max(1, Math.round(Number(input.durationCount) || 4)))
        : Math.min(MAX_MONTHLY_DURATION, Math.max(1, Math.round(Number(input.durationCount) || 1)));

  const durationMonths =
    freq === 'full'
      ? 1
      : freq === 'weekly'
        ? Math.min(MAX_MONTHLY_DURATION, Math.max(1, Math.ceil(durationCount / 4.333)))
        : durationCount;

  const rateResolution =
    typeof input.explicitPercentOverride === 'number' &&
    Number.isFinite(input.explicitPercentOverride) &&
    input.explicitPercentOverride >= 0
      ? { percent: roundPercent(input.explicitPercentOverride), active: true }
      : resolveApprovedServiceChargePercent(input.pricingConfig, freq, durationCount);

  const approvedPercent = rateResolution.percent;

  // Non-compounded single calculation against Original Product Price in kobo -> NGN
  const originalKobo = rawPrice * 100;
  const exactServiceChargeKobo = Math.round((originalKobo * approvedPercent) / 100);
  const serviceChargeNgn = Math.round(exactServiceChargeKobo / 100);
  const serviceChargeKobo = serviceChargeNgn * 100;

  const productRepaymentNgn = rawPrice + serviceChargeNgn;
  const totalPayableNgn = productRepaymentNgn + feesNgn;
  const totalPayableKobo = totalPayableNgn * 100;

  const periodCount = freq === 'full' ? 1 : durationCount;
  const periodKobos = splitKoboAcrossPeriods(totalPayableKobo, periodCount);

  const schedule: CorePricingScheduleItem[] = periodKobos.map((amtKobo, index) => {
    const dueDate =
      index === 0
        ? startDate.toISOString().split('T')[0]
        : freq === 'weekly'
          ? addDaysIso(startDate, index * 7)
          : addMonthsIso(startDate, index);
    const label =
      freq === 'full'
        ? 'Full Payment (Pay Once)'
        : freq === 'weekly'
          ? index === 0
            ? 'Week 1 Payment'
            : `Week ${index + 1} Payment`
          : durationCount === 1
            ? '1-Month Payment'
            : `Month ${index + 1} Payment`;
    return {
      instalmentNumber: index + 1,
      label,
      dueDate,
      amountNgn: Math.round(amtKobo / 100),
      amountKobo: amtKobo,
      status: 'PENDING',
    };
  });

  const perInstalmentNgn = schedule[0]?.amountNgn ?? totalPayableNgn;
  const finalInstalmentNgn = schedule[schedule.length - 1]?.amountNgn ?? totalPayableNgn;
  const nextPaymentDueDate = schedule[0]?.dueDate ?? startDate.toISOString().split('T')[0];

  const snapshot: OrderPricingSnapshot = {
    version: 1,
    calculatedAt: new Date().toISOString(),
    paymentFrequency: freq,
    durationCount,
    durationMonths,
    originalProductPriceNgn: rawPrice,
    approvedServiceChargePercent: approvedPercent,
    serviceChargeNgn,
    serviceChargeKobo,
    feesNgn,
    totalRepaymentNgn: totalPayableNgn,
    totalRepaymentKobo: totalPayableKobo,
    perInstalmentNgn,
    finalInstalmentNgn,
    scheduleAmountsNgn: schedule.map((s) => s.amountNgn),
  };

  return {
    paymentFrequency: freq,
    durationCount,
    durationMonths,
    isOptionActive: rateResolution.active,
    originalProductPriceNgn: rawPrice,
    approvedServiceChargePercent: approvedPercent,
    serviceChargeNgn,
    serviceChargeKobo,
    feesNgn,
    productRepaymentNgn,
    totalPayableNgn,
    totalPayableKobo,
    perInstalmentNgn,
    finalInstalmentNgn,
    firstInstalmentNgn: perInstalmentNgn,
    nextPaymentDueDate,
    schedule,
    snapshot,
  };
}

export function formatPricingDiffSummary(
  prevCfg: InstalmentPricingConfig,
  nextCfg: InstalmentPricingConfig
): string {
  const changes: string[] = [];
  const prevPayOnce = roundPercent(prevCfg.payOnceRate?.percent ?? 0);
  const nextPayOnce = roundPercent(nextCfg.payOnceRate?.percent ?? 0);
  if (prevPayOnce !== nextPayOnce) {
    changes.push(`Pay Once: ${prevPayOnce}% → ${nextPayOnce}%`);
  }
  for (const m of APPROVED_MONTHLY_DURATIONS) {
    const k = String(m);
    const p = prevCfg.monthlyRates[k];
    const n = nextCfg.monthlyRates[k];
    if (!p || !n || p.percent !== n.percent || p.active !== n.active) {
      changes.push(
        `Monthly ${m}m: ${p?.percent ?? 0}% (${p?.active ? 'on' : 'off'}) → ${n?.percent ?? 0}% (${n?.active ? 'on' : 'off'})`
      );
    }
  }
  const allWeekKeys = new Set([
    ...Object.keys(prevCfg.weeklyRates || {}),
    ...Object.keys(nextCfg.weeklyRates || {}),
  ]);
  for (const k of Array.from(allWeekKeys).sort((a, b) => Number(a) - Number(b))) {
    const p = prevCfg.weeklyRates[k];
    const n = nextCfg.weeklyRates[k];
    if (!p || !n || p.percent !== n.percent || p.active !== n.active) {
      changes.push(
        `Weekly ${k}w: ${p?.percent ?? 0}% (${p?.active ? 'on' : 'off'}) → ${n?.percent ?? 0}% (${n?.active ? 'on' : 'off'})`
      );
    }
  }
  return changes.length > 0 ? changes.join('; ') : 'Confirmed pricing rates (no numeric diff)';
}
