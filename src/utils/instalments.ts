import {
  APPROVED_MONTHLY_DURATIONS,
  APPROVED_WEEKLY_DURATIONS,
  computeAuthoritativeInstalmentPricing,
  createDefaultInstalmentPricingConfig,
  type InstalmentPricingConfig,
  type OrderPricingSnapshot,
  STRICT_RELEASE_POLICY_COPY,
} from '../shared/instalmentPricing';
import type { InstalmentScheduleItem, Order, PaymentFrequency, Product } from '../types';

export {
  APPROVED_MONTHLY_DURATIONS,
  APPROVED_WEEKLY_DURATIONS,
  createDefaultInstalmentPricingConfig,
  STRICT_RELEASE_POLICY_COPY,
};
export type { InstalmentPricingConfig, OrderPricingSnapshot };

export function formatNgn(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `₦${safe.toLocaleString('en-NG')}`;
}

export function getEffectiveProductPrice(product: Product, isInstaller: boolean): number {
  if (isInstaller && typeof product.installerPriceNgn === 'number' && product.installerPriceNgn > 0) {
    return Math.round(product.installerPriceNgn);
  }
  return Math.round(product.priceNgn || 0);
}

export const WEEKLY_PRESET_DURATIONS = [...APPROVED_WEEKLY_DURATIONS];
export const MONTHLY_PRESET_DURATIONS = [...APPROVED_MONTHLY_DURATIONS];

/**
 * Retained for legacy prop compatibility; equal period division now applies by default (0%).
 */
export function resolveInitialDepositPercent(
  _itemDepositPercent?: number,
  _storeDefaultDepositPercent?: number
): number {
  return 0;
}

export interface InstalmentCalculation {
  basePriceNgn: number;
  approvedServiceChargePercent: number;
  serviceChargeNgn: number;
  serviceChargeKobo: number;
  instalmentSurchargeNgn: number;
  paymentFrequency: PaymentFrequency;
  durationCount: number;
  durationMonths: number;
  isOptionActive: boolean;
  adminChargePercent: number;
  adminChargeNgn: number;
  totalPayableNgn: number;
  totalPayableKobo: number;
  initialDepositPercent: number;
  initialDepositNgn: number;
  remainingPrincipalNgn: number;
  monthlyInstalmentNgn: number;
  periodInstalmentNgn: number;
  finalInstalmentNgn: number;
  periodLabel: string;
  schedule: InstalmentScheduleItem[];
  nextPaymentDueDate: string;
  snapshot: OrderPricingSnapshot;
}

export function addMonthsIso(startDate: Date, monthsToAdd: number): string {
  const d = new Date(startDate.getTime());
  d.setMonth(d.getMonth() + monthsToAdd);
  return d.toISOString().split('T')[0];
}

export function addDaysIso(startDate: Date, daysToAdd: number): string {
  const d = new Date(startDate.getTime());
  d.setDate(d.getDate() + daysToAdd);
  return d.toISOString().split('T')[0];
}

/**
 * Authoritative OFFNOT ENERGY Instalment Calculator:
 * - Service Charge = Original Product Price × Approved Percentage / 100 (applied ONCE, never compounded)
 * - Total Repayment = Original Product Price + Service Charge
 * - Instalment Amount = Total Repayment / Periods (final period adjusted for rounding differences)
 *   - Pay Once = Super Admin configurable rate (defaults to 0% if unconfigured)
 *   - Every instalment service charge defaults to 0% until Super Admin configures approved rates.
 */
export function calculateInstalmentPlan(params: {
  basePriceNgn: number;
  durationMonths: number;
  paymentFrequency?: PaymentFrequency;
  durationCount?: number;
  pricingConfig?: InstalmentPricingConfig | null;
  approvedServiceChargePercent?: number;
  monthlyMarkupPercent?: number;
  weeklyMarkupPercent?: number;
  instalmentSurchargeNgn?: number;
  initialDepositPercent?: number;
  adminChargePercent?: number;
  feesNgn?: number;
  startDate?: Date;
}): InstalmentCalculation {
  const rawFreq: PaymentFrequency =
    params.paymentFrequency ?? (params.durationMonths <= 1 ? 'full' : 'monthly');

  const res = computeAuthoritativeInstalmentPricing({
    originalPriceNgn: params.basePriceNgn,
    paymentFrequency: rawFreq,
    durationCount:
      rawFreq === 'weekly'
        ? params.durationCount ?? Math.min(52, Math.max(1, Math.round(params.durationMonths * 4)))
        : params.durationCount ?? params.durationMonths,
    pricingConfig: params.pricingConfig,
    explicitPercentOverride:
      typeof params.approvedServiceChargePercent === 'number'
        ? params.approvedServiceChargePercent
        : undefined,
    feesNgn: params.feesNgn,
    startDate: params.startDate,
  });

  const periodLabel =
    res.paymentFrequency === 'full'
      ? `Pay Once (${res.approvedServiceChargePercent}% Service Charge)`
      : res.paymentFrequency === 'weekly'
        ? 'Weekly Instalment'
        : 'Monthly Instalment';

  return {
    basePriceNgn: res.originalProductPriceNgn,
    approvedServiceChargePercent: res.approvedServiceChargePercent,
    serviceChargeNgn: res.serviceChargeNgn,
    serviceChargeKobo: res.serviceChargeKobo,
    instalmentSurchargeNgn: res.serviceChargeNgn,
    paymentFrequency: res.paymentFrequency,
    durationCount: res.durationCount,
    durationMonths: res.durationMonths,
    isOptionActive: res.isOptionActive,
    adminChargePercent: 0,
    adminChargeNgn: 0,
    totalPayableNgn: res.totalPayableNgn,
    totalPayableKobo: res.totalPayableKobo,
    initialDepositPercent: 0,
    initialDepositNgn: res.firstInstalmentNgn,
    remainingPrincipalNgn: Math.max(0, res.totalPayableNgn - res.firstInstalmentNgn),
    monthlyInstalmentNgn: res.perInstalmentNgn,
    periodInstalmentNgn: res.perInstalmentNgn,
    finalInstalmentNgn: res.finalInstalmentNgn,
    periodLabel,
    schedule: res.schedule.map((item) => ({
      instalmentNumber: item.instalmentNumber,
      label: item.label,
      dueDate: item.dueDate,
      amountNgn: item.amountNgn,
      status: item.status,
    })),
    nextPaymentDueDate: res.nextPaymentDueDate,
    snapshot: res.snapshot,
  };
}

export function formatOrderPlanLabel(
  order: Pick<Order, 'paymentPlan' | 'paymentFrequency' | 'durationCount' | 'durationMonths'> & {
    approvedServiceChargePercent?: number;
  }
): string {
  if (order.paymentPlan === 'full' || order.paymentFrequency === 'full') {
    const pct =
      typeof order.approvedServiceChargePercent === 'number' &&
      Number.isFinite(order.approvedServiceChargePercent)
        ? Math.max(0, Math.round(order.approvedServiceChargePercent * 100) / 100)
        : null;
    return pct === null ? 'Pay Once' : `Pay Once (${pct}%)`;
  }
  if (order.paymentFrequency === 'weekly') {
    const weeks = order.durationCount || Math.max(2, (order.durationMonths || 1) * 4);
    return `${weeks}-Week Weekly Instalment`;
  }
  const months = order.durationCount || order.durationMonths || 1;
  return `${months}-Month${months > 1 ? 's' : ''} Monthly Instalment`;
}

export const INSTALLER_WHATSAPP_GROUP_URL =
  'https://chat.whatsapp.com/L1Fp8uHF0wcBbmSBiOS6eK?s=cl&iam=2';

export function normalizeWhatsAppNumber(phone?: string): string {
  const digits = (phone || '07047053453').replace(/[^\d+]/g, '').replace(/^\+/, '');
  if (!digits) return '2347047053453';
  if (digits.startsWith('0') && digits.length >= 10) {
    return `234${digits.slice(1)}`;
  }
  return digits;
}

export function buildWhatsAppLink(message: string, phoneNumber = '2347047053453'): string {
  return `https://wa.me/${normalizeWhatsAppNumber(phoneNumber)}?text=${encodeURIComponent(message)}`;
}

export function formatCustomerWhatsAppLink(phone: string, message?: string): string | null {
  const digits = phone.replace(/[^\d+]/g, '').replace(/^\+/, '');
  if (!digits || digits.length < 7) return null;
  let normalized = digits;
  if (normalized.startsWith('0') && normalized.length >= 10) {
    normalized = `234${normalized.slice(1)}`;
  }
  const base = `https://wa.me/${normalized}`;
  return message ? `${base}?text=${encodeURIComponent(message)}` : base;
}

export function formatOrderStatusLabel(status: string): string {
  switch (status) {
    case 'PENDING_APPROVAL':
      return 'PENDING MANAGEMENT APPROVAL';
    case 'AWAITING_PAYMENT':
      return 'AWAITING FULL PAYMENT';
    case 'IN_INSTALMENT':
      return 'AWAITING FULL PAYMENT';
    case 'FULLY_PAID_AWAITING_DELIVERY':
      return 'PAYMENT COMPLETED — READY FOR FULFILMENT';
    case 'SCHEDULED_FOR_INSTALLATION':
      return 'SCHEDULED FOR FULFILMENT';
    case 'COMPLETED':
      return 'COMPLETED';
    case 'CANCELLED':
      return 'CANCELLED';
    case 'REJECTED':
      return 'APPLICATION DECLINED';
    case 'REFUND_REQUESTED':
      return 'REFUND REQUESTED';
    case 'REFUNDED':
      return 'REFUNDED';
    default:
      return status;
  }
}

export function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const formulaSafe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${formulaSafe.replace(/"/g, '""')}"`;
}

export function serializeCsvRows(
  rows: Record<string, string | number | boolean | undefined>[]
): string {
  if (rows.length === 0) return '';
  const headers = Object.keys(rows[0]);
  return [
    headers.map((h) => sanitizeCsvCell(h)).join(','),
    ...rows.map((row) => headers.map((h) => sanitizeCsvCell(row[h])).join(',')),
  ].join('\n');
}

export function downloadCsv(
  filename: string,
  rows: Record<string, string | number | boolean | undefined>[]
) {
  if (rows.length === 0) return;
  const csvContent = serializeCsvRows(rows);
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
