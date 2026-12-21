import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Link2,
  QrCode,
  RefreshCw,
  Scissors,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import {
  STAFF_ROLE_LABELS,
  type StaffReferralPortalStats,
  type StaffRole,
} from '../types';

const SHORT_CODE_REGEX = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}$/;

export function MyReferralCodeCard() {
  const { user, isStaff, isSuperAdmin, supabaseSchemaReady } = useAuth();
  const [stats, setStats] = useState<StaffReferralPortalStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [shortening, setShortening] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const loadReferralPortal = useCallback(async () => {
    if (!user || !isStaff) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const token = await user.getAccessToken();
      if (!token) throw new Error('Session expired.');
      const res = await fetch('/api/staff/my-referral-code', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = (await res.json().catch(() => ({}))) as Partial<StaffReferralPortalStats> & {
        error?: string;
        message?: string;
      };
      if (!res.ok || !json.codeInfo) {
        throw new Error(json.message || json.error || 'Unable to load your referral code.');
      }
      setStats({
        codeInfo: json.codeInfo,
        todayCount: Number(json.todayCount) || 0,
        weekCount: Number(json.weekCount) || 0,
        monthCount: Number(json.monthCount) || 0,
        totalCount: Number(json.totalCount) || 0,
        lastReferralAt: json.lastReferralAt || null,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load referral code.');
    } finally {
      setLoading(false);
    }
  }, [user, isStaff]);

  useEffect(() => {
    void loadReferralPortal();
  }, [loadReferralPortal]);

  useEffect(() => {
    if (!isStaff || !supabase || !supabaseSchemaReady) return;
    const channel = supabase
      .channel('offnot_my_referral_code')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'staff_referral_codes' }, () =>
        void loadReferralPortal()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'customer_registration_attributions' },
        () => void loadReferralPortal()
      )
      .subscribe();
    return () => {
      void supabase?.removeChannel(channel);
    };
  }, [isStaff, supabaseSchemaReady, loadReferralPortal]);

  if (!isStaff) return null;

  const info = stats?.codeInfo;
  const isLegacyCode = Boolean(info?.referralCode && !SHORT_CODE_REGEX.test(info.referralCode));
  const roleLabel =
    info?.staffRole && STAFF_ROLE_LABELS[info.staffRole as StaffRole]
      ? STAFF_ROLE_LABELS[info.staffRole as StaffRole]
      : info?.staffRole || 'Staff';

  const handleCopyCode = async () => {
    if (!info?.referralCode) return;
    try {
      await navigator.clipboard.writeText(info.referralCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2500);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleCopyLink = async () => {
    if (!info?.shareUrl) return;
    try {
      await navigator.clipboard.writeText(info.shareUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleShortenCode = async () => {
    if (!user || !isSuperAdmin || !info || shortening) return;
    setShortening(true);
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
          ownerType: 'staff',
          referralCodeId: info.id,
          staffEmail: info.staffEmail,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        alreadyShort?: boolean;
        previousCode?: string;
        referralCode?: string;
        shareUrl?: string;
        message?: string;
      };
      if (!res.ok || !json.ok || !json.referralCode) {
        throw new Error(json.message || 'Unable to shorten referral code.');
      }

      setStats((prev) =>
        prev
          ? {
              ...prev,
              codeInfo: {
                ...prev.codeInfo,
                referralCode: json.referralCode || prev.codeInfo.referralCode,
                shareUrl: json.shareUrl || prev.codeInfo.shareUrl,
              },
            }
          : prev
      );
      setNoticeMsg(
        json.alreadyShort
          ? `Your referral code (${json.referralCode}) is already a 5-character code.`
          : `Updated referral code from ${json.previousCode} to ${json.referralCode}. Existing attribution history and old invite links are preserved.`
      );
      await loadReferralPortal();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to shorten referral code.');
    } finally {
      setShortening(false);
    }
  };

  return (
    <section className="rounded-2xl border border-emerald-200 dark:border-emerald-900/70 bg-white dark:bg-slate-900 p-5 shadow-xs space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center shrink-0">
            <QrCode className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
          </div>
          <div>
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
              MY REFERRAL CODE
            </p>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              {info?.staffName || 'OFFNOT Staff Referral Portal'}
            </h2>
            {info && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Role: <strong className="text-slate-700 dark:text-slate-200">{roleLabel}</strong> · Branch:{' '}
                <strong className="text-slate-700 dark:text-slate-200">{info.branch}</strong>
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {info && (
            <span
              className={`px-2.5 py-1 rounded-md text-[11px] font-extrabold uppercase tracking-wide ${
                info.isActive
                  ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300'
                  : 'bg-red-100 dark:bg-red-950/70 text-red-700 dark:text-red-300'
              }`}
            >
              {info.isActive ? 'Active' : 'Deactivated'}
            </span>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadReferralPortal()}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Refresh referral stats"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {noticeMsg && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-xs text-emerald-900 dark:text-emerald-200">
          {noticeMsg}
        </div>
      )}

      {errorMsg ? (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3 text-xs text-amber-900 dark:text-amber-200">
          {errorMsg}
        </div>
      ) : info ? (
        <>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Your Permanent Staff Referral Code
              </p>
              <p className="text-xl sm:text-2xl font-extrabold font-mono-num tracking-wider text-emerald-800 dark:text-emerald-400 mt-0.5 select-all">
                {info.referralCode}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-1">
                Invite link: <span className="font-mono-num">{info.shareUrl}</span>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleCopyCode()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer transition-colors"
              >
                {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedCode ? 'Code Copied' : 'Copy Code'}
              </button>
              <button
                type="button"
                onClick={() => void handleCopyLink()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-emerald-700 dark:border-emerald-500 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-xs font-bold cursor-pointer transition-colors"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Link2 className="w-3.5 h-3.5" />}
                {copiedLink ? 'Link Copied' : 'Copy Referral Link'}
              </button>
              {isSuperAdmin && isLegacyCode && (
                <button
                  type="button"
                  disabled={shortening}
                  onClick={() => void handleShortenCode()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-600/60 dark:border-amber-500/60 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-xs font-bold cursor-pointer transition-colors disabled:opacity-60"
                >
                  {shortening ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Scissors className="w-3.5 h-3.5" />
                  )}
                  {shortening ? 'Updating...' : 'Shorten to 5-Char Code'}
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3">
              <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 uppercase">
                Today (WAT)
              </p>
              <p className="text-xl font-extrabold font-mono-num text-slate-900 dark:text-white mt-0.5">
                {stats?.todayCount ?? 0}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3">
              <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase">
                This Week
              </p>
              <p className="text-xl font-extrabold font-mono-num text-slate-900 dark:text-white mt-0.5">
                {stats?.weekCount ?? 0}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3">
              <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase">
                This Month
              </p>
              <p className="text-xl font-extrabold font-mono-num text-slate-900 dark:text-white mt-0.5">
                {stats?.monthCount ?? 0}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3">
              <p className="text-[11px] font-bold text-orange-600 dark:text-orange-400 uppercase flex items-center gap-1">
                <Users className="w-3 h-3" /> Total Referred
              </p>
              <p className="text-xl font-extrabold font-mono-num text-slate-900 dark:text-white mt-0.5">
                {stats?.totalCount ?? 0}
              </p>
            </div>
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
            <span>
              Share your code or invite link with customers registering on OFFNOT ENERGY. Daily, weekly, and monthly metrics reset on Africa/Lagos (WAT) boundaries.
            </span>
          </p>
        </>
      ) : (
        <p className="text-xs text-slate-500 dark:text-slate-400">Loading your referral code...</p>
      )}
    </section>
  );
}
