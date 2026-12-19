import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  Eye,
  FileCode2,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface SchemaObjectCheckResult {
  key: string;
  label: string;
  passed: boolean;
  detail?: string;
}

interface MigrationEntry {
  id: string;
  name: string;
  version: string;
  createdDate: string;
  fileName: string;
  directory: 'migrations' | 'backups';
  description: string;
  executionStatus:
    | 'PENDING_LIVE_EXECUTION'
    | 'EXECUTION_RECORDED'
    | 'UNVERIFIED_LIVE'
    | 'VERIFIED_LIVE'
    | 'EXECUTION_FAILED'
    | 'READ_ONLY_DIAGNOSTIC';
  verificationStatus:
    | 'NOT_VERIFIED_LIVE'
    | 'UNVERIFIED_LIVE'
    | 'VERIFIED_LIVE'
    | 'EXECUTION_FAILED'
    | 'DIAGNOSTIC_ONLY';
  hasBackupCopy: boolean;
  backupFileName?: string;
  isRecommendedRepair?: boolean;
  isDiagnostic?: boolean;
  isHistoricalReference?: boolean;
  fileAvailable: boolean;
  sizeBytes: number;
  checkedObjects?: SchemaObjectCheckResult[];
  missingObjects?: string[];
}

interface MigrationsPayload {
  liveConnectionVerified: boolean;
  probeError?: string;
  liveStatusNotice: string;
  latestSuccessfulLiveBackup: string | null;
  latestPreparedSnapshot: {
    version: string;
    fileName: string;
    createdDate: string;
    status: string;
  } | null;
  summary: {
    totalMigrations: number;
    totalBackupSnapshots: number;
    verifiedCount?: number;
    partialCount?: number;
    failedCount?: number;
    pendingOrUnverifiedCount: number;
  };
  schemaChecks?: SchemaObjectCheckResult[];
  migrations: MigrationEntry[];
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function renderStatusLabel(status: MigrationEntry['executionStatus']): string {
  if (status === 'VERIFIED_LIVE') return 'Verified Live';
  if (status === 'EXECUTION_RECORDED') return 'Partial / Execution Recorded';
  if (status === 'EXECUTION_FAILED') return 'Connection / Check Failed';
  if (status === 'PENDING_LIVE_EXECUTION') return 'Pending Live Execution';
  if (status === 'READ_ONLY_DIAGNOSTIC') return 'Read-Only Diagnostic';
  return 'Unverified Live';
}

function renderVerificationLabel(status: MigrationEntry['verificationStatus']): string {
  if (status === 'VERIFIED_LIVE') return 'Verified Live';
  if (status === 'EXECUTION_FAILED') return 'Check Failed';
  if (status === 'UNVERIFIED_LIVE') return 'Partial / Missing Objects';
  if (status === 'DIAGNOSTIC_ONLY') return 'Diagnostic Only';
  return 'Not Verified Live';
}

export function DatabaseMigrationsPanel() {
  const { user, isSuperAdmin } = useAuth();
  const [payload, setPayload] = useState<MigrationsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');

  const [selectedMigration, setSelectedMigration] = useState<MigrationEntry | null>(null);
  const [sqlPreview, setSqlPreview] = useState('');
  const [sqlTruncated, setSqlTruncated] = useState(false);
  const [loadingSql, setLoadingSql] = useState(false);
  const [copied, setCopied] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    if (!user || !isSuperAdmin) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const token = await user.getAccessToken();
      if (!token) throw new Error('Session expired.');
      let res = await fetch('/api/admin/database-migrations', {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      if (res.status === 401) {
        const freshToken = await user.getAccessToken(true);
        if (freshToken) {
          res = await fetch('/api/admin/database-migrations', {
            headers: { Authorization: `Bearer ${freshToken}` },
            cache: 'no-store',
          });
        }
      }
      const json = (await res.json().catch(() => ({}))) as Partial<MigrationsPayload> & {
        message?: string;
      };
      if (!res.ok || !Array.isArray(json.migrations)) {
        throw new Error(json.message || 'Unable to load database migrations.');
      }
      setPayload(json as MigrationsPayload);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load database migrations.');
    } finally {
      setLoading(false);
    }
  }, [user, isSuperAdmin]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  if (!isSuperAdmin) return null;

  const handleViewSql = async (entry: MigrationEntry) => {
    if (!user) return;
    setSelectedMigration(entry);
    setSqlPreview('');
    setSqlTruncated(false);
    setLoadingSql(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const token = await user.getAccessToken();
      if (!token) throw new Error('Session expired.');
      const res = await fetch(`/api/admin/database-migrations/${encodeURIComponent(entry.id)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = (await res.json().catch(() => ({}))) as {
        sqlContent?: string;
        truncated?: boolean;
        message?: string;
      };
      if (!res.ok || typeof json.sqlContent !== 'string') {
        throw new Error(json.message || 'Unable to read SQL file.');
      }
      setSqlPreview(json.sqlContent);
      setSqlTruncated(Boolean(json.truncated));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to read SQL file.');
    } finally {
      setLoadingSql(false);
    }
  };

  const handleCopySql = async () => {
    if (!sqlPreview) return;
    try {
      await navigator.clipboard.writeText(sqlPreview);
      setCopied(true);
      setNoticeMsg(
        sqlTruncated
          ? 'Copied preview portion to clipboard. Use Download .sql for the complete file.'
          : `Copied ${selectedMigration?.fileName || 'SQL script'} to clipboard.`
      );
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setErrorMsg('Clipboard unavailable. Select inside the read-only SQL box and copy manually.');
    }
  };

  const handleDownloadSql = async (entry: MigrationEntry) => {
    if (!user || downloadingId) return;
    setDownloadingId(entry.id);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const token = await user.getAccessToken();
      if (!token) throw new Error('Session expired.');
      const res = await fetch(
        `/api/admin/database-migrations/${encodeURIComponent(entry.id)}/download`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(json.message || 'Unable to download SQL file.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = entry.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNoticeMsg(`Downloaded ${entry.fileName}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to download SQL file.');
    } finally {
      setDownloadingId(null);
    }
  };

  const schemaChecks = payload?.schemaChecks || [];
  const repairVerified = payload?.latestPreparedSnapshot?.status === 'VERIFIED_LIVE';

  return (
    <section className="space-y-5">
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
          <div>
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
              SUPER ADMIN ONLY · READ-ONLY SQL ARCHIVE &amp; LIVE SCHEMA PROBE
            </p>
            <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2 mt-0.5">
              <Database className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
              DATABASE MIGRATIONS &amp; BACKUPS
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              Inspect live PostgreSQL table/column readiness, and copy or download versioned additive
              SQL migrations and backup snapshots. Arbitrary browser SQL execution is disabled for
              production safety.
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadList()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold disabled:opacity-60 cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Re-Verify Live DB
          </button>
        </div>

        <div
          className={`rounded-xl border p-3.5 flex items-start gap-2.5 text-xs ${
            repairVerified
              ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-950 dark:text-emerald-200'
              : payload?.probeError
                ? 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-red-950 dark:text-red-200'
                : 'border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-950 dark:text-amber-200'
          }`}
        >
          {repairVerified ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700 dark:text-emerald-400" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-400" />
          )}
          <span>
            <strong>Live Verification Status:</strong>{' '}
            {payload?.liveStatusNotice ||
              'Checking live database schema against versioned migrations...'}
          </span>
        </div>

        {noticeMsg && (
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
            {noticeMsg}
          </div>
        )}
        {errorMsg && (
          <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3 text-xs font-semibold text-red-700 dark:text-red-300">
            {errorMsg}
          </div>
        )}

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5">
            <p className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">
              Verified Live / Total
            </p>
            <p className="text-2xl font-extrabold font-mono-num text-slate-900 dark:text-white mt-1">
              {payload?.summary.verifiedCount ?? 0} / {payload?.summary.totalMigrations ?? 0}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {payload?.summary.pendingOrUnverifiedCount ?? 0} pending or partial
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5">
            <p className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">
              Versioned Backup Copies
            </p>
            <p className="text-2xl font-extrabold font-mono-num text-emerald-700 dark:text-emerald-400 mt-1">
              {payload?.summary.totalBackupSnapshots ?? 0}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Stored in <code className="font-mono">supabase/backups/</code>
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5">
            <p className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">
              Latest Live Verified Schema
            </p>
            <p
              className={`text-sm font-extrabold mt-1 ${
                payload?.latestSuccessfulLiveBackup
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-amber-700 dark:text-amber-300'
              }`}
            >
              {payload?.latestSuccessfulLiveBackup || 'Not confirmed live'}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Verify point-in-time backups in Supabase Dashboard
            </p>
          </div>

          <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30 p-3.5">
            <p className="text-[11px] font-bold uppercase text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" /> Latest Prepared Repair
            </p>
            <p className="text-sm font-extrabold font-mono-num text-slate-900 dark:text-white mt-1">
              {payload?.latestPreparedSnapshot?.version || '202612190001'}
            </p>
            <p className="text-[11px] text-emerald-800 dark:text-emerald-300 mt-0.5">
              {repairVerified
                ? 'All required tables & columns detected live'
                : 'Pending manual SQL Editor run'}
            </p>
          </div>
        </div>

        {/* Live Table & Column Readiness Checklist */}
        {schemaChecks.length > 0 && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                Live Supabase Schema Probe ({schemaChecks.filter((c) => c.passed).length} /{' '}
                {schemaChecks.length} Passed)
              </h3>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Read-only PostgREST checks inspect actual live tables &amp; columns directly
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px]">
              {schemaChecks.map((chk) => (
                <div
                  key={chk.key}
                  className={`rounded-lg border px-2.5 py-2 flex items-start gap-2 ${
                    chk.passed
                      ? 'border-emerald-200 dark:border-emerald-900 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200'
                      : 'border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30 text-amber-950 dark:text-amber-200'
                  }`}
                >
                  {chk.passed ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <p className="font-semibold truncate" title={chk.label}>
                      {chk.label}
                    </p>
                    {!chk.passed && chk.detail && (
                      <p className="text-[10px] text-amber-800 dark:text-amber-300 truncate" title={chk.detail}>
                        {chk.detail}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Migrations & Backup History Table */}
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
              <tr>
                <th className="px-4 py-3">Migration Name &amp; Description</th>
                <th className="px-4 py-3">Version</th>
                <th className="px-4 py-3">Created</th>
                <th className="px-4 py-3">Execution Status</th>
                <th className="px-4 py-3">Verification</th>
                <th className="px-4 py-3">Size</th>
                <th className="px-4 py-3 text-right">Read-Only Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {(payload?.migrations || []).map((entry) => (
                <tr
                  key={entry.id}
                  className={
                    entry.isRecommendedRepair
                      ? 'bg-emerald-50/40 dark:bg-emerald-950/15'
                      : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                  }
                >
                  <td className="px-4 py-3 max-w-md">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-slate-900 dark:text-white">{entry.name}</span>
                      {entry.isRecommendedRepair && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-700 text-white text-[10px] font-bold uppercase">
                          Recommended Repair
                        </span>
                      )}
                      {entry.hasBackupCopy && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200 text-[10px] font-bold uppercase">
                          Backup Copy
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {entry.description}
                    </p>
                    {entry.missingObjects && entry.missingObjects.length > 0 && (
                      <p className="text-[10px] font-semibold text-amber-700 dark:text-amber-300 mt-0.5">
                        Missing: {entry.missingObjects.join(', ')}
                      </p>
                    )}
                    <p className="text-[10px] font-mono text-slate-400 dark:text-slate-500 mt-0.5">
                      supabase/{entry.directory}/{entry.fileName}
                    </p>
                  </td>
                  <td className="px-4 py-3 font-mono-num font-bold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                    {entry.version}
                  </td>
                  <td className="px-4 py-3 font-mono-num text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    {entry.createdDate}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        entry.executionStatus === 'VERIFIED_LIVE'
                          ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300'
                          : entry.executionStatus === 'EXECUTION_FAILED'
                            ? 'bg-red-100 dark:bg-red-950/70 text-red-800 dark:text-red-300'
                            : entry.executionStatus === 'EXECUTION_RECORDED' ||
                                entry.executionStatus === 'PENDING_LIVE_EXECUTION'
                              ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300'
                              : entry.executionStatus === 'READ_ONLY_DIAGNOSTIC'
                                ? 'bg-sky-100 dark:bg-sky-950/70 text-sky-800 dark:text-sky-300'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {renderStatusLabel(entry.executionStatus)}
                    </span>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    {renderVerificationLabel(entry.verificationStatus)}
                  </td>
                  <td className="px-4 py-3 font-mono-num text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    {entry.fileAvailable ? formatBytes(entry.sizeBytes) : 'Unavailable'}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!entry.fileAvailable}
                        onClick={() => void handleViewSql(entry)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                      >
                        <Eye className="w-3 h-3" />
                        View SQL
                      </button>
                      <button
                        type="button"
                        disabled={!entry.fileAvailable || downloadingId === entry.id}
                        onClick={() => void handleDownloadSql(entry)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold disabled:opacity-40 cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        Download
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && (!payload || payload.migrations.length === 0) && (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-slate-500 dark:text-slate-400">
                    No migration records returned.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Read-Only SQL Viewer */}
      {selectedMigration && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                <FileCode2 className="w-3.5 h-3.5" /> Read-Only SQL Viewer
              </p>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {selectedMigration.name}{' '}
                <span className="font-mono text-xs text-slate-500">
                  ({selectedMigration.fileName})
                </span>
              </h3>
              {sqlTruncated && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-0.5">
                  Large SQL file preview truncated at 180 KB. Click Download .sql for the full script.
                </p>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!sqlPreview || loadingSql}
                onClick={() => void handleCopySql()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy SQL'}
              </button>
              <button
                type="button"
                onClick={() => void handleDownloadSql(selectedMigration)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download .sql
              </button>
            </div>
          </div>

          {loadingSql ? (
            <div className="h-64 rounded-xl bg-slate-950/90 flex items-center justify-center text-xs text-emerald-300 font-mono">
              Loading read-only SQL script...
            </div>
          ) : (
            <textarea
              readOnly
              rows={20}
              value={sqlPreview}
              aria-label={`Read-only SQL content for ${selectedMigration.fileName}`}
              className="w-full px-3.5 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-950 text-emerald-300 font-mono text-[11px] leading-relaxed"
            />
          )}
        </div>
      )}
    </section>
  );
}
