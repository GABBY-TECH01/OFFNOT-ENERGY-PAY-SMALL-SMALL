import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CalendarRange,
  Download,
  Eye,
  Info,
  Power,
  RefreshCw,
  Scissors,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { downloadCsv } from '../utils/instalments';
import {
  STAFF_ROLE_LABELS,
  type CustomerRegistrationAttribution,
  type StaffReferralPerformanceRow,
  type StaffRole,
} from '../types';

type DateRangePreset = 'today' | 'yesterday' | 'last7days' | 'thismonth' | 'custom' | 'all';

interface AdhocDailyRow {
  dateYmd: string;
  staffKey: string;
  staffName: string;
  referralCode: string;
  branch: string;
  count: number;
  waitlistCount: number;
  activeCount: number;
}

interface CustomerReferralPerfRow {
  referralCodeId: string;
  referralCode: string;
  customerProfileId: string | null;
  customerName: string;
  customerEmail: string | null;
  codeActive: boolean;
  totalReferrals: number;
  monthReferrals: number;
  rangeReferrals: number;
  lastReferralDate: string | null;
}

interface ReferralPerformancePayload {
  timezone: string;
  bounds?: {
    preset: DateRangePreset;
    lagosTodayYmd: string;
  };
  referralSchemaStatus?: {
    staffReferralCodesOk: boolean;
    customerReferralCodesOk: boolean;
    attributionsOk: boolean;
    missingTables: string[];
  };
  summary: {
    totalRegistrations: number;
    totalStaffReferrals: number;
    totalCustomerReferrals?: number;
    totalSelfRegistrations: number;
    rangeStaffReferrals: number;
    rangeCustomerReferrals?: number;
    rangeSelfRegistrations: number;
    adhocTodayCount: number;
    activeStaffCodesCount: number;
    totalStaffCodesCount?: number;
    totalCustomerCodesCount?: number;
    activeCustomerCodesCount?: number;
    topPerformer: {
      staffName: string;
      staffRole: string;
      referralCode: string;
      totalReferrals: number;
      rangeReferrals: number;
    } | null;
  };
  staffPerformance: StaffReferralPerformanceRow[];
  customerReferralPerformance?: CustomerReferralPerfRow[];
  adhocDailyComparison: AdhocDailyRow[];
  drilldownAttributions: CustomerRegistrationAttribution[];
}

export function StaffReferralPerformancePanel() {
  const { user, isManagementStaff, isSuperAdmin, supabaseSchemaReady } = useAuth();
  const [range, setRange] = useState<DateRangePreset>('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [data, setData] = useState<ReferralPerformancePayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');
  const [togglingCodeId, setTogglingCodeId] = useState<string | null>(null);
  const [shorteningCodeId, setShorteningCodeId] = useState<string | null>(null);
  const [selectedStaff, setSelectedStaff] = useState<StaffReferralPerformanceRow | null>(null);

  const loadPerformance = useCallback(async () => {
    if (!user || !isManagementStaff) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const token = await user.getAccessToken();
      if (!token) throw new Error('Session expired.');
      const qs = new URLSearchParams();
      qs.set('range', range);
      if (range === 'custom') {
        if (startDate) qs.set('startDate', startDate);
        if (endDate) qs.set('endDate', endDate);
      }
      if (roleFilter) qs.set('role', roleFilter);

      const res = await fetch(`/api/admin/referral-performance?${qs.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = (await res.json().catch(() => ({}))) as Partial<ReferralPerformancePayload> & {
        message?: string;
      };
      if (!res.ok || !json.summary) {
        throw new Error(json.message || 'Unable to load staff referral performance.');
      }
      setData({
        timezone: json.timezone || 'Africa/Lagos',
        bounds: json.bounds,
        referralSchemaStatus: json.referralSchemaStatus,
        summary: json.summary,
        staffPerformance: Array.isArray(json.staffPerformance) ? json.staffPerformance : [],
        customerReferralPerformance: Array.isArray(json.customerReferralPerformance)
          ? json.customerReferralPerformance
          : [],
        adhocDailyComparison: Array.isArray(json.adhocDailyComparison)
          ? json.adhocDailyComparison
          : [],
        drilldownAttributions: Array.isArray(json.drilldownAttributions)
          ? json.drilldownAttributions
          : [],
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to load staff referral performance.'
      );
    } finally {
      setLoading(false);
    }
  }, [user, isManagementStaff, range, startDate, endDate, roleFilter]);

  useEffect(() => {
    void loadPerformance();
  }, [loadPerformance]);

  useEffect(() => {
    if (!isManagementStaff || !supabase || !supabaseSchemaReady) return;
    const channel = supabase
      .channel('offnot_referral_performance')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'staff_referral_codes' }, () =>
        void loadPerformance()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'customer_registration_attributions' },
        () => void loadPerformance()
      )
      .subscribe();
    return () => {
      void supabase?.removeChannel(channel);
    };
  }, [isManagementStaff, supabaseSchemaReady, loadPerformance]);

  if (!isManagementStaff) return null;

  const handleToggleCode = async (row: StaffReferralPerformanceRow) => {
    if (!user || !row.referralCodeId || togglingCodeId) return;
    setTogglingCodeId(row.referralCodeId);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const token = await user.getAccessToken();
      if (!token) throw new Error('Session expired.');
      const nextActive = !row.codeActive;
      const res = await fetch('/api/admin/referral-codes/toggle', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          referralCodeId: row.referralCodeId,
          staffEmail: row.staffEmail,
          isActive: nextActive,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };
      if (!res.ok || !json.ok) {
        throw new Error(json.message || 'Unable to update referral code status.');
      }
      setNoticeMsg(
        `${nextActive ? 'Activated' : 'Deactivated'} referral code ${row.referralCode} for ${row.staffName}. Existing attribution history was preserved.`
      );
      await loadPerformance();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to toggle referral code.');
    } finally {
      setTogglingCodeId(null);
    }
  };

  const isLegacyReferralCode = (code: string) =>
    Boolean(code && code !== 'PENDING_SCHEMA' && !/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}$/.test(code));

  const handleShortenCode = async (params: {
    ownerType: 'staff' | 'customer';
    referralCodeId: string;
    label: string;
    staffEmail?: string;
  }) => {
    if (!user || !isSuperAdmin || !params.referralCodeId || shorteningCodeId) return;
    setShorteningCodeId(params.referralCodeId);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const token = await user.getAccessToken();
      if (!token) throw new Error('Session expired.');
      const res = await fetch('/api/admin/referral-codes/shorten', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ownerType: params.ownerType,
          referralCodeId: params.referralCodeId,
          ...(params.staffEmail ? { staffEmail: params.staffEmail } : {}),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        alreadyShort?: boolean;
        previousCode?: string;
        referralCode?: string;
        message?: string;
      };
      if (!res.ok || !json.ok || !json.referralCode) {
        throw new Error(json.message || 'Unable to shorten referral code.');
      }
      setNoticeMsg(
        json.alreadyShort
          ? `${params.label}'s referral code (${json.referralCode}) is already 5 characters.`
          : `Shortened ${params.label}'s referral code from ${json.previousCode} to ${json.referralCode}. Existing attribution history and old invite links remain valid.`
      );
      await loadPerformance();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to shorten referral code.');
    } finally {
      setShorteningCodeId(null);
    }
  };

  const handleExportReferralCsv = () => {
    const rows = (data?.staffPerformance || []).map((row) => ({
      StaffName: row.staffName,
      StaffID: row.staffIdentifier,
      Role: STAFF_ROLE_LABELS[row.staffRole as StaffRole] || row.staffRole,
      Branch: row.branch,
      ReferralCode: row.referralCode,
      TotalReferrals: row.totalReferrals,
      TodayWAT: row.todayReferrals,
      ThisWeekWAT: row.weekReferrals,
      ThisMonthWAT: row.monthReferrals,
      LastReferralDateWAT: row.lastReferralDate
        ? new Date(row.lastReferralDate).toLocaleString('en-NG', { timeZone: 'Africa/Lagos' })
        : '—',
      CodeStatus: row.codeActive ? 'Active' : 'Inactive',
    }));
    downloadCsv(
      `offnot-staff-referral-performance-${range}-${data?.bounds?.lagosTodayYmd || 'report'}.csv`,
      rows
    );
  };

  const handleExportAdhocDailyCsv = () => {
    const rows = (data?.adhocDailyComparison || []).map((row) => ({
      DateWAT: row.dateYmd,
      AdHocStaffName: row.staffName,
      Branch: row.branch,
      ReferralCode: row.referralCode,
      TotalReferrals: row.count,
      WaitlistCustomers: row.waitlistCount,
      ActiveCustomers: row.activeCount,
    }));
    downloadCsv(
      `offnot-adhoc-daily-referrals-${range}-${data?.bounds?.lagosTodayYmd || 'report'}.csv`,
      rows
    );
  };

  const drilldownRows = selectedStaff
    ? (data?.drilldownAttributions || []).filter((a) => {
        const aEmail = (a.staffEmail || '').trim().toLowerCase();
        const aCode = (a.referralCodeUsed || '').trim().toUpperCase();
        return (
          (selectedStaff.staffEmail && aEmail === selectedStaff.staffEmail.toLowerCase()) ||
          (selectedStaff.staffProfileId && a.staffProfileId === selectedStaff.staffProfileId) ||
          (selectedStaff.referralCode && aCode === selectedStaff.referralCode.toUpperCase())
        );
      })
    : [];

  return (
    <section className="space-y-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xs">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
        <div>
          <p className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
            STAFF REFERRAL PERFORMANCE
          </p>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            Staff Referral Attribution, Ad-hoc Daily Report &amp; Code Controls
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            All Daily, Yesterday, Week, and Month reporting boundaries are calculated in Nigeria Standard Time (<strong>Africa/Lagos</strong>).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={!data || data.staffPerformance.length === 0}
            onClick={handleExportReferralCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Referral CSV
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadPerformance()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Explicit Policy Disclaimer */}
      <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-3.5 flex items-start gap-2.5 text-xs text-amber-950 dark:text-amber-200">
        <Info className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-400" />
        <span>
          <strong>Reporting Notice:</strong> Referral counts represent customer registration attribution performance metrics only — never attendance proof or automatic wage calculation or deduction.
        </span>
      </div>

      {data?.referralSchemaStatus && data.referralSchemaStatus.missingTables.length > 0 && (
        <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3.5 text-xs text-red-800 dark:text-red-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
          <span>
            <strong>Referral Database Setup Needed:</strong> Missing table(s) detected in live Supabase:{' '}
            <code className="font-mono">{data.referralSchemaStatus.missingTables.join(', ')}</code>.
            Run the additive repair migration <code className="font-mono">202612180001_complete_additive_schema_and_referral_repair.sql</code> from the Super Admin Database Migrations &amp; Backups centre.
          </span>
        </div>
      )}
      {noticeMsg && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
          {noticeMsg}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3 text-xs font-semibold text-red-700 dark:text-red-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5">
          <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase">
            Total Registrations
          </p>
          <p className="text-xl font-extrabold font-mono-num text-slate-900 dark:text-white mt-1">
            {data?.summary.totalRegistrations ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5">
          <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 uppercase">
            Staff Referrals
          </p>
          <p className="text-xl font-extrabold font-mono-num text-emerald-700 dark:text-emerald-400 mt-1">
            {data?.summary.totalStaffReferrals ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5">
          <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase">
            Self Registrations
          </p>
          <p className="text-xl font-extrabold font-mono-num text-slate-900 dark:text-white mt-1">
            {data?.summary.totalSelfRegistrations ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5">
          <p className="text-[11px] font-bold text-orange-600 dark:text-orange-400 uppercase">
            Ad-hoc Today
          </p>
          <p className="text-xl font-extrabold font-mono-num text-orange-600 dark:text-orange-400 mt-1">
            {data?.summary.adhocTodayCount ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5">
          <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase">
            Active Codes (Staff / Cust.)
          </p>
          <p className="text-xl font-extrabold font-mono-num text-slate-900 dark:text-white mt-1">
            {data?.summary.activeStaffCodesCount ?? 0}
            <span className="text-sm font-semibold text-slate-500 dark:text-slate-400">
              {' / '}
              {data?.summary.activeCustomerCodesCount ?? 0}
            </span>
          </p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
            {data?.summary.totalCustomerReferrals ?? 0} customer-referred regs
          </p>
        </div>
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-3.5">
          <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 uppercase flex items-center gap-1">
            <Award className="w-3 h-3" /> Top Performer
          </p>
          <p className="text-xs font-extrabold text-slate-900 dark:text-white truncate mt-1">
            {data?.summary.topPerformer?.staffName || '—'}
          </p>
          <p className="text-[11px] font-mono-num text-emerald-700 dark:text-emerald-400">
            {data?.summary.topPerformer
              ? `${data.summary.topPerformer.totalReferrals} total`
              : 'No referrals yet'}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'today', label: 'Today' },
              { id: 'yesterday', label: 'Yesterday' },
              { id: 'last7days', label: 'Last 7 days' },
              { id: 'thismonth', label: 'This month' },
              { id: 'custom', label: 'Custom date range' },
              { id: 'all', label: 'All' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setRange(item.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                range === item.id
                  ? 'bg-emerald-700 text-white'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {range === 'custom' && (
            <div className="flex items-center gap-1.5">
              <CalendarRange className="w-3.5 h-3.5 text-slate-400" />
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                aria-label="Start Date (WAT)"
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono-num"
              />
              <span className="text-slate-400">to</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                aria-label="End Date (WAT)"
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono-num"
              />
            </div>
          )}

          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            aria-label="Filter by Staff Role"
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-bold"
          >
            <option value="">All Staff Roles</option>
            <option value="ad_hoc_staff">Ad-hoc Staff</option>
            <option value="sales_rep">Sales Rep</option>
            <option value="sales_staff">Sales Staff</option>
            <option value="technician">Technician</option>
            <option value="accounts_staff">Accounts Staff</option>
            <option value="manager">Manager</option>
          </select>
        </div>
      </div>

      {/* 10-Column Staff Referral Performance Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
            <tr>
              <th className="px-4 py-3">Staff Name</th>
              <th className="px-4 py-3">Staff ID</th>
              <th className="px-4 py-3">Role</th>
              <th className="px-4 py-3">Referral Code</th>
              <th className="px-4 py-3 text-right">Total</th>
              <th className="px-4 py-3 text-right">Today</th>
              <th className="px-4 py-3 text-right">This Week</th>
              <th className="px-4 py-3 text-right">This Month</th>
              <th className="px-4 py-3">Last Referral Date</th>
              <th className="px-4 py-3 text-right">Code Status &amp; Controls</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {(data?.staffPerformance || []).length === 0 ? (
              <tr>
                <td colSpan={10} className="px-4 py-6 text-center text-slate-500 dark:text-slate-400">
                  No staff referral records match this filter.
                </td>
              </tr>
            ) : (
              (data?.staffPerformance || []).map((row) => (
                <tr key={row.staffKey} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-3">
                    <p className="font-bold text-slate-900 dark:text-white">{row.staffName}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{row.branch}</p>
                  </td>
                  <td className="px-4 py-3 font-mono-num text-slate-600 dark:text-slate-300">
                    {row.staffIdentifier}
                  </td>
                  <td className="px-4 py-3 font-semibold text-slate-700 dark:text-slate-200">
                    {STAFF_ROLE_LABELS[row.staffRole as StaffRole] || row.staffRole}
                  </td>
                  <td className="px-4 py-3 font-mono-num font-bold text-emerald-800 dark:text-emerald-400">
                    {row.referralCode}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num font-extrabold text-slate-900 dark:text-white">
                    {row.totalReferrals}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num font-bold text-emerald-700 dark:text-emerald-400">
                    {row.todayReferrals}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num text-slate-700 dark:text-slate-200">
                    {row.weekReferrals}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num text-slate-700 dark:text-slate-200">
                    {row.monthReferrals}
                  </td>
                  <td className="px-4 py-3 font-mono-num text-slate-600 dark:text-slate-300">
                    {row.lastReferralDate
                      ? new Date(row.lastReferralDate).toLocaleString('en-NG', {
                          timeZone: 'Africa/Lagos',
                        })
                      : '—'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center justify-end gap-1.5">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          row.codeActive
                            ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300'
                            : 'bg-red-100 dark:bg-red-950/70 text-red-700 dark:text-red-300'
                        }`}
                      >
                        {row.codeActive ? 'Active' : 'Inactive'}
                      </span>
                      {isSuperAdmin && row.referralCodeId && isLegacyReferralCode(row.referralCode) && (
                        <button
                          type="button"
                          disabled={shorteningCodeId === row.referralCodeId}
                          onClick={() =>
                            void handleShortenCode({
                              ownerType: 'staff',
                              referralCodeId: row.referralCodeId!,
                              label: row.staffName,
                              staffEmail: row.staffEmail,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-amber-500/60 bg-amber-50 dark:bg-amber-950/40 text-[11px] font-bold text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50 cursor-pointer disabled:opacity-60"
                          title="Shorten legacy referral code to a unique 5-character code"
                        >
                          <Scissors className="w-3 h-3" />
                          {shorteningCodeId === row.referralCodeId ? '...' : 'Shorten'}
                        </button>
                      )}
                      {row.referralCodeId && (
                        <button
                          type="button"
                          disabled={togglingCodeId === row.referralCodeId}
                          onClick={() => void handleToggleCode(row)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          title={
                            row.codeActive
                              ? 'Deactivate referral code (preserves historical attributions)'
                              : 'Re-activate referral code'
                          }
                        >
                          <Power className="w-3 h-3" />
                          {row.codeActive ? 'Deactivate' : 'Activate'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setSelectedStaff(row)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-[11px] font-bold hover:bg-emerald-100 cursor-pointer"
                      >
                        <Eye className="w-3 h-3" />
                        Drill-Down
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Dedicated Ad-hoc Staff Daily Referral Report */}
      <div className="space-y-3 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Users className="w-4 h-4 text-orange-600 dark:text-orange-400" />
              Ad-hoc Staff Daily Referral Report (Nigeria Time · WAT)
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Daily customer registration comparison across active Ad-hoc field officers for the selected date range.
            </p>
          </div>
          <button
            type="button"
            disabled={!data || data.adhocDailyComparison.length === 0}
            onClick={handleExportAdhocDailyCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Ad-hoc Daily CSV
          </button>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
              <tr>
                <th className="px-4 py-2.5">Date (WAT)</th>
                <th className="px-4 py-2.5">Ad-hoc Staff Name</th>
                <th className="px-4 py-2.5">Branch</th>
                <th className="px-4 py-2.5">Referral Code</th>
                <th className="px-4 py-2.5 text-right">Daily Referrals</th>
                <th className="px-4 py-2.5 text-right">Waitlist</th>
                <th className="px-4 py-2.5 text-right">Active</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {(data?.adhocDailyComparison || []).length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-5 text-center text-slate-500 dark:text-slate-400">
                    No Ad-hoc Staff customer referrals recorded in this date range.
                  </td>
                </tr>
              ) : (
                (data?.adhocDailyComparison || []).map((row) => (
                  <tr key={`${row.dateYmd}-${row.staffKey}`}>
                    <td className="px-4 py-2.5 font-mono-num font-bold text-slate-800 dark:text-slate-200">
                      {row.dateYmd}
                    </td>
                    <td className="px-4 py-2.5 font-semibold text-slate-900 dark:text-white">
                      {row.staffName}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">{row.branch}</td>
                    <td className="px-4 py-2.5 font-mono-num text-emerald-700 dark:text-emerald-400 font-bold">
                      {row.referralCode}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-extrabold text-slate-900 dark:text-white">
                      {row.count}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-amber-700 dark:text-amber-300">
                      {row.waitlistCount}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-emerald-700 dark:text-emerald-400">
                      {row.activeCount}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Customer Referral Code Performance */}
      <div className="space-y-3 pt-2">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <Users className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            Customer Referral Code Attribution ({data?.summary.totalCustomerCodesCount ?? 0} codes ·{' '}
            {data?.summary.totalCustomerReferrals ?? 0} attributed registrations)
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Live counts from <code className="font-mono">customer_referral_codes</code> and{' '}
            <code className="font-mono">customer_registration_attributions</code>. No estimated or fabricated statistics are shown.
          </p>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
              <tr>
                <th className="px-4 py-2.5">Customer</th>
                <th className="px-4 py-2.5">Referral Code</th>
                <th className="px-4 py-2.5 text-right">Total Referred</th>
                <th className="px-4 py-2.5 text-right">This Month (WAT)</th>
                <th className="px-4 py-2.5">Last Referral Date</th>
                <th className="px-4 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {(data?.customerReferralPerformance || []).length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-5 text-center text-slate-500 dark:text-slate-400">
                    No customer referral code records returned yet.
                  </td>
                </tr>
              ) : (
                (data?.customerReferralPerformance || []).slice(0, 50).map((row) => (
                  <tr key={row.referralCodeId}>
                    <td className="px-4 py-2.5">
                      <p className="font-semibold text-slate-900 dark:text-white">{row.customerName}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {row.customerEmail || 'Phone-registered'}
                      </p>
                    </td>
                    <td className="px-4 py-2.5 font-mono-num font-bold text-emerald-700 dark:text-emerald-400">
                      {row.referralCode}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-extrabold text-slate-900 dark:text-white">
                      {row.totalReferrals}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-slate-700 dark:text-slate-200">
                      {row.monthReferrals}
                    </td>
                    <td className="px-4 py-2.5 font-mono-num text-slate-600 dark:text-slate-300">
                      {row.lastReferralDate
                        ? new Date(row.lastReferralDate).toLocaleString('en-NG', {
                            timeZone: 'Africa/Lagos',
                          })
                        : '—'}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="inline-flex items-center gap-1.5">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            row.codeActive
                              ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300'
                              : 'bg-red-100 dark:bg-red-950/70 text-red-700 dark:text-red-300'
                          }`}
                        >
                          {row.codeActive ? 'Active' : 'Inactive'}
                        </span>
                        {isSuperAdmin && isLegacyReferralCode(row.referralCode) && (
                          <button
                            type="button"
                            disabled={shorteningCodeId === row.referralCodeId}
                            onClick={() =>
                              void handleShortenCode({
                                ownerType: 'customer',
                                referralCodeId: row.referralCodeId,
                                label: row.customerName,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-amber-500/60 bg-amber-50 dark:bg-amber-950/40 text-[10px] font-bold text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50 cursor-pointer disabled:opacity-60"
                            title="Shorten customer referral code to 5 characters"
                          >
                            <Scissors className="w-2.5 h-2.5" />
                            {shorteningCodeId === row.referralCodeId ? '...' : 'Shorten'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Staff Referral Drill-Down Modal */}
      {selectedStaff && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-3xl w-full max-h-[88dvh] overflow-hidden flex flex-col shadow-2xl">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                  Customer Referral Drill-Down
                </p>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {selectedStaff.staffName} ·{' '}
                  <span className="font-mono-num">{selectedStaff.referralCode}</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Showing {drilldownRows.length} attributed customer registration(s) in current filter
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedStaff(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                aria-label="Close drill-down"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex-1">
              {drilldownRows.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center">
                  No referred customers recorded for this staff member in the selected period.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                      <tr>
                        <th className="px-4 py-2.5">Customer Name</th>
                        <th className="px-4 py-2.5">Contact (Email / Phone)</th>
                        <th className="px-4 py-2.5">Type</th>
                        <th className="px-4 py-2.5">Waitlist Status</th>
                        <th className="px-4 py-2.5">Account Status</th>
                        <th className="px-4 py-2.5">Date Referred (WAT)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {drilldownRows.map((c) => (
                        <tr key={c.id}>
                          <td className="px-4 py-2.5 font-bold text-slate-900 dark:text-white">
                            {c.customerName}
                          </td>
                          <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">
                            {c.customerEmail || '—'}
                            {c.customerPhone ? ` · ${c.customerPhone}` : ''}
                          </td>
                          <td className="px-4 py-2.5">
                            {c.customerType === 'installer' ? 'Installer' : 'End User'}
                          </td>
                          <td className="px-4 py-2.5">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                c.waitlistStatus === 'ACTIVE'
                                  ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300'
                                  : 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300'
                              }`}
                            >
                              {c.waitlistStatus || 'WAITLIST'}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-slate-700 dark:text-slate-200">
                            {c.accountStatus || c.waitlistStatus || 'WAITLIST'}
                          </td>
                          <td className="px-4 py-2.5 font-mono-num text-slate-600 dark:text-slate-300">
                            {c.createdAt
                              ? new Date(String(c.createdAt)).toLocaleString('en-NG', {
                                  timeZone: 'Africa/Lagos',
                                })
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
