import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  Clock,
  LogOut,
  MapPin,
  RefreshCw,
  Search,
  Shield,
  User,
  UserPlus,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useStore } from '../context/StoreContext';
import { StaffCustomerRegistrationPanel } from './StaffCustomerRegistrationPanel';
import { MyReferralCodeCard } from './MyReferralCodeCard';
import { DEFAULT_LOGO_URL } from '../utils/seedData';
import { sanitizeAssetImageUrl } from '../utils/sanitize';
import type { CustomerRegistrationAttribution, PageRoute } from '../types';

interface AdHocStaffDashboardProps {
  onNavigate: (route: PageRoute) => void;
}

export function AdHocStaffDashboard({ onNavigate }: AdHocStaffDashboardProps) {
  const { user, staffRecord, logout } = useAuth();
  const { logoUrl } = useStore();
  const effectiveLogo = sanitizeAssetImageUrl(logoUrl, DEFAULT_LOGO_URL);

  const [section, setSection] = useState<'register' | 'list' | 'profile'>('register');
  const [range, setRange] = useState<'all' | 'daily' | 'weekly' | 'monthly'>('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [records, setRecords] = useState<CustomerRegistrationAttribution[]>([]);
  const [summary, setSummary] = useState({
    total: 0,
    daily: 0,
    weekly: 0,
    monthly: 0,
    activated: 0,
    pending: 0,
  });

  const loadMyRegistrations = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const token = await user.getAccessToken();
      if (!token) throw new Error('Session expired.');
      const qs = new URLSearchParams();
      qs.set('range', range);
      if (search.trim()) qs.set('search', search.trim());
      const res = await fetch(`/api/staff/registrations?${qs.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        records?: CustomerRegistrationAttribution[];
        summary?: typeof summary;
      };
      if (!res.ok) {
        throw new Error(json.message || 'Unable to load your registrations.');
      }
      setRecords(Array.isArray(json.records) ? json.records : []);
      if (json.summary) {
        setSummary(json.summary);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to fetch registration list.');
    } finally {
      setLoading(false);
    }
  }, [user, range, search]);

  useEffect(() => {
    void loadMyRegistrations();
  }, [loadMyRegistrations]);

  const branchLabel = staffRecord?.branch || 'Field Team';
  const staffDisplayName = staffRecord?.displayName || user?.displayName || 'Field Officer';

  return (
    <div className="bg-slate-50/80 dark:bg-slate-950 min-h-[calc(100dvh-5rem)]">
      <div className="max-w-5xl mx-auto px-3 sm:px-6 py-6 space-y-5">
        {/* Field Workspace Header */}
        <header className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={effectiveLogo}
              alt="OFFNOT ENERGY"
              className="h-10 w-auto object-contain rounded-lg bg-white p-1 border border-slate-100 shrink-0"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-orange-50 dark:bg-orange-950/60 border border-orange-200 dark:border-orange-800 text-orange-700 dark:text-orange-300 text-[11px] font-extrabold uppercase tracking-wider">
                  <Shield className="w-3 h-3" />
                  Ad-hoc Staff
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-[11px] font-bold">
                  <MapPin className="w-3 h-3" />
                  {branchLabel}
                </span>
              </div>
              <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white truncate mt-1">
                {staffDisplayName} · Field Registration Portal
              </h1>
            </div>
          </div>

          <button
            type="button"
            onClick={async () => {
              await logout();
              onNavigate('home');
            }}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            Log Out
          </button>
        </header>

        {/* Daily / Weekly / Monthly Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <p className="text-[11px] font-bold uppercase text-emerald-700 dark:text-emerald-400">
              Today
            </p>
            <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1 font-mono-num">
              {summary.daily}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <p className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">
              This Week
            </p>
            <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1 font-mono-num">
              {summary.weekly}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <p className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">
              This Month
            </p>
            <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1 font-mono-num">
              {summary.monthly}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <p className="text-[11px] font-bold uppercase text-orange-600 dark:text-orange-400">
              Activated
            </p>
            <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1 font-mono-num">
              {summary.activated} <span className="text-xs text-slate-400">/ {summary.total}</span>
            </p>
          </div>
        </div>

        <MyReferralCodeCard />

        {/* Mobile-friendly Navigation Tabs */}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSection('register')}
            className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
              section === 'register'
                ? 'bg-emerald-700 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
            }`}
          >
            <UserPlus className="w-4 h-4" />
            Register New Customer
          </button>
          <button
            type="button"
            onClick={() => setSection('list')}
            className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
              section === 'list'
                ? 'bg-emerald-700 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
            }`}
          >
            <ClipboardList className="w-4 h-4" />
            Customers Registered By Me ({summary.total})
          </button>
          <button
            type="button"
            onClick={() => setSection('profile')}
            className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
              section === 'profile'
                ? 'bg-emerald-700 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
            }`}
          >
            <User className="w-4 h-4" />
            My Staff Profile
          </button>
        </div>

        {section === 'register' && (
          <StaffCustomerRegistrationPanel
            defaultBranch={staffRecord?.branch}
            onRegistered={() => {
              void loadMyRegistrations();
            }}
          />
        )}

        {section === 'list' && (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5">
                {(['all', 'daily', 'weekly', 'monthly'] as const).map((period) => (
                  <button
                    key={period}
                    type="button"
                    onClick={() => setRange(period)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold capitalize cursor-pointer ${
                      range === period
                        ? 'bg-emerald-700 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {period === 'all' ? 'All' : period}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <div className="relative flex-1 sm:w-56">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search name or phone..."
                    className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  />
                </div>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void loadMyRegistrations()}
                  className="p-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  aria-label="Refresh list"
                >
                  <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {errorMsg && (
              <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-700 dark:text-red-300">
                {errorMsg}
              </div>
            )}

            {records.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
                No customers registered by you yet in this period. Use &ldquo;Register New Customer&rdquo; to begin.
              </p>
            ) : (
              <div className="space-y-2.5">
                {records.map((rec) => (
                  <div
                    key={rec.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <p className="font-bold text-sm text-slate-900 dark:text-white">
                        {rec.customerName}
                      </p>
                      <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                        {rec.customerPhone}
                        {rec.customerEmail ? ` · ${rec.customerEmail}` : ' · Phone-only'} ·{' '}
                        <span className="font-semibold">
                          {rec.customerType === 'installer' ? 'Installer' : 'End User'}
                        </span>
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        {rec.branch} ·{' '}
                        {rec.createdAt ? new Date(rec.createdAt).toLocaleString() : 'Recorded'}
                      </p>
                    </div>
                    <div className="shrink-0">
                      {rec.activationStatus === 'ACTIVATED' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 font-bold">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Activated
                        </span>
                      ) : rec.activationStatus === 'DUPLICATE_ATTEMPT' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 font-bold">
                          Duplicate Blocked
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold">
                          <Clock className="w-3.5 h-3.5" />
                          Pending Activation
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {section === 'profile' && (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3 text-sm">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">My Staff Profile</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <p className="text-slate-500 dark:text-slate-400">Full Name</p>
                <p className="font-bold text-slate-900 dark:text-white mt-0.5">{staffDisplayName}</p>
              </div>
              <div>
                <p className="text-slate-500 dark:text-slate-400">Staff Email</p>
                <p className="font-bold text-slate-900 dark:text-white mt-0.5">{user?.email || staffRecord?.email}</p>
              </div>
              <div>
                <p className="text-slate-500 dark:text-slate-400">Role</p>
                <p className="font-bold text-orange-600 dark:text-orange-400 mt-0.5">Ad-hoc Staff (Field Registration)</p>
              </div>
              <div>
                <p className="text-slate-500 dark:text-slate-400">Assigned Branch</p>
                <p className="font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">{branchLabel}</p>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
