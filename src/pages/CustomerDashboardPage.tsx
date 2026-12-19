import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  BookOpen,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  CreditCard,
  FileText,
  HelpCircle,
  Link2,
  Lock,
  LogOut,
  MapPin,
  MessageCircle,
  Package,
  Phone,
  Plus,
  RotateCcw,
  Search,
  Share2,
  Shield,
  SlidersHorizontal,
  Star,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import { AddressAutocomplete } from '../components/AddressAutocomplete';
import { ReceiptModal } from '../components/ReceiptModal';
import { SocialLinks } from '../components/SocialLinks';
import { useAuth } from '../context/AuthContext';
import { useStore } from '../context/StoreContext';
import { supabase } from '../lib/supabase';
import { STRICT_RELEASE_POLICY_COPY } from '../shared/instalmentPricing';
import type {
  CustomerReferralPortalStats,
  Order,
  PageRoute,
  PaymentRecord,
  SolarPackage,
} from '../types';
import {
  buildWhatsAppLink,
  formatNgn,
  formatOrderPlanLabel,
  formatOrderStatusLabel,
} from '../utils/instalments';
import { DEFAULT_REFUND_POLICY_SUMMARY, DEFAULT_REFUND_REASONS } from '../utils/branches';
import { sanitizePhone, sanitizeSingleLine, sanitizeText } from '../utils/sanitize';

interface CustomerDashboardPageProps {
  onNavigate: (route: PageRoute, section?: string) => void;
  onSelectPackage?: (pkg: SolarPackage, duration?: number) => void;
}

type AccountSubView =
  | 'hub'
  | 'orders'
  | 'payments'
  | 'addresses'
  | 'notifications'
  | 'profile'
  | 'review';

type OrderHistoryFilter = 'in_progress' | 'completed' | 'cancelled';

const CUSTOMER_VIEW_STORAGE_KEY = 'offnot_customer_view_v1';
const CUSTOMER_HISTORY_SEG_STORAGE_KEY = 'offnot_customer_history_seg_v1';
const VALID_ACCOUNT_SUBVIEWS: AccountSubView[] = [
  'hub',
  'orders',
  'payments',
  'addresses',
  'notifications',
  'profile',
  'review',
];

function readInitialAccountView(): AccountSubView {
  try {
    const params = new URLSearchParams(window.location.search);
    const paramView = params.get('view') as AccountSubView | null;
    if (paramView && VALID_ACCOUNT_SUBVIEWS.includes(paramView)) return paramView;
    const saved = sessionStorage.getItem(CUSTOMER_VIEW_STORAGE_KEY) as AccountSubView | null;
    if (saved && VALID_ACCOUNT_SUBVIEWS.includes(saved)) return saved;
  } catch {
    // ignore storage/URL access errors
  }
  return 'hub';
}

function toPaymentEpochMs(val: unknown): number {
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

function readInitialHistorySegment(): OrderHistoryFilter {
  try {
    const saved = sessionStorage.getItem(CUSTOMER_HISTORY_SEG_STORAGE_KEY);
    if (saved === 'in_progress' || saved === 'completed' || saved === 'cancelled') {
      return saved;
    }
  } catch {
    // ignore
  }
  return 'in_progress';
}

export function CustomerDashboardPage({ onNavigate, onSelectPackage }: CustomerDashboardPageProps) {
  const {
    user,
    profile,
    profileId,
    authReady,
    supabaseSchemaReady,
    isStaff,
    isSuperAdmin,
    isInstaller,
    savedAddresses,
    logout,
    updateUserProfile,
    addSavedAddress,
    deleteSavedAddress,
  } = useAuth();
  const {
    specialPackages,
    customerOrders,
    customerPayments,
    customerRefunds,
    customerNotifications,
    storeSettings,
    gatewayConfig,
    logAndSendNotification,
  } = useStore();

  const [activeView, setActiveView] = useState<AccountSubView>(() => readInitialAccountView());
  const [historySegment, setHistorySegment] = useState<OrderHistoryFilter>(() =>
    readInitialHistorySegment()
  );
  const [orderSearch, setOrderSearch] = useState('');
  const [orderTypeFilter, setOrderTypeFilter] = useState<'all' | 'package_order' | 'product_order'>('all');
  const [showOrderFilters, setShowOrderFilters] = useState(false);

  useEffect(() => {
    try {
      sessionStorage.setItem(CUSTOMER_VIEW_STORAGE_KEY, activeView);
      const url = new URL(window.location.href);
      if (activeView === 'hub') {
        url.searchParams.delete('view');
      } else {
        url.searchParams.set('view', activeView);
      }
      window.history.replaceState({}, '', url.toString());
    } catch {
      // ignore URL/sessionStorage errors
    }
  }, [activeView]);

  useEffect(() => {
    try {
      sessionStorage.setItem(CUSTOMER_HISTORY_SEG_STORAGE_KEY, historySegment);
    } catch {
      // ignore
    }
  }, [historySegment]);

  const [selectedReceipt, setSelectedReceipt] = useState<PaymentRecord | null>(null);
  const [selectedOrderReceipt, setSelectedOrderReceipt] = useState<Order | null>(null);
  const [payOrderModal, setPayOrderModal] = useState<Order | null>(null);
  const [payAmountNgn, setPayAmountNgn] = useState<number>(0);
  const isBankTransferAllowed = Boolean(
    storeSettings.bankTransferEnabled ?? gatewayConfig.bankTransferEnabled
  );
  const [payMethod, setPayMethod] = useState<'paystack' | 'bank_transfer'>('paystack');
  const [transferRef, setTransferRef] = useState('');
  const [payBusy, setPayBusy] = useState(false);
  const [payMsg, setPayMsg] = useState('');

  const [refundOrderModal, setRefundOrderModal] = useState<Order | null>(null);
  const [refundReasonCategory, setRefundReasonCategory] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundBankName, setRefundBankName] = useState('');
  const [refundAccountNumber, setRefundAccountNumber] = useState('');
  const [refundAccountName, setRefundAccountName] = useState('');
  const [refundBusy, setRefundBusy] = useState(false);
  const [refundError, setRefundError] = useState('');

  const [confirmCancelOrderId, setConfirmCancelOrderId] = useState<string | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [orderActionMsg, setOrderActionMsg] = useState('');

  // Profile form state
  const [pName, setPName] = useState(profile?.displayName || user?.displayName || '');
  const [pPhone, setPPhone] = useState(profile?.phone || '');
  const [pAddress, setPAddress] = useState(profile?.defaultAddress || '');
  const [pCity, setPCity] = useState(profile?.defaultCity || 'Ibadan');
  const [pState, setPState] = useState(profile?.defaultState || 'Oyo State');
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const [profileError, setProfileError] = useState('');

  // Address form
  const [addrLabel, setAddrLabel] = useState('Home');
  const [addrRecipient, setAddrRecipient] = useState(profile?.displayName || '');
  const [addrPhone, setAddrPhone] = useState(profile?.phone || '');
  const [addrStreet, setAddrStreet] = useState('');
  const [addrCity, setAddrCity] = useState('Ibadan');
  const [addrState, setAddrState] = useState('Oyo State');
  const [addrBusy, setAddrBusy] = useState(false);
  const [addrError, setAddrError] = useState('');
  const [addrSuccess, setAddrSuccess] = useState('');

  // Review form
  const [revLocation, setRevLocation] = useState('Ibadan, Oyo State');
  const [revProduct, setRevProduct] = useState('OFFNOT 4KVA SOLAR PACKAGE');
  const [revRating, setRevRating] = useState(5);
  const [revQuote, setRevQuote] = useState('');
  const [revBusy, setRevBusy] = useState(false);
  const [revSubmitted, setRevSubmitted] = useState(false);
  const [revError, setRevError] = useState('');

  const [localReadIds, setLocalReadIds] = useState<Set<string>>(() => new Set());

  // Customer personal referral code & referred friends stats
  const [referralStats, setReferralStats] = useState<CustomerReferralPortalStats | null>(null);
  const [referralLoading, setReferralLoading] = useState(false);
  const [referralError, setReferralError] = useState('');
  const [copiedRefField, setCopiedRefField] = useState<'code' | 'link' | null>(null);

  useEffect(() => {
    if (!authReady || !user || isStaff) {
      setReferralStats(null);
      return;
    }
    let cancelled = false;
    const loadCustomerReferral = async () => {
      setReferralLoading(true);
      setReferralError('');
      try {
        const token = await user.getAccessToken();
        if (!token) return;
        const res = await fetch('/api/customer/my-referral-code', {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = (await res.json().catch(() => ({}))) as CustomerReferralPortalStats & {
          error?: string;
          message?: string;
        };
        if (cancelled) return;
        if (!res.ok) {
          setReferralError(data.message || 'Unable to load your referral code right now.');
          return;
        }
        setReferralStats({
          codeInfo: data.codeInfo,
          totalCount: Number(data.totalCount) || 0,
          monthCount: Number(data.monthCount) || 0,
          lastReferralAt: data.lastReferralAt ?? null,
          referrals: Array.isArray(data.referrals) ? data.referrals : [],
        });
      } catch {
        if (!cancelled) {
          setReferralError('Unable to reach referral service.');
        }
      } finally {
        if (!cancelled) setReferralLoading(false);
      }
    };
    void loadCustomerReferral();
    return () => {
      cancelled = true;
    };
  }, [authReady, user, isStaff, profileId]);

  const handleCopyCustomerReferral = async (text: string, field: 'code' | 'link') => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedRefField(field);
      window.setTimeout(() => {
        setCopiedRefField((prev) => (prev === field ? null : prev));
      }, 2200);
    } catch {
      // Ignore clipboard permission errors cleanly
    }
  };

  useEffect(() => {
    if (!user?.uid) {
      setLocalReadIds(new Set());
      return;
    }
    try {
      const saved = localStorage.getItem(`offnot_read_notifs_${user.uid}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          setLocalReadIds(new Set(parsed.filter((v): v is string => typeof v === 'string')));
          return;
        }
      }
    } catch {
      // ignore storage errors
    }
    setLocalReadIds(new Set());
  }, [user?.uid]);

  useEffect(() => {
    if (!profile) return;
    setPName((prev) => prev || profile.displayName || '');
    setPPhone((prev) => prev || profile.phone || '');
    setPAddress((prev) => prev || profile.defaultAddress || '');
    setPCity((prev) => prev || profile.defaultCity || 'Ibadan');
    setPState((prev) => prev || profile.defaultState || 'Oyo State');
    setAddrRecipient((prev) => prev || profile.displayName || '');
    setAddrPhone((prev) => prev || profile.phone || '');
  }, [profile]);

  const segmentedOrders = useMemo(() => {
    const inProgress: Order[] = [];
    const completed: Order[] = [];
    const cancelled: Order[] = [];

    for (const order of customerOrders) {
      if (['CANCELLED', 'REJECTED', 'REFUNDED', 'REFUND_REQUESTED'].includes(order.orderStatus)) {
        cancelled.push(order);
      } else if (order.orderStatus === 'COMPLETED') {
        completed.push(order);
      } else {
        inProgress.push(order);
      }
    }
    return { inProgress, completed, cancelled };
  }, [customerOrders]);

  const filteredSegmentOrders = useMemo(() => {
    const base =
      historySegment === 'in_progress'
        ? segmentedOrders.inProgress
        : historySegment === 'completed'
          ? segmentedOrders.completed
          : segmentedOrders.cancelled;
    const q = orderSearch.trim().toLowerCase();
    return base.filter((o) => {
      if (orderTypeFilter !== 'all' && o.orderType !== orderTypeFilter) return false;
      if (!q) return true;
      const itemsText = o.items?.map((i) => i.name).join(' ') || '';
      return (
        o.orderNumber.toLowerCase().includes(q) ||
        (o.packageName || '').toLowerCase().includes(q) ||
        itemsText.toLowerCase().includes(q)
      );
    });
  }, [segmentedOrders, historySegment, orderSearch, orderTypeFilter]);

  const unreadNotifications = useMemo(
    () => customerNotifications.filter((n) => n.isRead !== true && !localReadIds.has(n.id)),
    [customerNotifications, localReadIds]
  );

  const markAllNotificationsRead = async (items = unreadNotifications) => {
    if (items.length === 0) return;
    const nowIso = new Date().toISOString();
    setLocalReadIds((prev) => {
      const next = new Set(prev);
      for (const item of items) next.add(item.id);
      if (user?.uid) {
        try {
          localStorage.setItem(
            `offnot_read_notifs_${user.uid}`,
            JSON.stringify(Array.from(next).slice(-300))
          );
        } catch {
          // ignore storage quota errors
        }
      }
      return next;
    });
    if (supabase && supabaseSchemaReady && profileId) {
      try {
        const ids = items.map((i) => i.id);
        await supabase
          .from('notifications')
          .update({ is_read: true, read_at: nowIso })
          .in('id', ids)
          .eq('user_id', profileId);
        window.dispatchEvent(new CustomEvent('offnot-refresh-store'));
      } catch {
        // ignore read update failure
      }
    }
  };

  useEffect(() => {
    if (!user || activeView !== 'notifications') return;
    if (unreadNotifications.length === 0) return;
    void markAllNotificationsRead(unreadNotifications);
  }, [user, activeView, unreadNotifications]);

  if (!authReady) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 space-y-3">
          <div className="w-8 h-8 border-2 border-emerald-700 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">
            Restoring your OFFNOT ENERGY account session...
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 space-y-4">
          <User className="w-10 h-10 text-emerald-700 dark:text-emerald-400 mx-auto" />
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            Sign In to View My OFFNOT Account
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Track your orders, instalment balances, payment reminders, refund requests, and download
            verified receipts.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('auth')}
            className="w-full py-3 rounded-xl bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800 cursor-pointer"
          >
            Sign In / Register
          </button>
        </div>
      </div>
    );
  }

  const displayName = profile?.displayName || user.displayName || user.email?.split('@')[0] || 'OFFNOT User';
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('') || 'OE';

  const activeOrders = customerOrders.filter(
    (o) => o.orderStatus !== 'CANCELLED' && o.orderStatus !== 'REJECTED' && o.orderStatus !== 'REFUNDED'
  );
  const totalPaid = customerOrders.reduce((acc, o) => acc + (o.amountPaidNgn || 0), 0);
  const totalOutstanding = activeOrders.reduce((acc, o) => acc + (o.outstandingBalanceNgn || 0), 0);
  const nextDueOrder = activeOrders.find(
    (o) =>
      o.outstandingBalanceNgn > 0 &&
      o.approvalStatus !== 'PENDING_APPROVAL' &&
      o.orderStatus !== 'REFUND_REQUESTED'
  );

  const reminderWindowDays = storeSettings.reminderDaysBeforeDue ?? 3;
  const dueAlerts = activeOrders
    .filter(
      (o) =>
        o.outstandingBalanceNgn > 0 &&
        o.approvalStatus !== 'PENDING_APPROVAL' &&
        o.orderStatus !== 'REFUND_REQUESTED' &&
        Boolean(o.nextPaymentDueDate)
    )
    .map((o) => {
      const todayIso = new Date().toISOString().split('T')[0];
      const dueMs = new Date(`${o.nextPaymentDueDate}T00:00:00Z`).getTime();
      const todayMs = new Date(`${todayIso}T00:00:00Z`).getTime();
      const diffDays = Math.round((dueMs - todayMs) / (1000 * 60 * 60 * 24));
      return { order: o, diffDays };
    })
    .filter((entry) => entry.diffDays <= reminderWindowDays);

  const supportPhone = storeSettings.supportPhone || '07047053453';
  const supportWhatsApp = storeSettings.supportWhatsApp || supportPhone;
  const primaryBranch = storeSettings.branches?.[0];

  const handleSafeLogout = async () => {
    try {
      await logout();
    } catch {
      // ignore session transition errors on signout
    }
    onNavigate('home');
  };

  const openPayModal = (order: Order) => {
    setPayOrderModal(order);
    const nextPending = order.schedule?.find((s) => s.status === 'PENDING');
    setPayAmountNgn(
      nextPending ? Math.min(order.outstandingBalanceNgn, nextPending.amountNgn) : order.outstandingBalanceNgn
    );
    setPayMethod(
      gatewayConfig.paystackConfigured
        ? 'paystack'
        : isBankTransferAllowed
          ? 'bank_transfer'
          : 'paystack'
    );
    setTransferRef('');
    setPayMsg('');
  };

  const handleSubmitInstalmentPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payOrderModal) return;
    setPayMsg('');

    const roundedPayAmount = Math.round(payAmountNgn);
    if (roundedPayAmount <= 0 || roundedPayAmount > payOrderModal.outstandingBalanceNgn) {
      setPayMsg('Payment amount must be greater than ₦0 and not exceed the outstanding balance.');
      return;
    }

    const nextPendingIdx = payOrderModal.schedule?.findIndex((s) => s.status === 'PENDING') ?? 0;
    const instalmentNumber = nextPendingIdx >= 0 ? nextPendingIdx + 1 : 1;

    setPayBusy(true);
    try {
      const idToken = await user.getAccessToken();
      if (payMethod === 'paystack') {
        const res = await fetch('/api/payments/paystack/initialize', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            email: user.email,
            amountNgn: roundedPayAmount,
            orderId: payOrderModal.id,
            orderNumber: payOrderModal.orderNumber,
            instalmentNumber,
            callbackUrl: window.location.href,
          }),
        });
        const data = (await res.json()) as { authorizationUrl?: string; message?: string };
        if (!res.ok) {
          setPayMsg(
            data.message ||
              (isBankTransferAllowed
                ? 'Paystack Titan online checkout is currently unavailable. Please choose Direct Bank Transfer below.'
                : 'Paystack Titan online checkout is currently unavailable. Please contact Customer Support on 07047053453.')
          );
          setPayBusy(false);
          return;
        }
        if (data.authorizationUrl) {
          sessionStorage.setItem(
            'offnot_pending_paystack',
            JSON.stringify({
              orderId: payOrderModal.id,
              orderNumber: payOrderModal.orderNumber,
              amountNgn: roundedPayAmount,
              instalmentNumber,
            })
          );
          window.location.assign(data.authorizationUrl);
          return;
        }
      }

      if (!isBankTransferAllowed) {
        setPayMsg(
          'Direct Bank Transfer is currently disabled by OFFNOT ENERGY management. Please complete payment using Paystack Titan.'
        );
        setPayBusy(false);
        return;
      }

      const cleanTransferRef = sanitizeSingleLine(transferRef, 120);
      if (cleanTransferRef.length < 4) {
        setPayMsg('Enter your bank transfer reference or sender name for Accounts verification.');
        setPayBusy(false);
        return;
      }

      const transferRes = await fetch('/api/payments/bank-transfer/submit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          orderId: payOrderModal.id,
          amountNgn: roundedPayAmount,
          reference: cleanTransferRef,
          instalmentNumber,
        }),
      });
      const transferPayload = (await transferRes.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        receiptNumber?: string;
      };
      if (!transferRes.ok || !transferPayload.ok) {
        throw new Error(transferPayload.message || 'Unable to submit transfer reference.');
      }

      window.dispatchEvent(new CustomEvent('offnot-refresh-store'));
      setPayOrderModal(null);
      setOrderActionMsg(
        `Transfer proof for ${payOrderModal.orderNumber} submitted for verification (Receipt ${transferPayload.receiptNumber || cleanTransferRef}).`
      );
    } catch (err) {
      setPayMsg(err instanceof Error ? err.message : 'Unable to submit payment.');
    } finally {
      setPayBusy(false);
    }
  };

  const refundReasonOptions =
    storeSettings.refundReasons && storeSettings.refundReasons.length > 0
      ? storeSettings.refundReasons
      : DEFAULT_REFUND_REASONS;
  const refundPolicySummary = storeSettings.refundPolicySummary || DEFAULT_REFUND_POLICY_SUMMARY;

  const openRefundModal = (order: Order) => {
    setRefundOrderModal(order);
    setRefundReasonCategory(refundReasonOptions[0] || 'Customer changed mind before delivery');
    setRefundReason('');
    setRefundBankName('');
    setRefundAccountNumber('');
    setRefundAccountName(profile?.displayName || order.customerName || '');
    setRefundError('');
  };

  const handleSubmitRefundRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundOrderModal || !user || refundBusy) return;
    setRefundError('');

    const extraNotes = sanitizeText(refundReason, 700);
    const chosenCat = sanitizeSingleLine(refundReasonCategory, 200);
    const combinedReason =
      chosenCat === 'Other (specify below)'
        ? extraNotes
        : extraNotes
          ? `${chosenCat} — ${extraNotes}`
          : chosenCat;
    const cleanReason = sanitizeText(combinedReason, 1000);
    const cleanBank = sanitizeSingleLine(refundBankName, 120);
    const cleanAccNum = sanitizeSingleLine(refundAccountNumber, 30);
    const cleanAccName = sanitizeSingleLine(refundAccountName, 160);

    if (cleanReason.length < 5) {
      setRefundError('Please select a refund reason and provide details (at least 5 characters).');
      return;
    }
    if (cleanBank.length < 2) {
      setRefundError('Please enter your destination bank name.');
      return;
    }
    if (cleanAccNum.length < 5) {
      setRefundError('Please enter a valid bank account number.');
      return;
    }
    if (cleanAccName.length < 2) {
      setRefundError('Please enter the bank account holder name.');
      return;
    }

    const amountRequestedNgn = Math.round(refundOrderModal.amountPaidNgn || 0);
    if (amountRequestedNgn <= 0) {
      setRefundError('Only orders with verified payments can request a refund.');
      return;
    }

    const refundId = `ref_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const nowIso = new Date().toISOString();

    setRefundBusy(true);
    try {
      if (supabase && supabaseSchemaReady && profileId) {
        const { error: refErr } = await supabase.from('refund_requests').insert({
          id: refundId,
          order_id: refundOrderModal.id,
          order_number: refundOrderModal.orderNumber,
          user_id: profileId,
          customer_name: sanitizeSingleLine(
            profile?.displayName || refundOrderModal.customerName || 'Customer',
            120
          ),
          customer_email: sanitizeSingleLine(
            user.email || refundOrderModal.customerEmail,
            160
          ),
          customer_phone: sanitizePhone(
            refundOrderModal.customerPhone || profile?.phone || ''
          ).slice(0, 32),
          amount_requested_ngn: amountRequestedNgn,
          reason: cleanReason,
          bank_name: cleanBank,
          account_number: cleanAccNum,
          account_name: cleanAccName,
          status: 'REQUESTED',
        });
        if (refErr) throw new Error(refErr.message);

        const { error: ordErr } = await supabase
          .from('orders')
          .update({
            refund_status: 'REQUESTED',
            refund_amount_ngn: amountRequestedNgn,
            refund_requested_at: nowIso,
            refund_notes: cleanReason,
            order_status: 'REFUND_REQUESTED',
          })
          .eq('id', refundOrderModal.id)
          .eq('user_id', profileId);
        if (ordErr) throw new Error(ordErr.message);

        await logAndSendNotification({
          userId: user.uid,
          recipientEmail: user.email || refundOrderModal.customerEmail,
          recipientPhone: refundOrderModal.customerPhone,
          type: 'REFUND_REQUESTED',
          title: `Refund Request Submitted (${refundOrderModal.orderNumber})`,
          message: `Your refund request of ${formatNgn(amountRequestedNgn)} for order ${refundOrderModal.orderNumber} has been logged for Accounts & Management review. Refund bank: ${cleanBank} (${cleanAccNum}).`,
          orderId: refundOrderModal.id,
        });

        window.dispatchEvent(new CustomEvent('offnot-refresh-store'));
        setOrderActionMsg(
          `Refund request of ${formatNgn(amountRequestedNgn)} submitted for ${refundOrderModal.orderNumber}.`
        );
        setRefundOrderModal(null);
      } else {
        throw new Error(
          'Your account session is still syncing. Please refresh the page and try again.'
        );
      }
    } catch (err) {
      if (import.meta.env.DEV) {
        console.error('Refund submit error:', err);
      }
      setRefundError(err instanceof Error ? err.message : 'Unable to submit refund request.');
    } finally {
      setRefundBusy(false);
    }
  };

  const handleCancelOrder = async (order: Order) => {
    setOrderActionMsg('');
    const hasPaymentRecord = customerPayments.some(
      (p) => p.orderId === order.id && p.status !== 'FAILED'
    );
    if (
      (order.amountPaidNgn || 0) > 0 ||
      (order.paymentStatus && order.paymentStatus !== 'UNPAID') ||
      hasPaymentRecord
    ) {
      setConfirmCancelOrderId(null);
      setOrderActionMsg(
        `Order ${order.orderNumber} cannot be cancelled because a payment or transfer proof is already recorded. Use "Request Refund" instead.`
      );
      return;
    }

    setCancelBusy(true);
    try {
      if (supabase && supabaseSchemaReady && profileId) {
        const { error: cancelErr } = await supabase
          .from('orders')
          .update({ order_status: 'CANCELLED' })
          .eq('id', order.id)
          .eq('user_id', profileId);
        if (cancelErr) throw new Error(cancelErr.message);

        await supabase
          .from('delivery_records')
          .update({ status: 'CANCELLED' })
          .eq('order_id', order.id);

        window.dispatchEvent(new CustomEvent('offnot-refresh-store'));
        setConfirmCancelOrderId(null);
        setOrderActionMsg(`Order ${order.orderNumber} has been cancelled.`);
      } else {
        throw new Error(
          'Your account session is still syncing. Please refresh the page and try again.'
        );
      }
    } catch (err) {
      if (import.meta.env.DEV) {
        console.error('Order cancel error:', err);
      }
      setOrderActionMsg(err instanceof Error ? err.message : 'Unable to cancel order.');
    } finally {
      setCancelBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError('');
    setProfileSaved(false);
    const cleanName = sanitizeSingleLine(pName, 120);
    const cleanPhone = sanitizePhone(pPhone);
    if (!cleanName) {
      setProfileError('Full name cannot be empty.');
      return;
    }
    if (cleanPhone.replace(/\D/g, '').length < 10) {
      setProfileError('Please enter a valid WhatsApp / phone number (at least 10 digits).');
      return;
    }
    setProfileSaving(true);
    try {
      await updateUserProfile({
        displayName: cleanName,
        phone: cleanPhone,
        defaultAddress: sanitizeSingleLine(pAddress, 300),
        defaultCity: sanitizeSingleLine(pCity, 100),
        defaultState: sanitizeSingleLine(pState, 80),
      });
      setProfileSaved(true);
      setTimeout(() => setProfileSaved(false), 3000);
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setProfileSaving(false);
    }
  };

  const handleAddAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddrError('');
    setAddrSuccess('');
    const recipient = sanitizeSingleLine(addrRecipient || profile?.displayName || '', 120);
    const phone = sanitizePhone(addrPhone || profile?.phone || '');
    const street = sanitizeSingleLine(addrStreet, 300);
    const city = sanitizeSingleLine(addrCity, 100);
    const state = sanitizeSingleLine(addrState, 80);

    if (!recipient) {
      setAddrError('Recipient name is required.');
      return;
    }
    if (phone.length < 5) {
      setAddrError('Enter a valid phone number (at least 5 digits).');
      return;
    }
    if (street.length < 3) {
      setAddrError('Enter a valid street address (at least 3 characters).');
      return;
    }
    if (!city || !state) {
      setAddrError('City and state are required.');
      return;
    }

    setAddrBusy(true);
    try {
      await addSavedAddress({
        label: sanitizeSingleLine(addrLabel, 60) || 'Home',
        recipientName: recipient,
        phone,
        streetAddress: street,
        city,
        state,
      });
      setAddrStreet('');
      setAddrSuccess('Delivery address saved.');
      setTimeout(() => setAddrSuccess(''), 3000);
    } catch (err) {
      setAddrError(err instanceof Error ? err.message : 'Unable to save address.');
    } finally {
      setAddrBusy(false);
    }
  };

  const handleDeleteAddress = async (addressId: string) => {
    setAddrError('');
    try {
      await deleteSavedAddress(addressId);
      setAddrSuccess('Address deleted.');
      setTimeout(() => setAddrSuccess(''), 3000);
    } catch (err) {
      setAddrError(err instanceof Error ? err.message : 'Unable to delete address.');
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    setRevError('');
    setRevSubmitted(false);
    const cleanLocation = sanitizeSingleLine(revLocation, 120);
    const cleanProduct = sanitizeSingleLine(revProduct, 160);
    const cleanQuote = sanitizeText(revQuote, 1000);
    if (!cleanLocation || !cleanProduct) {
      setRevError('Please enter your location and the package or product purchased.');
      return;
    }
    if (cleanQuote.length < 5) {
      setRevError('Please write at least 5 characters for your review.');
      return;
    }
    const id = `rev_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    setRevBusy(true);
    try {
      if (supabase && supabaseSchemaReady && profileId) {
        const { error: revErr } = await supabase.from('reviews').insert({
          id,
          user_id: profileId,
          customer_name: sanitizeSingleLine(
            profile?.displayName || user.displayName || 'Verified Customer',
            120
          ),
          location: cleanLocation,
          package_or_product: cleanProduct,
          rating: revRating,
          quote: cleanQuote,
          is_published: false,
        });
        if (revErr) throw new Error(revErr.message);
        setRevSubmitted(true);
        setRevQuote('');
      } else {
        throw new Error(
          'Your account session is still syncing. Please refresh the page and try again.'
        );
      }
    } catch (err) {
      if (import.meta.env.DEV) {
        console.error('Review submit error:', err);
      }
      setRevError(err instanceof Error ? err.message : 'Unable to submit review.');
    } finally {
      setRevBusy(false);
    }
  };

  const SUBVIEW_TITLES: Record<Exclude<AccountSubView, 'hub'>, string> = {
    orders: 'My OFFNOT Orders & Instalments',
    payments: 'Payments, Receipts & Refunds',
    addresses: 'Delivery Address List',
    notifications: 'Payment Reminders & Notifications',
    profile: 'Edit Profile',
    review: 'Submit Verified Review',
  };

  return (
    <div className="bg-slate-50/70 dark:bg-slate-950 min-h-screen pb-16">
      {activeView === 'hub' ? (
        /* ======================== ACCOUNT HUB VIEW (Screenshots 2 & 6) ======================== */
        <div>
          {/* Top Emerald Branded Header Frame */}
          <div className="bg-emerald-700 dark:bg-emerald-900 pt-5 pb-16 px-3 sm:px-6 lg:px-8">
            <div className="max-w-4xl mx-auto flex items-center justify-between gap-3">
              <h1 className="text-lg sm:text-xl font-extrabold text-white">
                My OFFNOT Account
              </h1>
              <div className="flex items-center gap-2">
                {isStaff && (
                  <button
                    type="button"
                    onClick={() => onNavigate('admin')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-bold cursor-pointer"
                  >
                    <Shield className="w-3.5 h-3.5 text-amber-300" />
                    {isSuperAdmin ? 'Admin Portal' : 'Staff Portal'}
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="max-w-4xl mx-auto px-3 sm:px-6 lg:px-8 -mt-11 space-y-4">
            {/* Floating Customer Profile Summary Card */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-sm flex items-center justify-between gap-3">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-emerald-700 text-white font-extrabold text-lg sm:text-xl flex items-center justify-center shrink-0">
                  {initials}
                </div>
                <div className="min-w-0">
                  <p className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white truncate">
                    {displayName}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{user.email}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="font-bold text-emerald-700 dark:text-emerald-400">
                      {isInstaller ? 'Installer / Dealer Tier' : 'Enduser Account'}
                    </span>
                    {profile?.phone && (
                      <span className="text-slate-500 dark:text-slate-400 font-mono-num">
                        · {profile.phone}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setActiveView('notifications')}
                aria-label="Notifications"
                className="relative min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer shrink-0"
              >
                <Bell className="w-5 h-5 text-slate-700 dark:text-slate-200" />
                {unreadNotifications.length > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-orange-600 text-white text-[10px] font-extrabold flex items-center justify-center font-mono-num">
                    {unreadNotifications.length > 99 ? '99+' : unreadNotifications.length}
                  </span>
                )}
              </button>
            </div>

            {/* Two Real Summary Stat Cards (matches 2-card bar in Screenshot 6) */}
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setActiveView('payments')}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 text-left hover:border-emerald-600/50 transition-colors shadow-2xs cursor-pointer"
              >
                <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Total Verified Paid
                </p>
                <p className="text-base sm:text-xl font-extrabold text-emerald-700 dark:text-emerald-400 font-mono-num mt-0.5 truncate">
                  {formatNgn(totalPaid)}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {customerPayments.length} payment receipt{customerPayments.length === 1 ? '' : 's'}
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setHistorySegment('in_progress');
                  setActiveView('orders');
                }}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 text-left hover:border-orange-500/50 transition-colors shadow-2xs cursor-pointer"
              >
                <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Outstanding Balance
                </p>
                <p className="text-base sm:text-xl font-extrabold text-orange-600 dark:text-orange-400 font-mono-num mt-0.5 truncate">
                  {formatNgn(totalOutstanding)}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate font-mono-num">
                  {nextDueOrder?.nextPaymentDueDate
                    ? `Next due: ${nextDueOrder.nextPaymentDueDate}`
                    : 'All balances cleared'}
                </p>
              </button>
            </div>

            {!supabaseSchemaReady && (
              <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/35 px-4 py-3 text-xs text-amber-950 dark:text-amber-200 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">Account Sync Pending</p>
                  <p className="mt-0.5 text-amber-900/90 dark:text-amber-200/90">
                    Your account is signed in, and store records are finishing synchronization.
                    Refresh shortly if recent updates do not appear yet.
                  </p>
                </div>
              </div>
            )}

            {/* Upcoming / Overdue Payment Alert Cards */}
            {dueAlerts.length > 0 && (
              <div className="space-y-2.5">
                {dueAlerts.map(({ order, diffDays }) => {
                  const nextPending = order.schedule?.find((s) => s.status === 'PENDING');
                  const dueAmt = nextPending
                    ? Math.min(order.outstandingBalanceNgn, nextPending.amountNgn)
                    : order.outstandingBalanceNgn;
                  const isOverdue = diffDays < 0;
                  return (
                    <div
                      key={`alert-${order.id}`}
                      className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        isOverdue
                          ? 'border-red-300 dark:border-red-800 bg-red-50/90 dark:bg-red-950/35'
                          : 'border-amber-300 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/35'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 text-xs">
                        <Clock
                          className={`w-4 h-4 shrink-0 mt-0.5 ${
                            isOverdue
                              ? 'text-red-700 dark:text-red-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        />
                        <div>
                          <p
                            className={`font-bold ${
                              isOverdue
                                ? 'text-red-900 dark:text-red-200'
                                : 'text-amber-950 dark:text-amber-200'
                            }`}
                          >
                            {isOverdue
                              ? `Instalment Overdue (${Math.abs(diffDays)}d) · ${order.orderNumber}`
                              : diffDays === 0
                                ? `Instalment Due Today · ${order.orderNumber}`
                                : `Payment Due in ${diffDays} Day${diffDays > 1 ? 's' : ''} · ${order.orderNumber}`}
                          </p>
                          <p className="text-slate-700 dark:text-slate-300 mt-0.5 font-mono-num">
                            Milestone: <strong>{formatNgn(dueAmt)}</strong> · Outstanding:{' '}
                            {formatNgn(order.outstandingBalanceNgn)}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => openPayModal(order)}
                          className="px-3.5 py-2 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 cursor-pointer"
                        >
                          Pay / Part-Pay
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Private Special Solar Packages Prepared for Customer */}
            {specialPackages.length > 0 && (
              <div className="rounded-2xl border-2 border-orange-300 dark:border-orange-800 bg-orange-50/75 dark:bg-orange-950/30 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-extrabold uppercase tracking-wider text-orange-700 dark:text-orange-400">
                      Special Solar Offer For Your Account
                    </p>
                    <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
                      Custom Package Prepared For You
                    </h2>
                  </div>
                </div>
                <div className="space-y-2.5">
                  {specialPackages.map((sp) => (
                    <div
                      key={sp.id}
                      className="rounded-xl border border-orange-200 dark:border-orange-800/80 bg-white dark:bg-slate-900 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-orange-600 text-white">
                            {sp.capacityKva} Special Package
                          </span>
                          <span className="text-sm font-extrabold font-mono-num text-emerald-800 dark:text-emerald-400">
                            {formatNgn(sp.priceNgn)}
                          </span>
                        </div>
                        <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {sp.name}
                        </p>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300">
                          {sp.inverterCapacity} · {sp.batteryCapacity} · {sp.panelQuantity} ×{' '}
                          {sp.panelWattage}
                        </p>
                        {sp.specialNote && (
                          <p className="text-[11px] text-orange-900 dark:text-orange-200 bg-orange-50 dark:bg-orange-950/40 rounded-lg px-2.5 py-1.5">
                            {sp.specialNote}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (onSelectPackage) {
                            onSelectPackage(sp, sp.allowedDurations?.[0] || 1);
                          } else {
                            onNavigate('packages');
                          }
                        }}
                        className="px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shrink-0 cursor-pointer"
                      >
                        View &amp; Order Package
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Customer Personal Referral Code & Referred Friends Card */}
            {!isStaff && (
              <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900/70 bg-gradient-to-br from-emerald-50/90 via-white to-slate-50 dark:from-emerald-950/35 dark:via-slate-900 dark:to-slate-900 p-4 sm:p-5 space-y-3.5 shadow-2xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-emerald-700 text-white flex items-center justify-center shrink-0">
                      <Share2 className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                        Your Referral Code
                      </p>
                      <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
                        Refer Friends to OFFNOT ENERGY
                      </h2>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                        Share your permanent code or invite link so friends and installers register under your referral.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <div className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-center">
                      <p className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">Total Referred</p>
                      <p className="text-sm font-extrabold font-mono-num text-emerald-700 dark:text-emerald-400">
                        {referralStats?.totalCount ?? 0}
                      </p>
                    </div>
                    <div className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-center">
                      <p className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">This Month</p>
                      <p className="text-sm font-extrabold font-mono-num text-slate-900 dark:text-white">
                        {referralStats?.monthCount ?? 0}
                      </p>
                    </div>
                  </div>
                </div>

                {referralLoading && !referralStats ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">Loading your referral code…</p>
                ) : referralStats?.codeInfo?.referralCode ? (
                  <div className="space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-white dark:bg-slate-950 p-3">
                      <div className="min-w-0">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          Personal Referral Code
                        </p>
                        <p className="text-base sm:text-lg font-extrabold font-mono-num tracking-wider text-emerald-800 dark:text-emerald-300 select-all">
                          {referralStats.codeInfo.referralCode}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyCustomerReferral(
                              referralStats.codeInfo.referralCode,
                              'code'
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer"
                        >
                          {copiedRefField === 'code' ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              Copied Code
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              Copy Code
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyCustomerReferral(
                              referralStats.codeInfo.shareUrl ||
                                `${window.location.origin}/?ref=${encodeURIComponent(
                                  referralStats.codeInfo.referralCode
                                )}`,
                              'link'
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-700/40 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 text-xs font-bold cursor-pointer"
                        >
                          {copiedRefField === 'link' ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              Link Copied
                            </>
                          ) : (
                            <>
                              <Link2 className="w-3.5 h-3.5" />
                              Copy Invite Link
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    {referralStats.referrals.length > 0 && (
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-3 space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5">
                            <Users className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                            People You Referred
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            Showing latest {Math.min(5, referralStats.referrals.length)} of{' '}
                            {referralStats.referrals.length}
                          </span>
                        </div>
                        <div className="divide-y divide-slate-100 dark:divide-slate-800">
                          {referralStats.referrals.slice(0, 5).map((entry) => (
                            <div
                              key={entry.id}
                              className="py-1.5 flex items-center justify-between gap-2 text-xs"
                            >
                              <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                                {entry.customerName}
                              </span>
                              <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                                {entry.waitlistStatus === 'ACTIVE' ? 'Active' : 'Waitlist'}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : referralError ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">{referralError}</p>
                ) : null}
              </div>
            )}

            {/* Stacked Account Navigation Menu List (matches Screenshots 2 & 6) */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden shadow-2xs">
              {[
                {
                  id: 'orders',
                  title: 'Order History & Instalments',
                  subtitle: `${segmentedOrders.inProgress.length} in progress · ${segmentedOrders.completed.length} completed`,
                  Icon: Package,
                  onClick: () => setActiveView('orders'),
                },
                {
                  id: 'payments',
                  title: 'Payments, Receipts & Refunds',
                  subtitle: `${customerPayments.length} receipts · ${customerRefunds.length} refund requests`,
                  Icon: CreditCard,
                  onClick: () => setActiveView('payments'),
                },
                {
                  id: 'addresses',
                  title: 'Delivery Address List',
                  subtitle: `Manage delivery addresses (${savedAddresses.length})`,
                  Icon: MapPin,
                  onClick: () => setActiveView('addresses'),
                },
                {
                  id: 'notifications',
                  title: 'Payment Reminders & Notifications',
                  subtitle:
                    unreadNotifications.length > 0
                      ? `${unreadNotifications.length} unread alert${unreadNotifications.length === 1 ? '' : 's'}`
                      : customerNotifications.length > 0
                        ? `All caught up · ${customerNotifications.length} viewed`
                        : 'No alert messages yet',
                  Icon: Bell,
                  onClick: () => setActiveView('notifications'),
                },
                {
                  id: 'profile',
                  title: 'Edit Profile',
                  subtitle: 'Update name, WhatsApp number & location',
                  Icon: User,
                  onClick: () => setActiveView('profile'),
                },
                {
                  id: 'how',
                  title: 'How OFFNOT ENERGY Works',
                  subtitle: 'Weekly/monthly plans (up to 1 year) & pay-before-delivery policy',
                  Icon: BookOpen,
                  onClick: () => onNavigate('how-it-works'),
                },
                {
                  id: 'policies',
                  title: 'Policies, Warranty & Returns',
                  subtitle: 'Review instalment terms, returns & privacy policy',
                  Icon: HelpCircle,
                  onClick: () => onNavigate('policies', 'instalment'),
                },
                {
                  id: 'review',
                  title: 'Submit Verified Review',
                  subtitle: 'Share your OFFNOT ENERGY experience',
                  Icon: Star,
                  onClick: () => setActiveView('review'),
                },
              ].map(({ id, title, subtitle, Icon, onClick }) => (
                <button
                  key={id}
                  type="button"
                  onClick={onClick}
                  className="w-full px-4 sm:px-5 py-3.5 sm:py-4 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-9 h-9 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                        {title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {subtitle}
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                </button>
              ))}

              <button
                type="button"
                onClick={handleSafeLogout}
                className="w-full px-4 sm:px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-red-50/60 dark:hover:bg-red-950/20 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3.5">
                  <div className="w-9 h-9 rounded-full bg-orange-50 dark:bg-orange-950/40 text-orange-600 dark:text-orange-400 flex items-center justify-center shrink-0">
                    <LogOut className="w-4 h-4" />
                  </div>
                  <span className="text-sm font-bold text-slate-900 dark:text-white">Sign Out</span>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>
            </div>

            {/* Bottom Contact Support & Branches Card (matches Screenshot 2) */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 text-center space-y-4 shadow-2xs">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Contact OFFNOT ENERGY Support
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Choose your preferred support channel below.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 max-w-md mx-auto">
                <a
                  href={`tel:${supportPhone}`}
                  className="inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Phone className="w-4 h-4 text-orange-600 dark:text-orange-400" />
                  Call Support
                </a>
                <a
                  href={buildWhatsAppLink(
                    `Hello OFFNOT ENERGY, I need help with my account (${user.email}).`,
                    supportWhatsApp
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 text-xs sm:text-sm font-bold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50"
                >
                  <MessageCircle className="w-4 h-4" />
                  WhatsApp Chat
                </a>
              </div>

              {primaryBranch && (
                <div className="pt-2 space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Visit our pickup and customer enquiry office:
                  </p>
                  <MapPin className="w-4 h-4 text-orange-600 dark:text-orange-400 mx-auto" />
                  <p className="font-bold text-slate-900 dark:text-white">{primaryBranch.name}</p>
                  <p className="max-w-sm mx-auto">{primaryBranch.address}</p>
                  <button
                    type="button"
                    onClick={() => onNavigate('contact')}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-orange-600 dark:text-orange-400 hover:underline pt-1 cursor-pointer"
                  >
                    See all branch locations →
                  </button>
                </div>
              )}

              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col items-center gap-2">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Follow OFFNOT ENERGY for updates
                </p>
                <SocialLinks variant="icons" />
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* ======================== SUB-VIEWS (Orders History / Payments / Addresses / etc.) ======================== */
        <div>
          {/* Sub-view Top Back Bar */}
          <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 sticky top-14 sm:top-16 z-30">
            <div className="max-w-5xl mx-auto px-3 sm:px-6 lg:px-8 h-12 sm:h-14 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => setActiveView('hub')}
                  className="min-h-[40px] min-w-[40px] -ml-2 px-2 rounded-lg inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                  aria-label="Back to Account"
                >
                  <ArrowLeft className="w-5 h-5" />
                  <span className="hidden sm:inline text-xs font-bold">Account</span>
                </button>
                <h1 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                  {SUBVIEW_TITLES[activeView]}
                </h1>
              </div>
            </div>
          </div>

          <div className="max-w-5xl mx-auto px-3 sm:px-6 lg:px-8 py-5 sm:py-8 space-y-5">
            {orderActionMsg && (
              <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 px-4 py-3 text-xs sm:text-sm font-medium text-emerald-900 dark:text-emerald-200">
                {orderActionMsg}
              </div>
            )}

            {/* ---------------- ORDER HISTORY SEGMENTED VIEW (Screenshot 9) ---------------- */}
            {activeView === 'orders' && (
              <div className="space-y-4">
                {/* 3 Segmented Tabs */}
                <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-1">
                  {(
                    [
                      {
                        id: 'in_progress',
                        label: 'In Progress',
                        count: segmentedOrders.inProgress.length,
                      },
                      {
                        id: 'completed',
                        label: 'Completed',
                        count: segmentedOrders.completed.length,
                      },
                      {
                        id: 'cancelled',
                        label: 'Cancelled',
                        count: segmentedOrders.cancelled.length,
                      },
                    ] as const
                  ).map((seg) => {
                    const active = historySegment === seg.id;
                    return (
                      <button
                        key={seg.id}
                        type="button"
                        onClick={() => setHistorySegment(seg.id)}
                        className={`py-2 px-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                          active
                            ? 'bg-emerald-700 text-white'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span className="truncate">{seg.label}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono-num ${
                            active
                              ? 'bg-white text-emerald-800'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {seg.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Search & Type Filter */}
                <div className="flex items-center gap-2.5">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={orderSearch}
                      onChange={(e) => setOrderSearch(e.target.value)}
                      placeholder="Search your orders and payments..."
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowOrderFilters((p) => !p)}
                    aria-label="Filter order type"
                    className={`min-h-[42px] min-w-[42px] rounded-xl border flex items-center justify-center cursor-pointer ${
                      showOrderFilters || orderTypeFilter !== 'all'
                        ? 'border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <SlidersHorizontal className="w-4 h-4" />
                  </button>
                </div>

                {showOrderFilters && (
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        { id: 'all', label: 'All Orders' },
                        { id: 'package_order', label: 'Solar Packages' },
                        { id: 'product_order', label: 'Individual Products' },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setOrderTypeFilter(f.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                          orderTypeFilter === f.id
                            ? 'border-emerald-700 bg-emerald-700 text-white'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                )}

                {/* Orders List / Empty State */}
                {filteredSegmentOrders.length === 0 ? (
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-16 px-6 text-center space-y-3">
                    <Package className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
                    <p className="text-sm sm:text-base font-bold text-slate-800 dark:text-slate-100">
                      {historySegment === 'in_progress'
                        ? 'You have no ongoing instalments or pending orders'
                        : historySegment === 'completed'
                          ? 'No completed orders yet'
                          : 'No cancelled or refunded orders'}
                    </p>
                    <div className="flex flex-wrap justify-center gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => onNavigate('packages')}
                        className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                      >
                        Explore Solar Packages
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate('shop')}
                        className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold cursor-pointer"
                      >
                        Shop Products
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {filteredSegmentOrders.map((order) => {
                      const progress =
                        order.totalAmountNgn > 0
                          ? Math.min(
                              100,
                              Math.round((order.amountPaidNgn / order.totalAmountNgn) * 100)
                            )
                          : 0;
                      const canPayNow =
                        order.outstandingBalanceNgn > 0 &&
                        order.approvalStatus !== 'PENDING_APPROVAL' &&
                        order.approvalStatus !== 'REJECTED' &&
                        order.orderStatus !== 'CANCELLED' &&
                        order.orderStatus !== 'REFUNDED' &&
                        order.orderStatus !== 'REFUND_REQUESTED';
                      const thisOrderPayments = customerPayments
                        .filter((p) => p.orderId === order.id)
                        .slice()
                        .sort((a, b) => toPaymentEpochMs(a.createdAt) - toPaymentEpochMs(b.createdAt));
                      const hasRecordedPaymentOrProof =
                        (order.amountPaidNgn || 0) > 0 ||
                        (order.paymentStatus && order.paymentStatus !== 'UNPAID') ||
                        thisOrderPayments.some((p) => p.status !== 'FAILED');
                      const canCancelOrder =
                        (order.orderStatus === 'PENDING_APPROVAL' ||
                          order.orderStatus === 'AWAITING_PAYMENT') &&
                        !hasRecordedPaymentOrProof;
                      const canRequestRefund =
                        (order.amountPaidNgn || 0) > 0 &&
                        !['CANCELLED', 'REJECTED', 'REFUNDED', 'REFUND_REQUESTED'].includes(
                          order.orderStatus
                        ) &&
                        (!order.refundStatus ||
                          order.refundStatus === 'NONE' ||
                          order.refundStatus === 'DECLINED');

                      const originalPrice =
                        order.originalProductPriceNgn ?? order.subtotalNgn ?? order.totalAmountNgn;
                      const approvedPct = order.approvedServiceChargePercent ?? 0;
                      const serviceCharge =
                        order.serviceChargeNgn ?? order.instalmentSurchargeNgn ?? 0;
                      const scheduleTotalCount =
                        order.schedule?.length ||
                        order.durationCount ||
                        (order.paymentPlan === 'full' ? 1 : order.durationMonths || 1);
                      const completedInstalments = order.schedule
                        ? order.schedule.filter((s) => s.status === 'PAID').length
                        : order.outstandingBalanceNgn === 0
                          ? scheduleTotalCount
                          : 0;
                      const remainingInstalments = Math.max(
                        0,
                        scheduleTotalCount - completedInstalments
                      );

                      return (
                        <div
                          key={order.id}
                          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-4"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3.5">
                            <div className="min-w-0">
                              <p className="text-xs font-mono-num text-slate-500 dark:text-slate-400">
                                Order #{order.orderNumber} ·{' '}
                                {order.orderType === 'package_order'
                                  ? 'Solar Package'
                                  : 'Individual Products'}
                              </p>
                              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white mt-0.5 break-words">
                                {order.packageName ||
                                  order.items?.map((i) => `${i.name} (×${i.quantity})`).join(', ')}
                              </h2>
                              {order.fulfilmentType === 'BRANCH_PICKUP' ? (
                                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 break-words">
                                  <strong>Branch Pickup:</strong>{' '}
                                  {order.collectionBranchName || order.deliveryBranch || 'OFFNOT ENERGY Branch'}
                                  {order.collectionBranchAddress ? ` · ${order.collectionBranchAddress}` : ''}
                                  {order.collectionBranchPhone ? ` · Tel: ${order.collectionBranchPhone}` : ''}
                                </p>
                              ) : (
                                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 break-words">
                                  Delivery Address: {order.deliveryAddress}
                                </p>
                              )}
                            </div>

                            <div className="flex flex-wrap sm:flex-col items-start sm:items-end gap-1.5 shrink-0">
                              <span
                                className={`inline-block text-[11px] font-bold px-2.5 py-1 rounded-md ${
                                  order.orderStatus === 'COMPLETED' ||
                                  order.orderStatus === 'FULLY_PAID_AWAITING_DELIVERY'
                                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                                    : order.orderStatus === 'REJECTED' ||
                                        order.orderStatus === 'CANCELLED' ||
                                        order.orderStatus === 'REFUNDED'
                                      ? 'bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300'
                                      : order.orderStatus === 'REFUND_REQUESTED'
                                        ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300'
                                        : 'bg-orange-50 dark:bg-orange-950/60 text-orange-800 dark:text-orange-300'
                                }`}
                              >
                                {formatOrderStatusLabel(order.orderStatus)}
                              </span>
                              {order.refundStatus && order.refundStatus !== 'NONE' && (
                                <span className="text-[11px] font-bold text-rose-700 dark:text-rose-400">
                                  Refund: {order.refundStatus}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                            <div>
                              <p className="text-slate-500 dark:text-slate-400">
                                Original Product Price
                              </p>
                              <p className="text-sm font-bold font-mono-num text-slate-900 dark:text-white">
                                {formatNgn(originalPrice)}
                              </p>
                            </div>
                            <div>
                              <p className="text-slate-500 dark:text-slate-400">
                                Service Charge ({approvedPct}%)
                              </p>
                              <p className="text-sm font-bold font-mono-num text-orange-600 dark:text-orange-400">
                                +{formatNgn(serviceCharge)}
                              </p>
                            </div>
                            <div>
                              <p className="text-slate-500 dark:text-slate-400">Total Repayment</p>
                              <p className="text-sm font-bold font-mono-num text-slate-900 dark:text-white">
                                {formatNgn(order.totalAmountNgn)}
                              </p>
                            </div>
                            <div>
                              <p className="text-slate-500 dark:text-slate-400">Payment Plan</p>
                              <p className="text-sm font-bold text-slate-900 dark:text-white">
                                {formatOrderPlanLabel(order)}
                              </p>
                            </div>
                            <div>
                              <p className="text-slate-500 dark:text-slate-400">Amount Paid</p>
                              <p className="text-sm font-bold font-mono-num text-emerald-700 dark:text-emerald-400">
                                {formatNgn(order.amountPaidNgn)}
                              </p>
                            </div>
                            <div>
                              <p className="text-slate-500 dark:text-slate-400">
                                Remaining Balance
                              </p>
                              <p className="text-sm font-bold font-mono-num text-orange-600 dark:text-orange-400">
                                {formatNgn(order.outstandingBalanceNgn)}
                              </p>
                            </div>
                            <div>
                              <p className="text-slate-500 dark:text-slate-400">Instalments</p>
                              <p className="text-sm font-bold font-mono-num text-slate-900 dark:text-white">
                                {completedInstalments}/{scheduleTotalCount} paid ·{' '}
                                {remainingInstalments} left
                              </p>
                            </div>
                            <div>
                              <p className="text-slate-500 dark:text-slate-400">Next Due Date</p>
                              <p className="text-sm font-bold font-mono-num text-slate-900 dark:text-white">
                                {order.outstandingBalanceNgn > 0
                                  ? order.nextPaymentDueDate || 'Scheduled'
                                  : 'Settled'}
                              </p>
                            </div>
                          </div>

                          <div>
                            <div className="flex justify-between text-xs text-slate-600 dark:text-slate-400 mb-1">
                              <span>Payment Progress</span>
                              <span className="font-mono-num font-bold">{progress}%</span>
                            </div>
                            <div className="w-full h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-emerald-700 transition-all"
                                style={{ width: `${progress}%` }}
                              />
                            </div>
                          </div>

                          {order.refundStatus && order.refundStatus !== 'NONE' && (
                            <div className="rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 p-3 flex items-start gap-2.5 text-xs text-rose-950 dark:text-rose-200">
                              <RotateCcw className="w-4 h-4 text-rose-700 dark:text-rose-400 shrink-0 mt-0.5" />
                              <div>
                                <p className="font-bold">
                                  Refund Status: {order.refundStatus}
                                  {order.refundAmountNgn ? ` · ${formatNgn(order.refundAmountNgn)}` : ''}
                                </p>
                                {order.refundNotes && <p>{order.refundNotes}</p>}
                              </div>
                            </div>
                          )}

                          {order.outstandingBalanceNgn > 0 &&
                            !order.overrideApplied &&
                            order.orderStatus !== 'REFUNDED' &&
                            order.orderStatus !== 'REFUND_REQUESTED' && (
                              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 p-3 flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300">
                                <Lock className="w-4 h-4 text-orange-600 dark:text-orange-400 shrink-0 mt-0.5" />
                                <span>
                                  <strong>AWAITING FULL PAYMENT:</strong> {STRICT_RELEASE_POLICY_COPY}{' '}
                                  Remaining balance:{' '}
                                  <span className="font-mono-num font-bold">
                                    {formatNgn(order.outstandingBalanceNgn)}
                                  </span>
                                  .
                                </span>
                              </div>
                            )}

                          {order.outstandingBalanceNgn === 0 &&
                            order.orderStatus === 'FULLY_PAID_AWAITING_DELIVERY' && (
                              <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-3 flex items-start gap-2.5 text-xs text-emerald-950 dark:text-emerald-200">
                                <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                                <span>
                                  <strong>PAYMENT COMPLETED — READY FOR FULFILMENT:</strong> Full
                                  payment has been verified. Our logistics and engineering team will
                                  contact you shortly to schedule delivery/installation.
                                </span>
                              </div>
                            )}

                          {(order.deliveryScheduledDate ||
                            (order.requiresInstallation && order.installationScheduledDate)) && (
                            <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-3 flex items-center gap-2 text-xs text-emerald-950 dark:text-emerald-200">
                              <Calendar className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                              <span>
                                <strong>Scheduled:</strong>{' '}
                                {order.fulfilmentType === 'BRANCH_PICKUP' ? 'Collection' : 'Delivery'}{' '}
                                <span className="font-mono-num">
                                  {order.deliveryScheduledDate || 'TBD'}
                                </span>
                                {(order.requiresInstallation ?? order.orderType === 'package_order') && (
                                  <>
                                    {' · '}Install{' '}
                                    <span className="font-mono-num">
                                      {order.installationScheduledDate || 'TBD'}
                                    </span>
                                  </>
                                )}
                              </span>
                            </div>
                          )}

                          {order.schedule && order.schedule.length > 0 && (
                            <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-56 overflow-y-auto">
                              {order.schedule.map((s) => (
                                <div
                                  key={s.instalmentNumber}
                                  className="px-3.5 py-2.5 flex items-center justify-between gap-2"
                                >
                                  <div>
                                    <span className="font-semibold text-slate-900 dark:text-white">
                                      {s.label}
                                    </span>
                                    <span className="text-slate-500 dark:text-slate-400 ml-2 font-mono-num">
                                      Due {s.dueDate}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-3">
                                    <span className="font-bold font-mono-num text-slate-900 dark:text-white">
                                      {formatNgn(s.amountNgn)}
                                    </span>
                                    <span
                                      className={`font-bold ${
                                        s.status === 'PAID'
                                          ? 'text-emerald-700 dark:text-emerald-400'
                                          : 'text-orange-700 dark:text-orange-400'
                                      }`}
                                    >
                                      {s.status}
                                    </span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}

                          {thisOrderPayments.length > 0 && (
                            <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-900/70 bg-emerald-50/40 dark:bg-emerald-950/20 p-3.5 space-y-2">
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="font-bold text-emerald-900 dark:text-emerald-300 flex items-center gap-1.5">
                                  <FileText className="w-3.5 h-3.5" />
                                  Payment &amp; Gateway Audit Ledger ({thisOrderPayments.length})
                                </span>
                                <span className="text-[11px] font-mono-num text-slate-600 dark:text-slate-400">
                                  Total Verified: {formatNgn(order.amountPaidNgn)}
                                </span>
                              </div>
                              <div className="divide-y divide-emerald-100 dark:divide-emerald-900/50 text-xs">
                                {thisOrderPayments.map((pay) => (
                                  <div
                                    key={pay.id}
                                    className="py-2 flex flex-wrap items-center justify-between gap-2"
                                  >
                                    <div className="min-w-0">
                                      <p className="font-mono-num font-bold text-slate-900 dark:text-white">
                                        {pay.receiptNumber} · {formatNgn(pay.amountNgn)}
                                      </p>
                                      <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num truncate">
                                        Ref: {pay.reference} · {pay.method.replace('_', ' ').toUpperCase()}
                                      </p>
                                    </div>
                                    <div className="flex items-center gap-2 shrink-0">
                                      <span
                                        className={`text-[11px] font-bold ${
                                          pay.status === 'VERIFIED'
                                            ? 'text-emerald-700 dark:text-emerald-400'
                                            : pay.status === 'PENDING_VERIFICATION'
                                              ? 'text-amber-700 dark:text-amber-400'
                                              : 'text-red-700 dark:text-red-400'
                                        }`}
                                      >
                                        {pay.status === 'FAILED' ? 'FAILED ATTEMPT' : pay.status}
                                      </span>
                                      {pay.status !== 'FAILED' && (
                                        <button
                                          type="button"
                                          onClick={() => setSelectedReceipt(pay)}
                                          className="px-2.5 py-1 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 text-emerald-800 dark:text-emerald-300 text-[11px] font-bold hover:bg-emerald-50 dark:hover:bg-emerald-950/60 cursor-pointer"
                                        >
                                          Official Receipt
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-2.5 pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                const verifiedPay = thisOrderPayments.find(
                                  (p) => p.status === 'VERIFIED'
                                );
                                const fallbackPay =
                                  thisOrderPayments.find((p) => p.status !== 'FAILED') || null;
                                setSelectedReceipt(verifiedPay || fallbackPay);
                                setSelectedOrderReceipt(order);
                              }}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 text-xs font-bold hover:bg-emerald-100 dark:hover:bg-emerald-950/70 cursor-pointer"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              Official Receipt / PDF
                            </button>
                            {canPayNow && (
                              <button
                                type="button"
                                onClick={() => openPayModal(order)}
                                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 cursor-pointer"
                              >
                                <CreditCard className="w-4 h-4" />
                                {order.paymentPlan === 'instalment'
                                  ? 'Pay / Part-Pay Instalment'
                                  : 'Complete Payment'}
                              </button>
                            )}
                            {canRequestRefund && (
                              <button
                                type="button"
                                onClick={() => openRefundModal(order)}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-400 text-xs font-bold hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                Request Refund
                              </button>
                            )}
                            {canCancelOrder ? (
                              confirmCancelOrderId === order.id ? (
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={cancelBusy}
                                    onClick={() => handleCancelOrder(order)}
                                    className="px-3 py-2 rounded-lg bg-red-600 text-white text-xs font-bold cursor-pointer"
                                  >
                                    {cancelBusy ? 'Cancelling...' : 'Confirm Cancel'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={cancelBusy}
                                    onClick={() => setConfirmCancelOrderId(null)}
                                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
                                  >
                                    Keep
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmCancelOrderId(order.id)}
                                  className="px-3.5 py-2.5 rounded-xl border border-red-200 dark:border-red-800 text-red-700 dark:text-red-400 text-xs font-bold cursor-pointer"
                                >
                                  Cancel Order
                                </button>
                              )
                            ) : (
                              hasRecordedPaymentOrProof &&
                              !['CANCELLED', 'REJECTED', 'REFUNDED'].includes(order.orderStatus) && (
                                <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-semibold">
                                  <Lock className="w-3.5 h-3.5 text-slate-500" />
                                  Cancellation Locked (Payment Recorded)
                                </span>
                              )
                            )}
                            {order.approvalStatus === 'PENDING_APPROVAL' && (
                              <span className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                                Awaiting OFFNOT Management Approval before payment starts.
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* ---------------- PAYMENTS, RECEIPTS & REFUNDS SUB-VIEW ---------------- */}
            {activeView === 'payments' && (
              <div className="space-y-6">
                <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/30 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2.5 text-emerald-950 dark:text-emerald-200">
                    <Shield className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                    <div>
                      <p className="font-bold">Official Payment Ledger &amp; Anti-Scam Documentation</p>
                      <p className="text-emerald-900/80 dark:text-emerald-300/80">
                        Every verified Paystack Titan and Bank Transfer payment issues a sealed{' '}
                        <span className="font-mono-num font-semibold">RCP-*</span> official receipt with
                        full gateway audit history.
                      </p>
                    </div>
                  </div>
                  <div className="font-mono-num font-extrabold text-emerald-800 dark:text-emerald-300 text-sm">
                    {formatNgn(totalPaid)} Verified
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">
                      Payment History &amp; Receipts
                    </h2>
                    <span className="text-xs font-mono-num text-slate-500 dark:text-slate-400">
                      {customerPayments.length} record{customerPayments.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  {customerPayments.length === 0 ? (
                    <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                      No payment records yet.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm text-left min-w-[660px]">
                        <thead className="bg-slate-50 dark:bg-slate-800/70 text-xs text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                          <tr>
                            <th className="px-5 py-3 font-semibold">Receipt No.</th>
                            <th className="px-5 py-3 font-semibold">Date</th>
                            <th className="px-5 py-3 font-semibold">Order</th>
                            <th className="px-5 py-3 font-semibold">Method &amp; Ref</th>
                            <th className="px-5 py-3 font-semibold">Amount</th>
                            <th className="px-5 py-3 font-semibold">Status</th>
                            <th className="px-5 py-3 font-semibold text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {customerPayments.map((pay) => {
                            const epochMs = toPaymentEpochMs(pay.createdAt);
                            const dateStr = epochMs
                              ? new Date(epochMs).toLocaleDateString('en-NG', {
                                  year: 'numeric',
                                  month: 'short',
                                  day: 'numeric',
                                })
                              : 'Recorded';
                            return (
                              <tr key={pay.id}>
                                <td className="px-5 py-3.5 font-mono-num font-semibold text-slate-900 dark:text-white">
                                  {pay.receiptNumber}
                                </td>
                                <td className="px-5 py-3.5 font-mono-num text-xs text-slate-500 dark:text-slate-400">
                                  {dateStr}
                                </td>
                                <td className="px-5 py-3.5 font-mono-num text-slate-700 dark:text-slate-300">
                                  {pay.orderNumber}
                                </td>
                                <td className="px-5 py-3.5 text-xs text-slate-600 dark:text-slate-300">
                                  <span className="uppercase font-semibold">
                                    {pay.method.replace('_', ' ')}
                                  </span>
                                  <div className="font-mono-num text-slate-500 dark:text-slate-400">
                                    {pay.reference}
                                  </div>
                                </td>
                                <td className="px-5 py-3.5 font-mono-num font-bold text-emerald-800 dark:text-emerald-400">
                                  {formatNgn(pay.amountNgn)}
                                </td>
                                <td className="px-5 py-3.5 text-xs font-semibold">
                                  <span
                                    className={
                                      pay.status === 'VERIFIED'
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : pay.status === 'PENDING_VERIFICATION'
                                          ? 'text-orange-700 dark:text-orange-400'
                                          : 'text-red-700 dark:text-red-400'
                                    }
                                  >
                                    {pay.status === 'FAILED' ? 'FAILED ATTEMPT' : pay.status}
                                  </span>
                                </td>
                                <td className="px-5 py-3.5 text-right">
                                  {pay.status !== 'FAILED' ? (
                                    <button
                                      type="button"
                                      onClick={() => setSelectedReceipt(pay)}
                                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                                    >
                                      <FileText className="w-3.5 h-3.5" />
                                      Receipt
                                    </button>
                                  ) : (
                                    <span className="text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                                      No Receipt
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Refund Requests */}
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                    <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <RotateCcw className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                      My Refund Requests ({customerRefunds.length})
                    </h2>
                  </div>
                  {customerRefunds.length === 0 ? (
                    <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                      No refund requests submitted. Request a refund directly from any paid order in
                      Order History.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {customerRefunds.map((refReq) => (
                        <div key={refReq.id} className="p-5 space-y-2 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <span className="font-mono-num font-bold text-slate-900 dark:text-white">
                                Order #{refReq.orderNumber}
                              </span>
                              <span className="ml-2 font-mono-num font-extrabold text-rose-700 dark:text-rose-400">
                                {formatNgn(refReq.amountRequestedNgn)}
                              </span>
                            </div>
                            <span
                              className={`px-2.5 py-1 rounded-md font-bold ${
                                refReq.status === 'REFUNDED'
                                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                                  : refReq.status === 'DECLINED'
                                    ? 'bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300'
                                    : 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                              }`}
                            >
                              {refReq.status}
                            </span>
                          </div>
                          <p className="text-slate-700 dark:text-slate-300">
                            <strong>Reason:</strong> {refReq.reason}
                          </p>
                          <p className="text-slate-500 dark:text-slate-400">
                            <strong>Destination Bank:</strong> {refReq.bankName} ·{' '}
                            {refReq.accountNumber} ({refReq.accountName})
                          </p>
                          {(refReq.refundReference || refReq.adminNotes) && (
                            <div className="rounded-lg bg-slate-50 dark:bg-slate-800/70 p-2.5 text-slate-700 dark:text-slate-200 space-y-0.5">
                              {refReq.refundReference && (
                                <p>
                                  <strong>Refund Ref:</strong>{' '}
                                  <span className="font-mono-num">{refReq.refundReference}</span>
                                </p>
                              )}
                              {refReq.adminNotes && (
                                <p>
                                  <strong>Accounts Note:</strong> {refReq.adminNotes}
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ---------------- NOTIFICATIONS & PAYMENT REMINDERS SUB-VIEW ---------------- */}
            {activeView === 'notifications' && (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Bell className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                    Notifications &amp; Automated Payment Reminders
                  </h2>
                  {unreadNotifications.length > 0 && (
                    <button
                      type="button"
                      onClick={() => markAllNotificationsRead()}
                      className="text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      Mark all as read
                    </button>
                  )}
                </div>
                {customerNotifications.length === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    No notifications yet. Automated due-date reminders, payment receipts, and order
                    approvals appear here.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {customerNotifications.map((n) => {
                      const isUnread = n.isRead !== true && !localReadIds.has(n.id);
                      return (
                        <div
                          key={n.id}
                          className={`rounded-xl border p-4 text-xs sm:text-sm space-y-1 ${
                            isUnread
                              ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20'
                              : 'border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-bold text-slate-900 dark:text-white">{n.title}</p>
                            <span
                              className={`text-[10px] font-bold uppercase tracking-wider shrink-0 ${
                                isUnread
                                  ? 'text-orange-600 dark:text-orange-400'
                                  : 'text-slate-400 dark:text-slate-500'
                              }`}
                            >
                              {isUnread ? 'New' : 'Viewed'}
                            </span>
                          </div>
                          <p className="text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                            {n.message}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* ---------------- DELIVERY ADDRESSES SUB-VIEW ---------------- */}
            {activeView === 'addresses' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 space-y-4">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    Saved Delivery Addresses
                  </h2>
                  {savedAddresses.length === 0 ? (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-sm text-slate-500 dark:text-slate-400">
                      No saved addresses yet. Add one for faster checkout.
                    </div>
                  ) : (
                    savedAddresses.map((addr) => (
                      <div
                        key={addr.id}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex items-start justify-between gap-4"
                      >
                        <div>
                          <p className="text-xs font-bold text-emerald-700 dark:text-emerald-400 uppercase">
                            {addr.label}
                          </p>
                          <p className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                            {addr.recipientName}
                          </p>
                          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
                            {addr.streetAddress}, {addr.city}, {addr.state}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                            Tel: {addr.phone}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteAddress(addr.id)}
                          className="p-2 text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                          aria-label="Delete address"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))
                  )}
                </div>

                <form
                  onSubmit={handleAddAddress}
                  className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4"
                >
                  <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                    Add New Address
                  </h3>
                  {addrError && (
                    <div className="rounded-lg bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 p-3 text-xs text-red-700 dark:text-red-300">
                      {addrError}
                    </div>
                  )}
                  {addrSuccess && (
                    <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 p-3 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4" />
                      {addrSuccess}
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      required
                      value={addrLabel}
                      onChange={(e) => setAddrLabel(e.target.value)}
                      placeholder="Label (Home / Office)"
                      className="px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                    />
                    <input
                      required
                      value={addrPhone}
                      onChange={(e) => setAddrPhone(e.target.value)}
                      placeholder="Phone"
                      className="px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                    />
                  </div>
                  <input
                    required
                    value={addrRecipient}
                    onChange={(e) => setAddrRecipient(e.target.value)}
                    placeholder="Recipient Name"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                  />
                  <AddressAutocomplete value={addrStreet} onChange={setAddrStreet} />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      required
                      value={addrCity}
                      onChange={(e) => setAddrCity(e.target.value)}
                      placeholder="City"
                      className="px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                    />
                    <input
                      required
                      value={addrState}
                      onChange={(e) => setAddrState(e.target.value)}
                      placeholder="State"
                      className="px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={addrBusy}
                    className="w-full py-2.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-60 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    {addrBusy ? 'Saving...' : 'Save Delivery Address'}
                  </button>
                </form>
              </div>
            )}

            {/* ---------------- EDIT PROFILE SUB-VIEW ---------------- */}
            {activeView === 'profile' && (
              <form
                onSubmit={handleSaveProfile}
                className="max-w-xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
              >
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Update Profile Information
                </h2>
                {profileError && (
                  <div className="rounded-lg bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 p-3 text-xs text-red-700 dark:text-red-300">
                    {profileError}
                  </div>
                )}
                {profileSaved && (
                  <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 p-3 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4" />
                    Profile updated successfully.
                  </div>
                )}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Full Name
                  </label>
                  <input
                    required
                    value={pName}
                    onChange={(e) => setPName(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    WhatsApp / Phone Number *
                  </label>
                  <input
                    required
                    type="tel"
                    minLength={10}
                    value={pPhone}
                    onChange={(e) => setPPhone(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Default Address
                  </label>
                  <input
                    value={pAddress}
                    onChange={(e) => setPAddress(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    value={pCity}
                    onChange={(e) => setPCity(e.target.value)}
                    placeholder="City"
                    className="px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                  />
                  <input
                    value={pState}
                    onChange={(e) => setPState(e.target.value)}
                    placeholder="State"
                    className="px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={profileSaving}
                  className="px-5 py-2.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
                >
                  {profileSaving ? 'Saving...' : 'Save Profile'}
                </button>
              </form>
            )}

            {/* ---------------- SUBMIT VERIFIED REVIEW SUB-VIEW ---------------- */}
            {activeView === 'review' && (
              <form
                onSubmit={handleSubmitReview}
                className="max-w-xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
              >
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Share Your OFFNOT ENERGY Experience
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Submitted reviews are checked by management before appearing publicly on the
                  homepage.
                </p>
                {revError && (
                  <div className="rounded-lg bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 p-3 text-xs text-red-700 dark:text-red-300">
                    {revError}
                  </div>
                )}
                {revSubmitted && (
                  <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 p-3 text-xs text-emerald-800 dark:text-emerald-300">
                    Thank you! Your review has been submitted for management approval.
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    required
                    value={revLocation}
                    onChange={(e) => setRevLocation(e.target.value)}
                    placeholder="City / Area (e.g. Bodija, Ibadan)"
                    className="px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                  />
                  <input
                    required
                    value={revProduct}
                    onChange={(e) => setRevProduct(e.target.value)}
                    placeholder="Package or Product Purchased"
                    className="px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Rating
                  </label>
                  <div className="flex gap-1.5">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setRevRating(n)}
                        className={`p-2 rounded-lg border cursor-pointer ${
                          revRating >= n
                            ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/50 text-amber-500'
                            : 'border-slate-200 dark:border-slate-700 text-slate-300 dark:text-slate-600'
                        }`}
                      >
                        <Star className="w-4 h-4 fill-current" />
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  required
                  rows={4}
                  value={revQuote}
                  onChange={(e) => setRevQuote(e.target.value)}
                  placeholder="Tell others about your purchase, instalment plan, or installation..."
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                />
                <button
                  type="submit"
                  disabled={revBusy}
                  className="px-5 py-2.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
                >
                  {revBusy ? 'Submitting...' : 'Submit Review'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Pay Instalment / Order Modal */}
      {payOrderModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitInstalmentPayment}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-lg w-full max-h-[90dvh] overflow-y-auto p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Make Payment · {payOrderModal.orderNumber}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Outstanding: {formatNgn(payOrderModal.outstandingBalanceNgn)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPayOrderModal(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Payment Amount (NGN) — Partial Payments Welcome (Min ₦1,000)
              </label>
              <input
                type="number"
                min={Math.min(1000, payOrderModal.outstandingBalanceNgn)}
                max={payOrderModal.outstandingBalanceNgn}
                value={payAmountNgn}
                onChange={(e) => setPayAmountNgn(Number(e.target.value))}
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm font-mono-num font-bold"
              />
            </div>

            <div className="space-y-2 text-slate-800 dark:text-slate-200">
              <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-700 cursor-pointer text-xs">
                <input
                  type="radio"
                  checked={payMethod === 'paystack'}
                  onChange={() => setPayMethod('paystack')}
                  className="accent-emerald-700"
                />
                <span>
                  <strong>Paystack Titan Online</strong> (
                  {gatewayConfig.paystackConfigured
                    ? 'Ready — Card, Transfer, USSD'
                    : 'Temporarily unavailable — contact Support on 07047053453'}
                  )
                </span>
              </label>
              {isBankTransferAllowed && (
                <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-700 cursor-pointer text-xs">
                  <input
                    type="radio"
                    checked={payMethod === 'bank_transfer'}
                    onChange={() => setPayMethod('bank_transfer')}
                    className="accent-emerald-700"
                  />
                  <span>
                    <strong>Direct Bank Transfer</strong> (Verified by Accounts Staff)
                  </span>
                </label>
              )}
            </div>

            {isBankTransferAllowed && payMethod === 'bank_transfer' && (
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 p-3.5 space-y-2 text-xs">
                <div className="flex items-center gap-1.5 font-bold text-slate-900 dark:text-white">
                  <Building2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  {storeSettings.bankName} · {storeSettings.bankAccountNumber} (
                  {storeSettings.bankAccountName})
                </div>
                <input
                  required
                  value={transferRef}
                  onChange={(e) => setTransferRef(e.target.value)}
                  placeholder="Enter Bank Transfer Reference / Sender Name"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                />
              </div>
            )}

            {payMsg && (
              <div className="rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 p-3 flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{payMsg}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={payBusy}
              className="w-full py-3 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 cursor-pointer"
            >
              {payBusy ? 'Processing...' : `Submit ${formatNgn(payAmountNgn)} Payment`}
            </button>
          </form>
        </div>
      )}

      {/* Request Refund Modal */}
      {refundOrderModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitRefundRequest}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-lg w-full max-h-[90dvh] overflow-y-auto p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <RotateCcw className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                  Request Refund · {refundOrderModal.orderNumber}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Paid Amount Eligible for Review: {formatNgn(refundOrderModal.amountPaidNgn)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRefundOrderModal(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {refundError && (
              <div className="rounded-lg bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 p-3 text-xs text-red-700 dark:text-red-300">
                {refundError}
              </div>
            )}

            <div className="rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800 p-3 text-xs text-amber-950 dark:text-amber-200 leading-relaxed">
              <strong className="block mb-0.5">OFFNOT ENERGY Refund Policy Summary:</strong>
              {refundPolicySummary}
            </div>

            <div className="text-xs space-y-3">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Refund Reason Category *
                </label>
                <select
                  required
                  value={refundReasonCategory}
                  onChange={(e) => setRefundReasonCategory(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                >
                  {refundReasonOptions.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                  <option value="Other (specify below)">Other (specify below)</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Additional Explanation{' '}
                  {refundReasonCategory === 'Other (specify below)' ? '*' : '(Optional)'}
                </label>
                <textarea
                  required={refundReasonCategory === 'Other (specify below)'}
                  rows={3}
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  placeholder="Provide any extra details for Accounts & Management review..."
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Destination Bank Name *
                </label>
                <input
                  required
                  minLength={2}
                  value={refundBankName}
                  onChange={(e) => setRefundBankName(e.target.value)}
                  placeholder="e.g. GTBank, Access Bank, Zenith Bank, OPay"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Account Number *
                  </label>
                  <input
                    required
                    minLength={5}
                    value={refundAccountNumber}
                    onChange={(e) => setRefundAccountNumber(e.target.value)}
                    placeholder="10-digit NUBAN"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Account Holder Name *
                  </label>
                  <input
                    required
                    minLength={2}
                    value={refundAccountName}
                    onChange={(e) => setRefundAccountName(e.target.value)}
                    placeholder="Name on bank account"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                  />
                </div>
              </div>
            </div>

            <div className="flex gap-3 pt-1">
              <button
                type="submit"
                disabled={refundBusy}
                className="flex-1 py-3 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 disabled:opacity-60 cursor-pointer"
              >
                {refundBusy
                  ? 'Submitting...'
                  : `Submit Refund (${formatNgn(refundOrderModal.amountPaidNgn)})`}
              </button>
              <button
                type="button"
                disabled={refundBusy}
                onClick={() => setRefundOrderModal(null)}
                className="px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {(selectedReceipt || selectedOrderReceipt) && (
        <ReceiptModal
          payment={selectedReceipt}
          order={
            selectedOrderReceipt ||
            (selectedReceipt
              ? customerOrders.find((o) => o.id === selectedReceipt.orderId) || null
              : null)
          }
          orderPayments={customerPayments.filter(
            (p) =>
              p.orderId === (selectedOrderReceipt?.id || selectedReceipt?.orderId || '')
          )}
          onClose={() => {
            setSelectedReceipt(null);
            setSelectedOrderReceipt(null);
          }}
        />
      )}
    </div>
  );
}
