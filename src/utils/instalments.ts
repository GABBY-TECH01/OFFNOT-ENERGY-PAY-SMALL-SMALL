import type { InstalmentScheduleItem, Order, PaymentFrequency, Product } from '../types';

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

export const WEEKLY_PRESET_DURATIONS = [4, 8, 12, 16, 24, 36, 52];
export const MONTHLY_PRESET_DURATIONS = [1, 2, 3, 4, 5, 6, 9, 12];

export function resolveInitialDepositPercent(
  itemDepositPercent: number | undefined,
  storeDefaultDepositPercent: number | undefined
): number {
  if (typeof itemDepositPercent === 'number' && Number.isFinite(itemDepositPercent) && itemDepositPercent > 0) {
    return Math.min(90, Math.max(0, itemDepositPercent));
  }
  if (
    typeof storeDefaultDepositPercent === 'number' &&
    Number.isFinite(storeDefaultDepositPercent)
  ) {
    return Math.min(90, Math.max(0, storeDefaultDepositPercent));
  }
  return 80;
}

export interface InstalmentCalculation {
  basePriceNgn: number;
  instalmentSurchargeNgn: number;
  paymentFrequency: PaymentFrequency;
  durationCount: number;
  durationMonths: number;
  adminChargePercent: number;
  adminChargeNgn: number;
  totalPayableNgn: number;
  initialDepositPercent: number;
  initialDepositNgn: number;
  remainingPrincipalNgn: number;
  monthlyInstalmentNgn: number;
  periodInstalmentNgn: number;
  periodLabel: string;
  schedule: InstalmentScheduleItem[];
  nextPaymentDueDate: string;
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
 * Progressive 1-Year (Up to 12 Months / 52 Weeks) Instalment Calculator:
 * - Outright Full Payment (`paymentFrequency === 'full'`): ₦0 added, exact listed price.
 * - Monthly Instalment (`1..12` months): longer months strictly add more markup (`monthlyMarkupPercent` per month + scaled base fee).
 * - Weekly Instalment (`2..52` weeks): longer weeks strictly add more markup (`weeklyMarkupPercent` per week + scaled base fee).
 */
export function calculateInstalmentPlan(params: {
  basePriceNgn: number;
  durationMonths: number;
  paymentFrequency?: PaymentFrequency;
  durationCount?: number;
  monthlyMarkupPercent?: number;
  weeklyMarkupPercent?: number;
  instalmentSurchargeNgn?: number;
  initialDepositPercent?: number;
  adminChargePercent?: number;
  startDate?: Date;
}): InstalmentCalculation {
  const basePriceNgn = Math.max(0, Math.round(params.basePriceNgn));
  const rawFreq: PaymentFrequency =
    params.paymentFrequency ?? (params.durationMonths <= 1 ? 'full' : 'monthly');

  const start = params.startDate ?? new Date();

  if (rawFreq === 'full') {
    const dueDate = addMonthsIso(start, 0);
    return {
      basePriceNgn,
      instalmentSurchargeNgn: 0,
      paymentFrequency: 'full',
      durationCount: 1,
      durationMonths: 1,
      adminChargePercent: 0,
      adminChargeNgn: 0,
      totalPayableNgn: basePriceNgn,
      initialDepositPercent: 0,
      initialDepositNgn: basePriceNgn,
      remainingPrincipalNgn: 0,
      monthlyInstalmentNgn: basePriceNgn,
      periodInstalmentNgn: basePriceNgn,
      periodLabel: 'Full Payment (100%)',
      nextPaymentDueDate: dueDate,
      schedule: [
        {
          instalmentNumber: 1,
          label: 'Full Payment (100%)',
          dueDate,
          amountNgn: basePriceNgn,
          status: 'PENDING',
        },
      ],
    };
  }

  const isWeekly = rawFreq === 'weekly';
  const durationCount = isWeekly
    ? Math.min(52, Math.max(2, Math.round(params.durationCount ?? Math.round(params.durationMonths * 4))))
    : Math.min(12, Math.max(1, Math.round(params.durationCount ?? params.durationMonths)));

  const durationMonths = isWeekly
    ? Math.min(12, Math.max(1, Math.ceil(durationCount / 4.333)))
    : durationCount;

  const monthlyRate = Math.max(0, Number(params.monthlyMarkupPercent ?? 2.0));
  const weeklyRate = Math.max(0, Number(params.weeklyMarkupPercent ?? 0.5));
  const baseFlatFee = Math.max(0, Math.round(Number(params.instalmentSurchargeNgn || 0)));

  // Scale base surcharge proportionally so 1 month is small, 2 months is higher, ..., 12 months is highest
  const equivMonths = isWeekly ? durationCount / 4.333 : durationCount;
  const scaledFlatFee =
    baseFlatFee > 0 ? Math.round((baseFlatFee / 3) * equivMonths) : 0;

  const percentFee = isWeekly
    ? Math.round((basePriceNgn * weeklyRate * durationCount) / 100)
    : Math.round((basePriceNgn * monthlyRate * durationCount) / 100);

  // Guarantee strictly positive progressive fee if rate > 0 or baseFlatFee > 0
  const instalmentSurchargeNgn = Math.max(0, percentFee + scaledFlatFee);

  const adminChargePercent = Math.max(0, Number(params.adminChargePercent || 0));
  const initialDepositPercent = Math.max(0, Math.min(90, Number(params.initialDepositPercent || 0)));

  const adminChargeNgn = Math.round((basePriceNgn * adminChargePercent) / 100);
  const totalPayableNgn = basePriceNgn + instalmentSurchargeNgn + adminChargeNgn;
  const unitName = isWeekly ? 'Week' : 'Month';
  const schedule: InstalmentScheduleItem[] = [];

  const getDueDateForStep = (stepIndex: number) =>
    isWeekly ? addDaysIso(start, stepIndex * 7) : addMonthsIso(start, stepIndex);

  if (initialDepositPercent > 0 && durationCount > 1) {
    const initialDepositNgn = Math.round((totalPayableNgn * initialDepositPercent) / 100);
    const remainingPrincipalNgn = totalPayableNgn - initialDepositNgn;
    const remainingPeriods = Math.max(1, durationCount - 1);
    const basePeriodAmt = Math.floor(remainingPrincipalNgn / remainingPeriods);
    const remainder = remainingPrincipalNgn - basePeriodAmt * remainingPeriods;

    schedule.push({
      instalmentNumber: 1,
      label: `${unitName} 1 (Initial Deposit ${initialDepositPercent}%)`,
      dueDate: getDueDateForStep(0),
      amountNgn: initialDepositNgn,
      status: 'PENDING',
    });

    for (let i = 1; i < durationCount; i++) {
      const amount = i === durationCount - 1 ? basePeriodAmt + remainder : basePeriodAmt;
      schedule.push({
        instalmentNumber: i + 1,
        label: `${unitName} ${i + 1} of ${durationCount}`,
        dueDate: getDueDateForStep(i),
        amountNgn: amount,
        status: 'PENDING',
      });
    }

    return {
      basePriceNgn,
      instalmentSurchargeNgn,
      paymentFrequency: rawFreq,
      durationCount,
      durationMonths,
      adminChargePercent,
      adminChargeNgn,
      totalPayableNgn,
      initialDepositPercent,
      initialDepositNgn,
      remainingPrincipalNgn,
      monthlyInstalmentNgn: basePeriodAmt,
      periodInstalmentNgn: basePeriodAmt,
      periodLabel: isWeekly ? 'Weekly Instalment' : 'Monthly Instalment',
      nextPaymentDueDate: schedule[0].dueDate,
      schedule,
    };
  }

  const basePeriodAmt = Math.floor(totalPayableNgn / durationCount);
  const remainder = totalPayableNgn - basePeriodAmt * durationCount;

  for (let i = 0; i < durationCount; i++) {
    const amount = i === durationCount - 1 ? basePeriodAmt + remainder : basePeriodAmt;
    schedule.push({
      instalmentNumber: i + 1,
      label:
        durationCount === 1
          ? '1-Month Instalment Plan'
          : `${unitName} ${i + 1} of ${durationCount}`,
      dueDate: getDueDateForStep(i),
      amountNgn: amount,
      status: 'PENDING',
    });
  }

  return {
    basePriceNgn,
    instalmentSurchargeNgn,
    paymentFrequency: rawFreq,
    durationCount,
    durationMonths,
    adminChargePercent,
    adminChargeNgn,
    totalPayableNgn,
    initialDepositPercent: 0,
    initialDepositNgn: schedule[0].amountNgn,
    remainingPrincipalNgn: totalPayableNgn - schedule[0].amountNgn,
    monthlyInstalmentNgn: basePeriodAmt,
    periodInstalmentNgn: basePeriodAmt,
    periodLabel: isWeekly ? 'Weekly Instalment' : 'Monthly Instalment',
    nextPaymentDueDate: schedule[0].dueDate,
    schedule,
  };
}

export function formatOrderPlanLabel(order: Pick<Order, 'paymentPlan' | 'paymentFrequency' | 'durationCount' | 'durationMonths'>): string {
  if (order.paymentPlan === 'full' || order.paymentFrequency === 'full') {
    return 'Full Payment';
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
      return 'AWAITING PAYMENT';
    case 'IN_INSTALMENT':
      return 'INSTALMENT IN PROGRESS';
    case 'FULLY_PAID_AWAITING_DELIVERY':
      return 'FULLY PAID – AWAITING DELIVERY';
    case 'SCHEDULED_FOR_INSTALLATION':
      return 'SCHEDULED FOR INSTALLATION';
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

export function downloadCsv(filename: string, rows: Record<string, string | number | boolean | undefined>[]) {
  if (rows.length === 0) return;
  const headers = Object.keys(rows[0]);
  const csvLines = [
    headers.join(','),
    ...rows.map((row) =>
      headers
        .map((h) => {
          const val = row[h] ?? '';
          const escaped = String(val).replace(/"/g, '""');
          return `"${escaped}"`;
        })
        .join(',')
    ),
  ];
  const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
