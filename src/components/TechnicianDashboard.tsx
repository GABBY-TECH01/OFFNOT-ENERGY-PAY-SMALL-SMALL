import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Loader2,
  LogOut,
  MapPin,
  MessageCircle,
  Phone,
  RefreshCw,
  Search,
  Shield,
  UserPlus,
  Wrench,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useStore } from '../context/StoreContext';
import { StaffCustomerRegistrationPanel } from './StaffCustomerRegistrationPanel';
import { MyReferralCodeCard } from './MyReferralCodeCard';
import { DEFAULT_LOGO_URL } from '../utils/seedData';
import { sanitizeAssetImageUrl } from '../utils/sanitize';
import type { PageRoute, TechnicianJob } from '../types';

interface TechnicianDashboardProps {
  onNavigate: (route: PageRoute) => void;
}

export function TechnicianDashboard({ onNavigate }: TechnicianDashboardProps) {
  const { user, staffRecord, canRegisterCustomers, logout } = useAuth();
  const { logoUrl } = useStore();
  const effectiveLogo = sanitizeAssetImageUrl(logoUrl, DEFAULT_LOGO_URL);

  const [view, setView] = useState<'jobs' | 'register'>('jobs');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED'>('ALL');
  const [search, setSearch] = useState('');
  const [jobs, setJobs] = useState<TechnicianJob[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');

  // Editable job state keyed by jobId
  const [drafts, setDrafts] = useState<
    Record<string, { status: TechnicianJob['status']; progressPercent: number; technicalReport: string }>
  >({});
  const [savingJobId, setSavingJobId] = useState<string | null>(null);

  const loadAssignedJobs = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const token = await user.getAccessToken();
      if (!token) throw new Error('Session token unavailable.');
      const res = await fetch('/api/technician/jobs', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        jobs?: TechnicianJob[];
      };
      if (!res.ok) {
        throw new Error(json.message || 'Unable to load assigned installation jobs.');
      }
      const list = Array.isArray(json.jobs) ? json.jobs : [];
      setJobs(list);
      setDrafts((prev) => {
        const next = { ...prev };
        for (const job of list) {
          if (!next[job.id]) {
            next[job.id] = {
              status: job.status,
              progressPercent: job.progressPercent,
              technicalReport: job.technicalReport || '',
            };
          }
        }
        return next;
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to fetch assigned jobs.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadAssignedJobs();
  }, [loadAssignedJobs]);

  const filteredJobs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return jobs.filter((job) => {
      if (statusFilter !== 'ALL' && job.status !== statusFilter) return false;
      if (q) {
        const hay = `${job.customerName} ${job.orderNumber || ''} ${job.packageName || ''} ${job.siteAddress} ${job.branch} ${job.serviceType}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [jobs, statusFilter, search]);

  const handleSaveJobUpdate = async (
    jobId: string,
    override?: { status?: TechnicianJob['status']; progressPercent?: number }
  ) => {
    if (!user || savingJobId) return;
    const draft = drafts[jobId];
    if (!draft) return;

    const nextStatus = override?.status ?? draft.status;
    const nextProgress = override?.progressPercent ?? draft.progressPercent;

    setSavingJobId(jobId);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const token = await user.getAccessToken();
      if (!token) throw new Error('Session token unavailable.');
      const res = await fetch('/api/technician/jobs/update', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          jobId,
          status: nextStatus,
          progressPercent: nextProgress,
          technicalReport: draft.technicalReport,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        status?: TechnicianJob['status'];
        progressPercent?: number;
      };
      if (!res.ok) {
        throw new Error(json.message || 'Unable to save installation progress.');
      }

      setJobs((prev) =>
        prev.map((j) =>
          j.id === jobId
            ? {
                ...j,
                status: json.status || nextStatus,
                progressPercent: json.progressPercent ?? nextProgress,
                technicalReport: draft.technicalReport,
              }
            : j
        )
      );
      setDrafts((prev) => ({
        ...prev,
        [jobId]: {
          ...prev[jobId],
          status: json.status || nextStatus,
          progressPercent: json.progressPercent ?? nextProgress,
        },
      }));
      setNoticeMsg('Installation progress & technical report saved.');
      setTimeout(() => setNoticeMsg(''), 4500);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save update.');
    } finally {
      setSavingJobId(null);
    }
  };

  const techName = staffRecord?.displayName || user?.displayName || 'Technician';
  const branchLabel = staffRecord?.branch || 'Operations';

  const counts = useMemo(
    () => ({
      total: jobs.length,
      scheduled: jobs.filter((j) => j.status === 'SCHEDULED').length,
      inProgress: jobs.filter((j) => j.status === 'IN_PROGRESS').length,
      completed: jobs.filter((j) => j.status === 'COMPLETED').length,
    }),
    [jobs]
  );

  return (
    <div className="bg-slate-50/80 dark:bg-slate-950 min-h-[calc(100dvh-5rem)]">
      <div className="max-w-5xl mx-auto px-3 sm:px-6 py-6 space-y-5">
        <header className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={effectiveLogo}
              alt="OFFNOT ENERGY"
              className="h-10 w-auto object-contain rounded-lg bg-white p-1 border border-slate-100 shrink-0"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-[11px] font-extrabold uppercase tracking-wider">
                  <Wrench className="w-3 h-3" />
                  Technician
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-bold">
                  <MapPin className="w-3 h-3" />
                  {branchLabel}
                </span>
              </div>
              <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white truncate mt-1">
                {techName} · Field Engineering Portal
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

        {/* Job Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <p className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">
              Assigned Jobs
            </p>
            <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1 font-mono-num">
              {counts.total}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <p className="text-[11px] font-bold uppercase text-amber-700 dark:text-amber-400">
              Scheduled
            </p>
            <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1 font-mono-num">
              {counts.scheduled}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <p className="text-[11px] font-bold uppercase text-orange-600 dark:text-orange-400">
              In Progress
            </p>
            <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1 font-mono-num">
              {counts.inProgress}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <p className="text-[11px] font-bold uppercase text-emerald-700 dark:text-emerald-400">
              Completed
            </p>
            <p className="text-2xl font-extrabold text-emerald-700 dark:text-emerald-400 mt-1 font-mono-num">
              {counts.completed}
            </p>
          </div>
        </div>

        <MyReferralCodeCard />

        {/* Navigation Switcher — Customer Registration ONLY shown when explicitly permitted by Management */}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setView('jobs')}
            className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold cursor-pointer ${
              view === 'jobs'
                ? 'bg-emerald-700 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
            }`}
          >
            <Wrench className="w-4 h-4" />
            Assigned Installations &amp; Service Jobs ({jobs.length})
          </button>

          {canRegisterCustomers && (
            <button
              type="button"
              onClick={() => setView('register')}
              className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold cursor-pointer ${
                view === 'register'
                  ? 'bg-emerald-700 text-white'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
              }`}
            >
              <UserPlus className="w-4 h-4" />
              Register Customer
            </button>
          )}
        </div>

        {noticeMsg && (
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-xs font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {noticeMsg}
          </div>
        )}
        {errorMsg && (
          <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-700 dark:text-red-300">
            {errorMsg}
          </div>
        )}

        {view === 'register' && canRegisterCustomers ? (
          <StaffCustomerRegistrationPanel defaultBranch={staffRecord?.branch} />
        ) : (
          <div className="space-y-4">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5">
                {(['ALL', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                      statusFilter === st
                        ? 'bg-emerald-700 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {st.replace('_', ' ')}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <div className="relative flex-1 sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search customer, address, order #..."
                    className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  />
                </div>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void loadAssignedJobs()}
                  className="p-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  aria-label="Refresh assigned jobs"
                >
                  <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {filteredJobs.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-xs text-slate-500 dark:text-slate-400 space-y-2">
                <Shield className="w-7 h-7 mx-auto text-slate-400" />
                <p className="font-semibold text-slate-700 dark:text-slate-200">
                  No installation or service jobs are currently assigned to you.
                </p>
                <p>
                  Management will assign your upcoming site installations and maintenance tickets here.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {filteredJobs.map((job) => {
                  const draft = drafts[job.id] || {
                    status: job.status,
                    progressPercent: job.progressPercent,
                    technicalReport: job.technicalReport || '',
                  };
                  const cleanPhone = job.customerPhone.replace(/\D/g, '');
                  const isLocked = job.status === 'LOCKED_UNPAID';

                  return (
                    <div
                      key={job.id}
                      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 shadow-xs"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-bold">
                              {job.serviceType}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                                job.status === 'COMPLETED'
                                  ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300'
                                  : job.status === 'IN_PROGRESS'
                                    ? 'bg-orange-100 dark:bg-orange-950/70 text-orange-800 dark:text-orange-300'
                                    : 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300'
                              }`}
                            >
                              {job.status.replace('_', ' ')}
                            </span>
                            {job.orderNumber && (
                              <span className="text-[11px] font-mono-num text-slate-500 dark:text-slate-400">
                                Order {job.orderNumber}
                              </span>
                            )}
                          </div>
                          <h3 className="text-base font-bold text-slate-900 dark:text-white">
                            {job.packageName || 'Solar Energy Site Work'} · {job.customerName}
                          </h3>
                        </div>
                        {job.scheduledDate && (
                          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                            <Calendar className="w-3.5 h-3.5" />
                            Scheduled: {job.scheduledDate}
                          </div>
                        )}
                      </div>

                      {/* Scoped Site & Customer Contact Info for This Job Only */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50/70 dark:bg-slate-950/50 rounded-xl p-3.5 border border-slate-100 dark:border-slate-800">
                        <div className="space-y-1">
                          <p className="text-slate-500 dark:text-slate-400 font-semibold">
                            Customer Contact (Assigned Job)
                          </p>
                          <p className="font-bold text-slate-900 dark:text-white">{job.customerName}</p>
                          {job.customerPhone && (
                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              <a
                                href={`tel:${job.customerPhone}`}
                                className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-bold hover:underline"
                              >
                                <Phone className="w-3 h-3" />
                                {job.customerPhone}
                              </a>
                              {cleanPhone.length >= 10 && (
                                <a
                                  href={`https://wa.me/${cleanPhone}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-700 text-white text-[11px] font-bold"
                                >
                                  <MessageCircle className="w-3 h-3" />
                                  WhatsApp
                                </a>
                              )}
                            </div>
                          )}
                        </div>
                        <div className="space-y-1">
                          <p className="text-slate-500 dark:text-slate-400 font-semibold">
                            Site Address &amp; Branch
                          </p>
                          <p className="text-slate-800 dark:text-slate-200 font-medium">
                            {job.siteAddress || 'Confirm site address with branch desk'}
                          </p>
                          {job.branch && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              Branch: {job.branch}
                            </p>
                          )}
                        </div>
                      </div>

                      {job.notes && (
                        <p className="text-xs text-slate-600 dark:text-slate-300">
                          <strong>Dispatch Notes:</strong> {job.notes}
                        </p>
                      )}

                      {!isLocked && (
                        <div className="space-y-3 pt-1">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                            <div>
                              <label className="flex items-center justify-between font-semibold text-slate-700 dark:text-slate-300 mb-1">
                                <span>Installation Progress</span>
                                <span className="font-mono-num font-bold text-emerald-700 dark:text-emerald-400">
                                  {draft.progressPercent}%
                                </span>
                              </label>
                              <input
                                type="range"
                                min={0}
                                max={100}
                                step={10}
                                value={draft.progressPercent}
                                onChange={(e) => {
                                  const val = Number(e.target.value);
                                  setDrafts((prev) => ({
                                    ...prev,
                                    [job.id]: {
                                      ...draft,
                                      progressPercent: val,
                                      status:
                                        val === 100
                                          ? 'COMPLETED'
                                          : val > 0
                                            ? 'IN_PROGRESS'
                                            : 'SCHEDULED',
                                    },
                                  }));
                                }}
                                className="w-full accent-emerald-700 cursor-pointer"
                              />
                            </div>
                            <div>
                              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                                Job Status
                              </label>
                              <select
                                value={draft.status}
                                onChange={(e) => {
                                  const nextSt = e.target.value as TechnicianJob['status'];
                                  setDrafts((prev) => ({
                                    ...prev,
                                    [job.id]: {
                                      ...draft,
                                      status: nextSt,
                                      progressPercent:
                                        nextSt === 'COMPLETED' ? 100 : draft.progressPercent,
                                    },
                                  }));
                                }}
                                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-bold text-slate-900 dark:text-white"
                              >
                                <option value="SCHEDULED">Scheduled</option>
                                <option value="IN_PROGRESS">In Progress</option>
                                <option value="COMPLETED">Completed</option>
                              </select>
                            </div>
                          </div>

                          <div className="text-xs">
                            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                              Technical Site Report (Inverter/Battery Serials, Earthing &amp; Handover Notes)
                            </label>
                            <textarea
                              rows={2}
                              maxLength={2000}
                              value={draft.technicalReport}
                              onChange={(e) =>
                                setDrafts((prev) => ({
                                  ...prev,
                                  [job.id]: { ...draft, technicalReport: e.target.value },
                                }))
                              }
                              placeholder="Enter equipment serial numbers, test readings, and completion remarks..."
                              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                            />
                          </div>

                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={savingJobId === job.id}
                              onClick={() => void handleSaveJobUpdate(job.id)}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
                            >
                              {savingJobId === job.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                              Save Progress &amp; Report
                            </button>
                            {job.status !== 'COMPLETED' && (
                              <button
                                type="button"
                                disabled={savingJobId === job.id}
                                onClick={() =>
                                  void handleSaveJobUpdate(job.id, {
                                    status: 'COMPLETED',
                                    progressPercent: 100,
                                  })
                                }
                                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-emerald-700 text-emerald-800 dark:text-emerald-300 text-xs font-bold hover:bg-emerald-50 dark:hover:bg-emerald-950/40 disabled:opacity-60 cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Mark Installation Completed
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
