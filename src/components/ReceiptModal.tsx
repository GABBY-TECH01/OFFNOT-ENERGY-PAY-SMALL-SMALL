import React from 'react';
import { CheckCircle2, Printer, ShieldCheck, X } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { Order, PaymentRecord } from '../types';
import { formatNgn } from '../utils/instalments';
import { DEFAULT_LOGO_URL } from '../utils/seedData';
import { sanitizeAssetImageUrl, sanitizeEmail, sanitizePhone } from '../utils/sanitize';

interface ReceiptModalProps {
  payment: PaymentRecord;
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

export function ReceiptModal({ payment, order, orderPayments, onClose }: ReceiptModalProps) {
  const { logoUrl, storeSettings } = useStore();
  const effectiveLogo = sanitizeAssetImageUrl(logoUrl, DEFAULT_LOGO_URL);
  const supportPhone = sanitizePhone(storeSettings.supportPhone || '07047053453') || '07047053453';
  const supportEmail = sanitizeEmail(storeSettings.supportEmail || 'offnotenergy@gmail.com') || 'offnotenergy@gmail.com';
  const branchSummary =
    storeSettings.branches && storeSettings.branches.length > 0
      ? storeSettings.branches.map((b) => b.name).join(' & ') + ', Ibadan, Oyo State, Nigeria'
      : 'Dugbe & Dalute Branches, Ibadan, Oyo State, Nigeria';

  const chronologicalLedger = (orderPayments && orderPayments.length > 0 ? orderPayments : [payment])
    .slice()
    .sort((a, b) => toEpochMs(a.createdAt) - toEpochMs(b.createdAt));

  const isVerified = payment.status === 'VERIFIED';

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-2xl w-full max-h-[90dvh] flex flex-col shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between no-print shrink-0">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Official Verified Payment Receipt
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save PDF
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

        <div className="p-6 sm:p-8 space-y-6 overflow-y-auto">
          {/* Official Brand Header + Verified Company Seal */}
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
            <div>
              <img
                src={effectiveLogo}
                alt="OFFNOT ENERGY"
                decoding="async"
                className="h-14 w-auto object-contain mb-2 rounded-lg bg-white p-1"
              />
              <p className="text-xs font-bold text-slate-900 dark:text-white">OFFNOT ENERGY NIGERIA</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">{branchSummary}</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-num">
                Tel: {supportPhone} · {supportEmail}
              </p>
            </div>

            <div className="flex sm:flex-col items-center sm:items-end justify-between gap-3">
              {/* Official Company Verification Seal SVG */}
              <div className="flex items-center gap-3">
                <svg
                  width="64"
                  height="64"
                  viewBox="0 0 100 100"
                  aria-label={isVerified ? 'OFFNOT Official Verified Seal' : 'OFFNOT Pending Seal'}
                  className="shrink-0"
                >
                  <circle
                    cx="50"
                    cy="50"
                    r="44"
                    fill="none"
                    stroke={isVerified ? '#047857' : '#d97706'}
                    strokeWidth="3"
                    strokeDasharray="4 2"
                  />
                  <circle
                    cx="50"
                    cy="50"
                    r="36"
                    fill="none"
                    stroke={isVerified ? '#047857' : '#d97706'}
                    strokeWidth="1.5"
                  />
                  <text
                    x="50"
                    y="30"
                    textAnchor="middle"
                    fontSize="8.5"
                    fontWeight="800"
                    fill={isVerified ? '#047857' : '#b45309'}
                    letterSpacing="0.8"
                  >
                    OFFNOT ENERGY
                  </text>
                  <path
                    d="M36 51 L46 61 L65 40"
                    fill="none"
                    stroke={isVerified ? '#047857' : '#d97706'}
                    strokeWidth="5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <text
                    x="50"
                    y="77"
                    textAnchor="middle"
                    fontSize="8"
                    fontWeight="800"
                    fill={isVerified ? '#047857' : '#b45309'}
                    letterSpacing="0.7"
                  >
                    {isVerified ? 'VERIFIED SEAL' : 'PENDING CHECK'}
                  </text>
                </svg>

                <div className="sm:text-right">
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    RECEIPT NO.
                  </p>
                  <p className="text-sm font-extrabold text-slate-900 dark:text-slate-100 font-mono-num">
                    {payment.receiptNumber}
                  </p>
                  <div
                    className={`inline-flex items-center gap-1 mt-1.5 text-xs font-bold ${
                      isVerified
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {payment.status}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Transaction Breakdown */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Customer Name</p>
              <p className="font-semibold text-slate-900 dark:text-slate-100">{payment.customerName}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Customer Email</p>
              <p className="font-medium text-slate-800 dark:text-slate-200 break-all">
                {payment.customerEmail}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Order Number</p>
              <p className="font-semibold font-mono-num text-slate-900 dark:text-slate-100">
                {payment.orderNumber}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Gateway / Bank Reference</p>
              <p className="font-semibold font-mono-num text-slate-800 dark:text-slate-200 break-all">
                {payment.reference}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Payment Method</p>
              <p className="font-medium text-slate-800 dark:text-slate-200 uppercase">
                {payment.method.replace('_', ' ')} {payment.channel ? `(${payment.channel})` : ''}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Instalment Milestone</p>
              <p className="font-medium text-slate-800 dark:text-slate-200">
                {payment.instalmentNumber ? `Instalment #${payment.instalmentNumber}` : 'Full / Standard'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Payment Date</p>
              <p className="font-medium font-mono-num text-slate-800 dark:text-slate-200">
                {formatReceiptDate(payment.createdAt)}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Verification Authority</p>
              <p className="font-medium text-slate-800 dark:text-slate-200">
                {payment.verifiedBy || (isVerified ? 'OFFNOT Verified Gateway / Accounts' : 'Awaiting Accounts Check')}
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-4 space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="text-slate-600 dark:text-slate-300">Amount Paid (This Receipt)</span>
              <span className="text-lg font-extrabold text-emerald-800 dark:text-emerald-400 font-mono-num">
                {formatNgn(payment.amountNgn)}
              </span>
            </div>
            {order && (
              <>
                <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 pt-2 border-t border-slate-200 dark:border-slate-700">
                  <span>Total Order Value</span>
                  <span className="font-mono-num font-semibold">{formatNgn(order.totalAmountNgn)}</span>
                </div>
                <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                  <span>Cumulative Verified Paid</span>
                  <span className="font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">
                    {formatNgn(order.amountPaidNgn)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-slate-100">
                  <span>Outstanding Balance</span>
                  <span className="font-mono-num text-orange-700 dark:text-orange-400">
                    {formatNgn(order.outstandingBalanceNgn)}
                  </span>
                </div>
              </>
            )}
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
                      const isCurrent = entry.id === payment.id;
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
            Verified Authenticity &amp; Policy Notice: Every OFFNOT ENERGY transaction is permanently
            logged with a verifiable receipt number and gateway/bank reference on your customer
            account. Delivery and installation occur strictly after 100% full payment verification.
            For branch verification, call {supportPhone}.
          </p>
        </div>
      </div>
    </div>
  );
}

