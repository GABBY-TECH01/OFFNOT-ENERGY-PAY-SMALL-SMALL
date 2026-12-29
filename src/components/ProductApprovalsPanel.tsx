import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { formatNgn } from '../utils/instalments';
import {
  STAFF_ROLE_LABELS,
  type ProductChangeRequest,
  type StaffRole,
} from '../types';

interface ProductApprovalsPanelProps {
  onPendingCountChange?: (count: number) => void;
  onApprovedProductChange?: () => void;
}

function formatDiffValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (field === 'priceNgn' || field === 'installerPriceNgn') {
    const num = Number(value);
    return Number.isFinite(num) ? formatNgn(num) : String(value);
  }
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) {
    return value.length === 0 ? 'None' : `${value.length} item(s)`;
  }
  return String(value);
}

export function ProductApprovalsPanel({
  onPendingCountChange,
  onApprovedProductChange,
}: ProductApprovalsPanelProps) {
  const { user, isManagementStaff, supabaseSchemaReady } = useAuth();
  const [requests, setRequests] = useState<ProductChangeRequest[]>([]);
  const [loading, setLoading] = useState(false);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');
  const [statusFilter, setStatusFilter] = useState<'PENDING' | 'APPROVED' | 'REJECTED' | 'ALL'>('PENDING');
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<ProductChangeRequest | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [impactConfirm, setImpactConfirm] = useState<{
    reqItem: ProductChangeRequest;
    actionSummary: string;
    activeOrders: number;
    activeInstalmentOrders: number;
    totalOrders: number;
    sampleOrderNumbers: string[];
  } | null>(null);

  const loadRequests = useCallback(async () => {
    if (!user || !isManagementStaff) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const token = await user.getAccessToken();
      if (!token) throw new Error('Session expired.');
      const res = await fetch('/api/staff/product-change-requests', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = (await res.json().catch(() => ({}))) as {
        requests?: ProductChangeRequest[];
        pendingCount?: number;
        migrationRequired?: boolean;
        message?: string;
      };
      if (!res.ok) {
        throw new Error(json.message || 'Unable to load product change requests.');
      }
      const list = Array.isArray(json.requests) ? json.requests : [];
      setRequests(list);
      setMigrationRequired(Boolean(json.migrationRequired));
      onPendingCountChange?.(Number(json.pendingCount) || 0);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load approvals.');
    } finally {
      setLoading(false);
    }
  }, [user, isManagementStaff, onPendingCountChange]);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  useEffect(() => {
    if (!isManagementStaff || !supabase || !supabaseSchemaReady) return;
    const channel = supabase
      .channel('offnot_product_approvals_panel')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'product_change_requests' },
        () => void loadRequests()
      )
      .subscribe();
    return () => {
      void supabase?.removeChannel(channel);
    };
  }, [isManagementStaff, supabaseSchemaReady, loadRequests]);

  const counts = useMemo(
    () => ({
      PENDING: requests.filter((r) => r.status === 'PENDING').length,
      APPROVED: requests.filter((r) => r.status === 'APPROVED').length,
      REJECTED: requests.filter((r) => r.status === 'REJECTED').length,
      ALL: requests.length,
    }),
    [requests]
  );

  const visibleRequests = useMemo(
    () =>
      statusFilter === 'ALL'
        ? requests
        : requests.filter((r) => r.status === statusFilter),
    [requests, statusFilter]
  );

  const handleDecision = async (
    reqItem: ProductChangeRequest,
    decision: 'APPROVED' | 'REJECTED',
    reasonText?: string,
    confirmActiveOrderImpact = false
  ) => {
    if (!user || decidingId) return;
    setDecidingId(reqItem.id);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const token = await user.getAccessToken();
      if (!token) throw new Error('Session expired.');
      const res = await fetch(
        `/api/admin/product-change-requests/${encodeURIComponent(reqItem.id)}/decision`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            decision,
            ...(decision === 'REJECTED' ? { rejectionReason: reasonText } : {}),
            ...(confirmActiveOrderImpact ? { confirmActiveOrderImpact: true } : {}),
          }),
        }
      );
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
        requiresConfirmation?: boolean;
        actionSummary?: string;
        activeOrders?: number;
        activeInstalmentOrders?: number;
        totalOrders?: number;
        sampleOrderNumbers?: string[];
      };
      if (
        res.status === 409 &&
        json.error === 'ACTIVE_ORDERS_CONFIRMATION_REQUIRED' &&
        json.requiresConfirmation
      ) {
        setImpactConfirm({
          reqItem,
          actionSummary: json.actionSummary || 'apply this update',
          activeOrders: Number(json.activeOrders) || 0,
          activeInstalmentOrders: Number(json.activeInstalmentOrders) || 0,
          totalOrders: Number(json.totalOrders) || 0,
          sampleOrderNumbers: Array.isArray(json.sampleOrderNumbers) ? json.sampleOrderNumbers : [],
        });
        return;
      }
      if (!res.ok || !json.ok) {
        throw new Error(json.message || 'Unable to process product change decision.');
      }
      setNoticeMsg(
        decision === 'APPROVED'
          ? `Approved update for ${reqItem.productName}. Live catalog & store updated immediately.`
          : `Declined proposal for ${reqItem.productName}.`
      );
      setRejectTarget(null);
      setRejectReason('');
      setImpactConfirm(null);
      await loadRequests();
      if (decision === 'APPROVED') {
        onApprovedProductChange?.();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to review request.');
    } finally {
      setDecidingId(null);
    }
  };

  if (!isManagementStaff) return null;

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
            Product &amp; Price Change Approvals
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Review Sales Representative update proposals with full field diffs before any live catalog changes apply. Existing product photos are automatically preserved unless explicitly altered.
          </p>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => void loadRequests()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Queue
        </button>
      </div>

      {migrationRequired && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-4 text-xs text-amber-900 dark:text-amber-200">
          The <code className="font-mono-num font-bold">product_change_requests</code> table is waiting for the additive Phase 4 SQL migration in Supabase.
        </div>
      )}

      {noticeMsg && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-xs font-semibold text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{noticeMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3 text-xs font-semibold text-red-800 dark:text-red-200 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {(['PENDING', 'APPROVED', 'REJECTED', 'ALL'] as const).map((tabKey) => (
          <button
            key={tabKey}
            type="button"
            onClick={() => setStatusFilter(tabKey)}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
              statusFilter === tabKey
                ? 'bg-emerald-700 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {tabKey === 'ALL' ? 'All Requests' : tabKey.charAt(0) + tabKey.slice(1).toLowerCase()} (
            {counts[tabKey]})
          </button>
        ))}
      </div>

      {visibleRequests.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
          No {statusFilter === 'ALL' ? '' : statusFilter.toLowerCase()} product change requests found.
        </div>
      ) : (
        <div className="space-y-4">
          {visibleRequests.map((reqItem) => {
            const roleLabel =
              STAFF_ROLE_LABELS[reqItem.requestedByRole as StaffRole] ||
              reqItem.requestedByRole ||
              'Sales Rep';
            return (
              <div
                key={reqItem.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 shadow-xs"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-bold uppercase ${
                          reqItem.status === 'APPROVED'
                            ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300'
                            : reqItem.status === 'REJECTED'
                              ? 'bg-red-100 dark:bg-red-950/70 text-red-700 dark:text-red-300'
                              : 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {reqItem.status === 'APPROVED' ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : reqItem.status === 'REJECTED' ? (
                          <XCircle className="w-3 h-3" />
                        ) : (
                          <Clock className="w-3 h-3" />
                        )}
                        {reqItem.status}
                      </span>
                      <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        Submitted by <strong className="text-slate-800 dark:text-slate-200">{reqItem.requestedByName}</strong> ({roleLabel})
                      </span>
                      {reqItem.createdAt && (
                        <span className="text-[11px] text-slate-400 font-mono-num">
                          {new Date(reqItem.createdAt).toLocaleString('en-NG', {
                            timeZone: 'Africa/Lagos',
                          })}{' '}
                          WAT
                        </span>
                      )}
                    </div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      {reqItem.productName}{' '}
                      {reqItem.productModel && (
                        <span className="text-xs font-mono-num text-slate-500 dark:text-slate-400 font-normal">
                          ({reqItem.productModel})
                        </span>
                      )}
                    </h3>
                  </div>

                  {reqItem.status === 'PENDING' && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {!reqItem.productId && (
                        <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 rounded-lg px-2.5 py-1">
                          Product removed from catalog — reject to close
                        </span>
                      )}
                      <button
                        type="button"
                        disabled={decidingId === reqItem.id || !reqItem.productId}
                        title={!reqItem.productId ? 'Original product was removed from catalog' : undefined}
                        onClick={() => void handleDecision(reqItem, 'APPROVED')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                      >
                        {decidingId === reqItem.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        Approve Changes
                      </button>
                      <button
                        type="button"
                        disabled={decidingId === reqItem.id}
                        onClick={() => {
                          setRejectTarget(reqItem);
                          setRejectReason('');
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 text-xs font-bold disabled:opacity-60 cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Reject
                      </button>
                    </div>
                  )}
                </div>

                <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 p-3 text-xs">
                  <span className="font-bold text-slate-700 dark:text-slate-300">
                    Reason for Change:{' '}
                  </span>
                  <span className="text-slate-700 dark:text-slate-200">{reqItem.reason}</span>
                </div>

                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                      <tr>
                        <th className="px-4 py-2.5">Field</th>
                        <th className="px-4 py-2.5">Current Live Value</th>
                        <th className="px-4 py-2.5">Proposed New Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {(reqItem.diffs || []).map((d) => (
                        <tr key={`${reqItem.id}-${d.field}`}>
                          <td className="px-4 py-2.5 font-bold text-slate-800 dark:text-slate-200">
                            {d.label}
                          </td>
                          <td className="px-4 py-2.5 text-slate-600 dark:text-slate-400 break-words max-w-xs">
                            {formatDiffValue(d.field, d.before)}
                          </td>
                          <td className="px-4 py-2.5 font-bold text-emerald-700 dark:text-emerald-400 break-words max-w-xs">
                            {formatDiffValue(d.field, d.after)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {reqItem.status !== 'PENDING' && (
                  <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span>
                      Reviewed by:{' '}
                      <strong className="text-slate-700 dark:text-slate-200">
                        {reqItem.reviewedByName || 'Management'}
                      </strong>
                    </span>
                    {reqItem.reviewedAt && (
                      <span className="font-mono-num">
                        {new Date(reqItem.reviewedAt).toLocaleString('en-NG', {
                          timeZone: 'Africa/Lagos',
                        })}{' '}
                        WAT
                      </span>
                    )}
                    {reqItem.status === 'REJECTED' && reqItem.rejectionReason && (
                      <span className="text-red-700 dark:text-red-300 font-semibold">
                        Rejection Reason: {reqItem.rejectionReason}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {rejectTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (rejectReason.trim().length < 3) {
                setErrorMsg('Please enter a rejection reason (at least 3 characters).');
                return;
              }
              void handleDecision(rejectTarget, 'REJECTED', rejectReason.trim());
            }}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-md w-full p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Decline Product Update Proposal
              </h3>
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Declining changes to <strong>{rejectTarget.productName}</strong> requested by{' '}
              <strong>{rejectTarget.requestedByName}</strong>.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Rejection Reason (Required) *
              </label>
              <textarea
                required
                minLength={3}
                maxLength={1000}
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Explain why this change cannot be approved..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
              />
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={Boolean(decidingId)}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
              >
                {decidingId ? 'Declining...' : 'Confirm Rejection'}
              </button>
            </div>
          </form>
        </div>
      )}

      {impactConfirm && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-amber-300 dark:border-amber-800 max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="text-base font-bold text-amber-800 dark:text-amber-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                Active Orders Affected
              </h3>
              <button
                type="button"
                onClick={() => setImpactConfirm(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              Approving this proposal will <strong>{impactConfirm.actionSummary}</strong> for{' '}
              <strong>{impactConfirm.reqItem.productName}</strong>. Existing locked order prices will
              remain unchanged, but this product is referenced by active orders:
            </p>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-2.5">
                <div className="text-lg font-extrabold font-mono-num text-amber-800 dark:text-amber-200">
                  {impactConfirm.activeOrders}
                </div>
                <div className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                  Active Orders
                </div>
              </div>
              <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-2.5">
                <div className="text-lg font-extrabold font-mono-num text-red-700 dark:text-red-300">
                  {impactConfirm.activeInstalmentOrders}
                </div>
                <div className="text-[10px] font-semibold text-red-700 dark:text-red-300">
                  Instalment / Unpaid
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-2.5">
                <div className="text-lg font-extrabold font-mono-num text-slate-800 dark:text-slate-200">
                  {impactConfirm.totalOrders}
                </div>
                <div className="text-[10px] font-semibold text-slate-600 dark:text-slate-400">
                  Total Orders
                </div>
              </div>
            </div>
            {impactConfirm.sampleOrderNumbers.length > 0 && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num">
                Examples: {impactConfirm.sampleOrderNumbers.join(', ')}
              </p>
            )}
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setImpactConfirm(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(decidingId)}
                onClick={() => void handleDecision(impactConfirm.reqItem, 'APPROVED', undefined, true)}
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
              >
                {decidingId ? 'Applying...' : 'Confirm & Apply Update'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
