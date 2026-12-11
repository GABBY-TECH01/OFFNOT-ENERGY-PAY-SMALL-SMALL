import React, { useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Download,
  Printer,
  ShieldCheck,
  Truck,
  Wrench,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { Order, PaymentRecord } from '../types';
import { formatNgn } from '../utils/instalments';
import { buildReceiptDetailsModel, generateOrderReceiptPdf } from '../utils/receiptPdf';
import { DEFAULT_LOGO_URL } from '../utils/seedData';
import { sanitizeAssetImageUrl } from '../utils/sanitize';

interface ReceiptModalProps {
  payment?: PaymentRecord | null;
  order?: Order | null;
  orderPayments?: PaymentRecord[];
  onClose: () => void;
}

function toEpochMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  if (typeof val === 'string') {
    const ms = new Date(val).getTime();
    return Number.isNaN(ms) ? 0 : ms;
  }
  if (typeof val === 'object' && val !== null) {
    const maybeTs = val as { toMillis?: () => number; seconds?: number };
    if (typeof maybeTs.toMillis === 'function') return maybeTs.toMillis();
    if (typeof maybeTs.seconds === 'number') return maybeTs.seconds * 1000;
  }
  return 0;
}

function formatReceiptDate(val: unknown): string {
  const ms = toEpochMs(val);
  if (!ms) return 'Recorded';
  return new Date(ms).toLocaleDateString('en-NG', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function synthesizeOrderFromPayment(payment: PaymentRecord): Order {
  return {
    id: payment.orderId,
    orderNumber: payment.orderNumber,
    userId: payment.userId,
    customerName: payment.customerName,
    customerEmail: payment.customerEmail,
    customerPhone: 'On File',
    orderType: 'product_order',
    items: [{ productId: payment.orderId, name: `Order ${payment.orderNumber}`, model: '', category: 'Hybrid Inverters', quantity: 1, unitPriceNgn: payment.amountNgn, lineTotalNgn: payment.amountNgn }],
    subtotalNgn: payment.amountNgn,
    instalmentSurchargeNgn: 0,
    deliveryFeeNgn: 0,
    installationFeeNgn: 0,
    adminChargeNgn: 0,
    totalAmountNgn: payment.amountNgn,
    amountPaidNgn: payment.status === 'VERIFIED' ? payment.amountNgn : 0,
    outstandingBalanceNgn: payment.status === 'VERIFIED' ? 0 : payment.amountNgn,
    paymentPlan: 'full',
    paymentFrequency: 'full',
    durationMonths: 1,
    durationCount: 1,
    monthlyInstalmentNgn: payment.amountNgn,
    initialDepositNgn: payment.amountNgn,
    approvalStatus: 'NOT_REQUIRED',
    paymentStatus: payment.status === 'VERIFIED' ? 'FULLY_PAID' : 'AWAITING_VERIFICATION',
    paymentVerificationStatus: payment.status === 'VERIFIED' ? 'VERIFIED' : 'PENDING',
    orderStatus: payment.status === 'VERIFIED' ? 'FULLY_PAID_AWAITING_DELIVERY' : 'AWAITING_PAYMENT',
    deliveryAuthorized: payment.status === 'VERIFIED',
    fulfilmentType: 'DELIVERY',
    requiresInstallation: false,
    primaryReceiptNumber: payment.receiptNumber,
    deliveryAddress: 'Customer Address on File',
    acceptedPolicyAt: typeof payment.createdAt === 'string' ? payment.createdAt : new Date().toISOString(),
    overrideApplied: false,
    createdAt: payment.createdAt,
  };
}

export function ReceiptModal({ payment, order, orderPayments, onClose }: ReceiptModalProps) {
  const { logoUrl, storeSettings } = useStore();
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  const effectiveLogo = sanitizeAssetImageUrl(logoUrl, DEFAULT_LOGO_URL);
  const resolvedOrder = useMemo(
    () => order || (payment ? synthesizeOrderFromPayment(payment) : null),
    [order, payment]
  );

  const details = useMemo(() => {
    if (!resolvedOrder) return null;
    return buildReceiptDetailsModel({
      payment: payment || null,
      order: resolvedOrder,
      orderPayments,
      storeSettings,
      logoUrl: effectiveLogo,
    });
  }, [resolvedOrder, payment, orderPayments, storeSettings, effectiveLogo]);

  const chronologicalLedger = (orderPayments && orderPayments.length > 0
    ? orderPayments
    : payment
      ? [payment]
      : []
  )
    .slice()
    .sort((a, b) => toEpochMs(a.createdAt) - toEpochMs(b.createdAt));

  if (!details || !resolvedOrder) return null;

  const handleDownloadPdf = async () => {
    if (downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      await generateOrderReceiptPdf({
        payment: payment || null,
        order: resolvedOrder,
        orderPayments,
        storeSettings,
        logoUrl: effectiveLogo,
      });
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-2xl w-full max-h-[92dvh] flex flex-col shadow-2xl overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 no-print shrink-0">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
              Official Order &amp; Payment Receipt
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={downloadingPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              {downloadingPdf ? 'Generating PDF...' : 'Download PDF'}
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close receipt"
              className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-5 sm:p-7 space-y-5 overflow-y-auto">
          {/* Official Brand Header + Verification Seal */}
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
            <div>
              <img
                src={effectiveLogo}
                alt="OFFNOT ENERGY"
                decoding="async"
                className="h-14 w-auto object-contain mb-2 rounded-lg bg-white p-1"
              />
              <p className="text-xs font-extrabold text-slate-900 dark:text-white tracking-wide">
                {details.companyName} · CLEAN ENERGY, STRONGER TOMORROW
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-num mt-0.5">
                Customer Service: {details.customerServicePhone} · {details.companyEmail}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Dugbe Branch: 07064159047 · Dalute Branch: 08087928125
              </p>
            </div>

            <div className="flex sm:flex-col items-center sm:items-end justify-between gap-3">
              <div className="flex items-center gap-3">
                <svg
                  width="64"
                  height="64"
                  viewBox="0 0 100 100"
                  aria-label={details.isVerified ? 'OFFNOT Verified Seal' : 'OFFNOT Pending Seal'}
                  className="shrink-0"
                >
                  <circle
                    cx="50"
                    cy="50"
                    r="44"
                    fill="none"
                    stroke={details.isVerified ? '#047857' : '#d97706'}
                    strokeWidth="3"
                    strokeDasharray="4 2"
                  />
                  <circle
                    cx="50"
                    cy="50"
                    r="36"
                    fill="none"
                    stroke={details.isVerified ? '#047857' : '#d97706'}
                    strokeWidth="1.5"
                  />
                  <text
                    x="50"
                    y="30"
                    textAnchor="middle"
                    fontSize="8.5"
                    fontWeight="800"
                    fill={details.isVerified ? '#047857' : '#b45309'}
                    letterSpacing="0.8"
                  >
                    OFFNOT ENERGY
                  </text>
                  <path
                    d="M36 51 L46 61 L65 40"
                    fill="none"
                    stroke={details.isVerified ? '#047857' : '#d97706'}
                    strokeWidth="5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <text
                    x="50"
                    y="77"
                    textAnchor="middle"
                    fontSize="7.5"
                    fontWeight="800"
                    fill={details.isVerified ? '#047857' : '#b45309'}
                    letterSpacing="0.7"
                  >
                    {details.isVerified ? 'VERIFIED SEAL' : 'PENDING CHECK'}
                  </text>
                </svg>

                <div className="sm:text-right">
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    RECEIPT NO.
                  </p>
                  <p className="text-sm font-extrabold text-slate-900 dark:text-slate-100 font-mono-num">
                    {details.receiptNumber}
                  </p>
                  <div
                    className={`inline-flex items-center gap-1 mt-1.5 text-xs font-bold ${
                      details.isVerified
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {details.verificationStatus}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 24-Point Customer & Order Details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-sm">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Customer Name</p>
              <p className="font-semibold text-slate-900 dark:text-slate-100">{details.customerName}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Customer Email &amp; Phone</p>
              <p className="font-medium text-slate-800 dark:text-slate-200 break-all">
                {details.customerEmail} · <span className="font-mono-num">{details.customerPhone}</span>
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Order Reference</p>
              <p className="font-semibold font-mono-num text-slate-900 dark:text-slate-100">
                {details.orderReference}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Gateway / Bank Reference</p>
              <p className="font-semibold font-mono-num text-slate-800 dark:text-slate-200 break-all">
                {details.gatewayReference}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Payment Method</p>
              <p className="font-medium text-slate-800 dark:text-slate-200">{details.paymentMethod}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Instalment Plan &amp; Duration</p>
              <p className="font-medium text-slate-800 dark:text-slate-200">{details.instalmentDuration}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Order / Receipt Date</p>
              <p className="font-medium font-mono-num text-slate-800 dark:text-slate-200">
                {details.orderDate}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Payment Verified By</p>
              <p className="font-semibold text-emerald-800 dark:text-emerald-300">
                {details.verifiedByLabel}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Payment Status</p>
              <p className="font-bold text-slate-900 dark:text-slate-100">{details.paymentStatus}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {resolvedOrder.requiresInstallation ? 'Delivery / Installation Status' : 'Delivery / Collection Status'}
              </p>
              <p className="font-medium text-slate-800 dark:text-slate-200">
                {details.deliveryInstallStatus}
              </p>
            </div>
          </div>

          {/* Branch Pickup or Customer Delivery Address Card */}
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/25 p-4 flex items-start gap-3">
            {resolvedOrder.fulfilmentType === 'BRANCH_PICKUP' ? (
              <Building2 className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
            ) : resolvedOrder.requiresInstallation ? (
              <Wrench className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <Truck className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
            )}
            <div className="text-xs space-y-0.5">
              <p className="font-extrabold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                {details.fulfilment.modeLabel}
              </p>
              <p className="font-bold text-slate-900 dark:text-white text-sm">
                {details.fulfilment.locationTitle}
              </p>
              <p className="text-slate-700 dark:text-slate-300">{details.fulfilment.locationAddress}</p>
              {details.fulfilment.locationPhone && (
                <p className="text-slate-600 dark:text-slate-400 font-mono-num">
                  Contact Phone: {details.fulfilment.locationPhone}
                </p>
              )}
            </div>
          </div>

          {/* Purchased Items & Monetary Totals */}
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-4 space-y-2">
            <div className="pb-2 border-b border-slate-200 dark:border-slate-700">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                Product(s) / Package Purchased
              </p>
              <p className="text-sm font-bold text-slate-900 dark:text-white">{details.itemsSummary}</p>
            </div>

            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
              <span>Original Product / Package Price</span>
              <span className="font-mono-num font-semibold">{formatNgn(details.originalPriceNgn)}</span>
            </div>
            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
              <span>
                Instalment Service Charge ({resolvedOrder.approvedServiceChargePercent ?? 0}%)
              </span>
              <span className="font-mono-num font-semibold">{formatNgn(details.serviceChargeNgn)}</span>
            </div>
            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
              <span>Delivery / Logistics Charge</span>
              <span className="font-mono-num font-semibold">{formatNgn(details.deliveryChargeNgn)}</span>
            </div>
            <div className="flex items-center justify-between text-xs font-bold text-slate-900 dark:text-white pt-1.5 border-t border-slate-200 dark:border-slate-700">
              <span>Total Order Amount</span>
              <span className="font-mono-num">{formatNgn(details.totalOrderAmountNgn)}</span>
            </div>
            <div className="flex items-center justify-between text-sm pt-1">
              <span className="text-slate-700 dark:text-slate-200 font-semibold">
                {payment ? 'Amount Submitted (This Receipt)' : 'Total Verified Paid'}
              </span>
              <span className="text-lg font-extrabold text-emerald-800 dark:text-emerald-400 font-mono-num">
                {formatNgn(details.amountPaidNgn)}
              </span>
            </div>
            {payment && (
              <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                <span>Cumulative Verified Paid</span>
                <span className="font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">
                  {formatNgn(details.cumulativePaidNgn)}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-slate-100">
              <span>Outstanding Balance</span>
              <span className="font-mono-num text-orange-700 dark:text-orange-400">
                {formatNgn(details.outstandingBalanceNgn)}
              </span>
            </div>
          </div>

          {/* Chronological Payment Audit Ledger */}
          {chronologicalLedger.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                Official Order Payment Audit Ledger ({chronologicalLedger.length})
              </p>
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-x-auto">
                <table className="w-full text-xs text-left min-w-[440px]">
                  <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Receipt</th>
                      <th className="px-3 py-2 font-semibold">Date</th>
                      <th className="px-3 py-2 font-semibold">Gateway / Ref</th>
                      <th className="px-3 py-2 font-semibold">Amount</th>
                      <th className="px-3 py-2 font-semibold text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {chronologicalLedger.map((entry) => {
                      const isCurrent = Boolean(payment && entry.id === payment.id);
                      return (
                        <tr
                          key={entry.id}
                          className={isCurrent ? 'bg-emerald-50/60 dark:bg-emerald-950/25' : ''}
                        >
                          <td className="px-3 py-2 font-mono-num font-semibold text-slate-900 dark:text-slate-100">
                            {entry.receiptNumber}
                          </td>
                          <td className="px-3 py-2 font-mono-num text-slate-600 dark:text-slate-400">
                            {formatReceiptDate(entry.createdAt)}
                          </td>
                          <td className="px-3 py-2 font-mono-num text-slate-600 dark:text-slate-300 truncate max-w-[140px]">
                            {entry.reference}
                          </td>
                          <td className="px-3 py-2 font-mono-num font-bold text-slate-900 dark:text-slate-100">
                            {formatNgn(entry.amountNgn)}
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-bold ${
                              entry.status === 'VERIFIED'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : entry.status === 'PENDING_VERIFICATION'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-red-700 dark:text-red-400'
                            }`}
                          >
                            {entry.status}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed border-t border-slate-100 dark:border-slate-800 pt-4">
            Official OFFNOT ENERGY Document · Clean Energy, Stronger Tomorrow. Every order and
            payment carries a verifiable receipt number (<span className="font-mono-num">RCP-*</span>).
            Delivery or installation is unlocked strictly after 100% verified full payment. Customer
            Service: {details.customerServicePhone} · {details.companyEmail}.
          </p>
        </div>
      </div>
    </div>
  );
}
