/**
 * OFFNOT ENERGY — Single Authoritative Instalment Pricing & Monetary Calculation Engine
 * Shared by both browser UI (src/utils/instalments.ts) and backend server (server.ts).
 *
 * STRICT BUSINESS FORMULAS:
 *   Service Charge  = Original Product Price × Approved Percentage / 100  (applied ONCE, NEVER compounded)
 *   Total Repayment = Original Product Price + Service Charge
 *   Instalment      = Total Repayment / Number of Payment Periods (final instalment adjusted for rounding)
 *   Pay Once        = 0% service charge
 *
 * DEFAULT SAFE STARTUP STATE:
 *   All instalment service charge percentages default to 0% until management approves real rates.
 */

export type InstalmentFrequency = 'full' | 'monthly' | 'weekly';

export interface DurationRateOption {
  percent: number;
  active: boolean;
}

export interface InstalmentPricingConfig {
  maxApprovedMonths: number;
  monthlyRates: Record<string, DurationRateOption>;
  weeklyRates: Record<string, DurationRateOption>;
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

export const APPROVED_MONTHLY_DURATIONS = [1, 2, 3, 4] as const;
export const EXTENDED_MONTHLY_DURATIONS = [5, 6, 9, 12] as const;
export const ALL_MONTHLY_CONFIG_DURATIONS = [1, 2, 3, 4, 5, 6, 9, 12] as const;

export const APPROVED_WEEKLY_DURATIONS = [2, 4, 8, 12, 16] as const;
export const EXTENDED_WEEKLY_DURATIONS = [24, 36, 52] as const;
export const ALL_WEEKLY_CONFIG_DURATIONS = [2, 4, 8, 12, 16, 24, 36, 52] as const;

export function createDefaultInstalmentPricingConfig(): InstalmentPricingConfig {
  const monthlyRates: Record<string, DurationRateOption> = {};
  for (const m of APPROVED_MONTHLY_DURATIONS) {
    monthlyRates[String(m)] = { percent: 0, active: true };
  }
  for (const m of EXTENDED_MONTHLY_DURATIONS) {
    monthlyRates[String(m)] = { percent: 0, active: false };
  }

  const weeklyRates: Record<string, DurationRateOption> = {};
  for (const w of APPROVED_WEEKLY_DURATIONS) {
    weeklyRates[String(w)] = { percent: 0, active: true };
  }
  for (const w of EXTENDED_WEEKLY_DURATIONS) {
    weeklyRates[String(w)] = { percent: 0, active: false };
  }

  return {
    maxApprovedMonths: 4,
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
  const maxApprovedMonths = 4; // Enforced by database policy unless management explicitly extends SQL trigger

  const monthlyRates: Record<string, DurationRateOption> = {};
  for (const m of ALL_MONTHLY_CONFIG_DURATIONS) {
    const key = String(m);
    const entry = raw?.monthlyRates?.[key];
    const withinMax = m <= maxApprovedMonths;
    monthlyRates[key] = {
      percent: roundPercent(entry?.percent ?? defaults.monthlyRates[key]?.percent ?? 0),
      active: withinMax ? (entry ? Boolean(entry.active) : true) : false,
    };
  }

  const weeklyRates: Record<string, DurationRateOption> = {};
  for (const w of ALL_WEEKLY_CONFIG_DURATIONS) {
    const key = String(w);
    const entry = raw?.weeklyRates?.[key];
    const withinMax = w <= maxApprovedMonths * 4;
    weeklyRates[key] = {
      percent: roundPercent(entry?.percent ?? defaults.weeklyRates[key]?.percent ?? 0),
      active: withinMax ? (entry ? Boolean(entry.active) : true) : false,
    };
  }

  return {
    maxApprovedMonths,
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
    monthlyRates?: Record<string, { percent?: unknown; active?: unknown }>;
    weeklyRates?: Record<string, { percent?: unknown; active?: unknown }>;
  };

  const checkGroup = (
    group: Record<string, { percent?: unknown; active?: unknown }> | undefined,
    allowedKeys: readonly number[],
    maxAllowedKey: number,
    unitLabel: string
  ): string | null => {
    if (!group || typeof group !== 'object') return null;
    for (const key of Object.keys(group)) {
      const numKey = Number(key);
      if (!allowedKeys.includes(numKey)) {
        return `Unsupported ${unitLabel} duration key "${key}".`;
      }
      const item = group[key];
      if (!item || typeof item !== 'object') {
        return `Invalid rate entry for ${key} ${unitLabel}.`;
      }
      const pct = Number(item.percent);
      if (!Number.isFinite(pct) || Number.isNaN(pct) || pct < 0 || pct > 100) {
        return `Percentage rate for ${key} ${unitLabel} must be between 0% and 100%.`;
      }
      if (Boolean(item.active) && numKey > maxAllowedKey) {
        return `${key} ${unitLabel} exceeds OFFNOT ENERGY approved 4-month maximum duration and cannot be activated without management approval.`;
      }
    }
    return null;
  };

  const monthlyErr = checkGroup(obj.monthlyRates, ALL_MONTHLY_CONFIG_DURATIONS, 4, 'month(s)');
  if (monthlyErr) return { valid: false, message: monthlyErr };

  const weeklyErr = checkGroup(obj.weeklyRates, ALL_WEEKLY_CONFIG_DURATIONS, 16, 'week(s)');
  if (weeklyErr) return { valid: false, message: weeklyErr };

  return { valid: true, config: normalizePricingConfig(obj as Partial<InstalmentPricingConfig>) };
}

export function getActiveMonthlyDurations(config?: InstalmentPricingConfig | null): number[] {
  const norm = normalizePricingConfig(config);
  return APPROVED_MONTHLY_DURATIONS.filter((m) => norm.monthlyRates[String(m)]?.active);
}

export function getActiveWeeklyDurations(config?: InstalmentPricingConfig | null): number[] {
  const norm = normalizePricingConfig(config);
  return APPROVED_WEEKLY_DURATIONS.filter((w) => norm.weeklyRates[String(w)]?.active);
}

export function resolveApprovedServiceChargePercent(
  config: InstalmentPricingConfig | null | undefined,
  frequency: InstalmentFrequency,
  durationCount: number
): { percent: number; active: boolean } {
  if (frequency === 'full') {
    return { percent: 0, active: true };
  }
  const norm = normalizePricingConfig(config);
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
        ? Math.min(16, Math.max(2, Math.round(Number(input.durationCount) || 4)))
        : Math.min(4, Math.max(1, Math.round(Number(input.durationCount) || 1)));

  const durationMonths =
    freq === 'full'
      ? 1
      : freq === 'weekly'
        ? Math.min(4, Math.max(1, Math.ceil(durationCount / 4)))
        : durationCount;

  const rateResolution =
    typeof input.explicitPercentOverride === 'number' &&
    Number.isFinite(input.explicitPercentOverride) &&
    input.explicitPercentOverride >= 0
      ? { percent: roundPercent(input.explicitPercentOverride), active: true }
      : resolveApprovedServiceChargePercent(input.pricingConfig, freq, durationCount);

  const approvedPercent = freq === 'full' ? 0 : rateResolution.percent;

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
  for (const m of APPROVED_MONTHLY_DURATIONS) {
    const k = String(m);
    const p = prevCfg.monthlyRates[k];
    const n = nextCfg.monthlyRates[k];
    if (!p || !n || p.percent !== n.percent || p.active !== n.active) {
      changes.push(
        `Monthly ${m}m: ${p?.percent ?? 0}% (${p?.active ? 'on' : 'off'}) → ${n.percent}% (${n.active ? 'on' : 'off'})`
      );
    }
  }
  for (const w of APPROVED_WEEKLY_DURATIONS) {
    const k = String(w);
    const p = prevCfg.weeklyRates[k];
    const n = nextCfg.weeklyRates[k];
    if (!p || !n || p.percent !== n.percent || p.active !== n.active) {
      changes.push(
        `Weekly ${w}w: ${p?.percent ?? 0}% (${p?.active ? 'on' : 'off'}) → ${n.percent}% (${n.active ? 'on' : 'off'})`
      );
    }
  }
  return changes.length > 0 ? changes.join('; ') : 'Confirmed pricing rates (no numeric diff)';
}
