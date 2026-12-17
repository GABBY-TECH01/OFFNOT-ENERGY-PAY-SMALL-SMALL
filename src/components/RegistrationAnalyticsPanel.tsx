import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  Download,
  Loader2,
  RefreshCw,
  Search,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useStore } from '../context/StoreContext';
import { OFFICIAL_BRANCHES } from '../utils/branches';
import { downloadCsv } from '../utils/instalments';
import {
  STAFF_ROLE_LABELS,
  type CustomerRegistrationAttribution,
  type StaffRegistrationSummary,
  type StaffRole,
} from '../types';

interface RegistrationAnalyticsPanelProps {
  isManagement: boolean;
  refreshSignal?: number;
}

interface SummaryTotals {
  total: number;
  daily: number;
  weekly: number;
  monthly: number;
  activated: number;
  pending: number;
  duplicateAttempts: number;
}

function escapeCsvCell(value: unknown): string {
  const s = String(value ?? '');
  return /^[=+\-@]/.test(s) ? `'${s}` : s;
}

export function RegistrationAnalyticsPanel({
  isManagement,
  refreshSignal = 0,
}: RegistrationAnalyticsPanelProps) {
  const { user } = useAuth();
  const { storeSettings } = useStore();

  const [range, setRange] = useState<'all' | 'daily' | 'weekly' | 'monthly'>('all');
  const [branchFilter, setBranchFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [staffFilter, setStaffFilter] = useState('');
  const [search, setSearch] = useState('');

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [records, setRecords] = useState<CustomerRegistrationAttribution[]>([]);
  const [staffBreakdown, setStaffBreakdown] = useState<StaffRegistrationSummary[]>([]);
  const [summary, setSummary] = useState<SummaryTotals>({
    total: 0,
    daily: 0,
    weekly: 0,
    monthly: 0,
    activated: 0,
    pending: 0,
    duplicateAttempts: 0,
  });

  const branchNames = useMemo(() => {
    const base =
      storeSettings.branches && storeSettings.branches.length > 0
        ? storeSettings.branches.map((b) => b.name)
        : OFFICIAL_BRANCHES.map((b) => b.name);
    return Array.from(new Set([...base, 'Head Office']));
  }, [storeSettings.branches]);

  const loadAnalytics = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const token = await user.getAccessToken();
      if (!token) throw new Error('Session token unavailable.');
      const qs = new URLSearchParams();
      qs.set('range', range);
      if (isManagement && branchFilter) qs.set('branch', branchFilter);
      if (isManagement && roleFilter) qs.set('role', roleFilter);
      if (isManagement && staffFilter) qs.set('staffId', staffFilter);
      if (search.trim()) qs.set('search', search.trim());

      const res = await fetch(`/api/staff/registrations?${qs.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        message?: string;
        migrationRequired?: boolean;
        records?: CustomerRegistrationAttribution[];
        summary?: SummaryTotals;
        staffBreakdown?: StaffRegistrationSummary[];
      };

      if (!res.ok) {
        throw new Error(json.message || json.error || 'Unable to load registration analytics.');
      }

      setMigrationRequired(Boolean(json.migrationRequired));
      setRecords(Array.isArray(json.records) ? json.records : []);
      setStaffBreakdown(Array.isArray(json.staffBreakdown) ? json.staffBreakdown : []);
      if (json.summary) {
        setSummary(json.summary);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load registration analytics.');
    } finally {
      setLoading(false);
    }
  }, [user, range, isManagement, branchFilter, roleFilter, staffFilter, search]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics, refreshSignal]);

  const adHocSummary = useMemo(
    () => staffBreakdown.filter((s) => s.staffRole === 'ad_hoc_staff'),
    [staffBreakdown]
  );

  const handleExportCsv = () => {
    const csvRows = records.map((r) => ({
      Date: escapeCsvCell(r.createdAt ? new Date(r.createdAt).toLocaleString() : ''),
      CustomerName: escapeCsvCell(r.customerName),
      CustomerPhone: escapeCsvCell(r.customerPhone),
      CustomerEmail: escapeCsvCell(r.customerEmail || 'Phone-only'),
      CustomerType: escapeCsvCell(r.customerType === 'installer' ? 'Installer/Dealer' : 'End User'),
      RegisteredByStaff: escapeCsvCell(r.staffName),
      StaffRole: escapeCsvCell(STAFF_ROLE_LABELS[r.staffRole as StaffRole] || r.staffRole),
      Branch: escapeCsvCell(r.branch),
      Source: escapeCsvCell(r.registrationSource),
      ActivationStatus: escapeCsvCell(r.activationStatus),
    }));
    downloadCsv(`offnot-staff-registrations-${new Date().toISOString().split('T')[0]}.csv`, csvRows);
  };

  return (
    <div className="space-y-6">
      {migrationRequired && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-4 text-xs text-amber-950 dark:text-amber-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-400" />
          <span>
            Attribution ledger table <code>customer_registration_attributions</code> is awaiting the latest Supabase SQL migration. Run the Phase 6 SQL script in Supabase SQL Editor to begin recording live attribution reports.
          </span>
        </div>
      )}

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">
            Total Registered
          </p>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1 font-mono-num">
            {summary.total}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-[11px] font-bold uppercase text-emerald-700 dark:text-emerald-400">
            Today
          </p>
          <p className="text-2xl font-extrabold text-emerald-700 dark:text-emerald-400 mt-1 font-mono-num">
            {summary.daily}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">
            Last 7 Days
          </p>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1 font-mono-num">
            {summary.weekly}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">
            Last 30 Days
          </p>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1 font-mono-num">
            {summary.monthly}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-[11px] font-bold uppercase text-emerald-700 dark:text-emerald-400">
            Activated
          </p>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1 font-mono-num">
            {summary.activated}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-[11px] font-bold uppercase text-orange-600 dark:text-orange-400">
            Pending / Dupes
          </p>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1 font-mono-num">
            {summary.pending} <span className="text-xs font-semibold text-slate-400">/ {summary.duplicateAttempts}</span>
          </p>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', 'daily', 'weekly', 'monthly'] as const).map((period) => (
              <button
                key={period}
                type="button"
                onClick={() => setRange(period)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold capitalize cursor-pointer transition-colors ${
                  range === period
                    ? 'bg-emerald-700 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {period === 'all' ? 'All Time' : period}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadAnalytics()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              disabled={records.length === 0}
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-700 text-white text-xs font-bold hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search customer, phone, staff..."
              className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            />
          </div>

          {isManagement && (
            <>
              <select
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              >
                <option value="">All Branches</option>
                {branchNames.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>

              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              >
                <option value="">All Staff Roles</option>
                <option value="ad_hoc_staff">Ad-hoc Staff</option>
                <option value="sales_rep">Sales Rep</option>
                <option value="sales_staff">Sales Staff</option>
                <option value="technician">Technician</option>
                <option value="manager">Manager</option>
                <option value="managing_director">Managing Director</option>
                <option value="ceo">CEO</option>
                <option value="super_admin">Super Admin</option>
              </select>

              <select
                value={staffFilter}
                onChange={(e) => setStaffFilter(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              >
                <option value="">All Registered By Staff</option>
                {staffBreakdown.map((s) => (
                  <option key={s.staffProfileId} value={s.staffProfileId}>
                    {s.staffName} ({s.totalCount})
                  </option>
                ))}
              </select>
            </>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-800 dark:text-red-300">
          {errorMsg}
        </div>
      )}

      {/* Ad-hoc Staff Daily Activity Summary (Management View) */}
      {isManagement && adHocSummary.length > 0 && (
        <div className="rounded-2xl border border-orange-200 dark:border-orange-900 bg-white dark:bg-slate-900 p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Users className="w-4 h-4 text-orange-600 dark:text-orange-400" />
              Ad-hoc Field Staff Daily Activity Summary
            </h3>
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-orange-50 dark:bg-orange-950/50 text-orange-700 dark:text-orange-300">
              {adHocSummary.length} Active Field Staff
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {adHocSummary.map((item) => (
              <div
                key={item.staffProfileId}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 text-xs space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="font-bold text-slate-900 dark:text-white truncate">{item.staffName}</p>
                  <span className="px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 font-bold">
                    {item.dailyCount} today
                  </span>
                </div>
                <p className="text-slate-500 dark:text-slate-400">{item.branch || 'Field Team'}</p>
                <p className="text-slate-600 dark:text-slate-300 font-medium">
                  Week: <strong>{item.weeklyCount}</strong> · Month: <strong>{item.monthlyCount}</strong> · Activated:{' '}
                  <strong>{item.activatedCount}</strong>
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Staff Breakdown Table */}
      {isManagement && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Staff &amp; Branch Registration Performance ({staffBreakdown.length})
            </h3>
          </div>
          {staffBreakdown.length === 0 ? (
            <p className="p-5 text-xs text-slate-500 dark:text-slate-400">
              No staff-attributed registrations match the current filters yet.
            </p>
          ) : (
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                <tr>
                  <th className="px-4 py-3">Staff Member</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Branch</th>
                  <th className="px-4 py-3 text-right">Today</th>
                  <th className="px-4 py-3 text-right">Weekly</th>
                  <th className="px-4 py-3 text-right">Monthly</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3 text-right">Activated</th>
                  <th className="px-4 py-3 text-right">Dupes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {staffBreakdown.map((s) => (
                  <tr key={s.staffProfileId}>
                    <td className="px-4 py-3 font-bold text-slate-900 dark:text-white">
                      {s.staffName}
                      <div className="font-normal text-[11px] text-slate-500 dark:text-slate-400">
                        {s.staffEmail}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-700 dark:text-slate-300">
                      {STAFF_ROLE_LABELS[s.staffRole as StaffRole] || s.staffRole}
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{s.branch}</td>
                    <td className="px-4 py-3 text-right font-mono-num font-bold text-emerald-700 dark:text-emerald-400">
                      {s.dailyCount}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num">{s.weeklyCount}</td>
                    <td className="px-4 py-3 text-right font-mono-num">{s.monthlyCount}</td>
                    <td className="px-4 py-3 text-right font-mono-num font-bold text-slate-900 dark:text-white">
                      {s.totalCount}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num text-emerald-700 dark:text-emerald-400">
                      {s.activatedCount}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num text-amber-700 dark:text-amber-400">
                      {s.duplicateAttemptCount}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Detailed Attributed Registrations Ledger */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Attributed Customer Registrations ({records.length})
          </h3>
          {loading && <Loader2 className="w-4 h-4 animate-spin text-emerald-700" />}
        </div>
        {records.length === 0 ? (
          <p className="p-5 text-xs text-slate-500 dark:text-slate-400">
            No customer registration records found for the selected filter.
          </p>
        ) : (
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
              <tr>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Phone &amp; Email</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Registered By</th>
                <th className="px-4 py-3">Branch</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {records.map((rec) => (
                <tr key={rec.id}>
                  <td className="px-4 py-3 font-bold text-slate-900 dark:text-white">
                    {rec.customerName}
                  </td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                    <div>{rec.customerPhone}</div>
                    <div className="text-[11px] text-slate-400">
                      {rec.customerEmail || 'Phone-only'}
                    </div>
                  </td>
                  <td className="px-4 py-3 font-semibold">
                    {rec.customerType === 'installer' ? 'Installer' : 'End User'}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-800 dark:text-slate-200">
                      {rec.staffName}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {STAFF_ROLE_LABELS[rec.staffRole as StaffRole] || rec.staffRole}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{rec.branch}</td>
                  <td className="px-4 py-3">
                    {rec.activationStatus === 'ACTIVATED' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 font-bold">
                        <CheckCircle2 className="w-3 h-3" />
                        Activated
                      </span>
                    ) : rec.activationStatus === 'DUPLICATE_ATTEMPT' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 font-bold">
                        <AlertTriangle className="w-3 h-3" />
                        Duplicate Blocked
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold">
                        <Clock className="w-3 h-3" />
                        Pending Activation
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {rec.createdAt ? new Date(rec.createdAt).toLocaleDateString('en-GB') : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
