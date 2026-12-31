import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  Calendar,
  CheckCircle2,
  CreditCard,
  Lock,
  ShieldCheck,
  X,
  Zap,
} from 'lucide-react';
import { AddressAutocomplete } from '../components/AddressAutocomplete';
import { ReceiptModal } from '../components/ReceiptModal';
import {
  AntiScamNoticeBanner,
  BranchAndPaymentSecurityStrip,
  PolicyProtectionAccordion,
} from '../components/TrustNotices';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useStore } from '../context/StoreContext';
import { supabase } from '../lib/supabase';
import {
  computeAuthoritativeInstalmentPricing,
  getActiveMonthlyDurations,
  getActiveWeeklyDurations,
  MAX_MONTHLY_DURATION,
  MAX_WEEKLY_DURATION,
  resolveApprovedServiceChargePercent,
  resolveEffectiveItemPricingConfig,
  STRICT_RELEASE_POLICY_COPY,
} from '../shared/instalmentPricing';
import { buildAllCheckoutDeliveryZones } from '../shared/deliveryZones';
import type { FulfilmentType, Order, PageRoute, PaymentFrequency, PaymentRecord } from '../types';
import {
  DEFAULT_REFUND_POLICY_SUMMARY,
  OFFICIAL_BRANCHES,
  resolveBranchByNameOrId,
} from '../utils/branches';
import {
  calculateInstalmentPlan,
  formatNgn,
  getEffectiveProductPrice,
} from '../utils/instalments';
import { sanitizePhone, sanitizeSingleLine } from '../utils/sanitize';

interface CheckoutPageProps {
  onNavigate: (route: PageRoute) => void;
}

export function CheckoutPage({ onNavigate }: CheckoutPageProps) {
  const { user, profile, profileId, savedAddresses, isInstaller, supabaseSchemaReady } = useAuth();
  const {
    items,
    subtotalNgn,
    clearCart,
    packageSelection,
    setPackageSelection,
    cartPaymentFrequency,
    setCartPaymentFrequency,
    cartDurationCount,
    setCartDurationCount,
    checkoutMode,
    setCheckoutMode,
    activeFlashSale,
    setActiveFlashSale,
  } = useCart();
  const { storeSettings, logoUrl, gatewayConfig, activeFlashSales, logAndSendNotification } = useStore();

  const branches =
    storeSettings.branches && storeSettings.branches.length > 0
      ? storeSettings.branches
      : OFFICIAL_BRANCHES;
  const defaultBranchId = branches[0]?.id || 'branch-dugbe';
  const defaultBranchName = branches[0]?.name || OFFICIAL_BRANCHES[0].name;

  const [customerName, setCustomerName] = useState(profile?.displayName || user?.displayName || '');
  const [customerPhone, setCustomerPhone] = useState(profile?.phone || '');
  const [deliveryAddress, setDeliveryAddress] = useState(profile?.defaultAddress || '');
  const [fulfilmentChoice, setFulfilmentChoice] = useState<'BRANCH_PICKUP' | 'DELIVERY'>('DELIVERY');
  const [collectionBranchId, setCollectionBranchId] = useState<string>(defaultBranchId);
  const [deliveryBranch, setDeliveryBranch] = useState(defaultBranchName);
  const [selectedZoneIdx, setSelectedZoneIdx] = useState(1);
  const [preferredFulfilmentDate, setPreferredFulfilmentDate] = useState('');
  const [siteSurveyNotes, setSiteSurveyNotes] = useState('');
  const [includeInstallation, setIncludeInstallation] = useState(false);
  const [completedReceiptModal, setCompletedReceiptModal] = useState<{
    order: Order;
    payment: PaymentRecord | null;
  } | null>(null);
  const isBankTransferAllowed = Boolean(
    storeSettings.bankTransferEnabled ?? gatewayConfig.bankTransferEnabled
  );
  const [paymentMethod, setPaymentMethod] = useState<'paystack' | 'bank_transfer'>('paystack');
  const [paymentMethodTouched, setPaymentMethodTouched] = useState(false);
  const [transferReference, setTransferReference] = useState('');
  const [acceptedPolicy, setAcceptedPolicy] = useState(false);
  const [policyModalTab, setPolicyModalTab] = useState<
    null | 'instalment' | 'returns' | 'terms' | 'privacy'
  >(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [gatewayMessage, setGatewayMessage] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `idem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
  );

  useEffect(() => {
    if (!policyModalTab) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPolicyModalTab(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [policyModalTab]);

  useEffect(() => {
    if (!isBankTransferAllowed && paymentMethod === 'bank_transfer') {
      setPaymentMethod('paystack');
      setPaymentMethodTouched(false);
      return;
    }
    if (paymentMethodTouched) return;
    if (gatewayConfig.paystackConfigured) {
      setPaymentMethod('paystack');
    } else if (isBankTransferAllowed) {
      setPaymentMethod('bank_transfer');
    }
  }, [gatewayConfig.paystackConfigured, isBankTransferAllowed, paymentMethod, paymentMethodTouched]);

  useEffect(() => {
    if (profile) {
      if (!customerName) setCustomerName(profile.displayName || '');
      if (!customerPhone) setCustomerPhone(profile.phone || '');
      if (!deliveryAddress) setDeliveryAddress(profile.defaultAddress || '');
    }
  }, [profile, customerName, customerPhone, deliveryAddress]);

  useEffect(() => {
    if (branches.length > 0 && !branches.some((b) => b.name === deliveryBranch)) {
      setDeliveryBranch(branches[0].name);
      setCollectionBranchId(branches[0].id);
    }
  }, [branches, deliveryBranch]);

  const isPackageMode = Boolean(checkoutMode === 'package' && packageSelection);
  const orderRequiresInstallation = isPackageMode
    ? packageSelection?.pkg.requiresInstallation !== false
    : items.some((i) => i.product.requiresInstallation === true);

  const selectedCollectionBranch = useMemo(
    () => resolveBranchByNameOrId(collectionBranchId || deliveryBranch, branches) || branches[0],
    [collectionBranchId, deliveryBranch, branches]
  );

  const cartOrderFingerprint = useMemo(
    () =>
      JSON.stringify({
        m: checkoutMode,
        p: packageSelection?.pkg.id || null,
        f: packageSelection?.paymentFrequency ?? cartPaymentFrequency,
        d: packageSelection?.durationCount ?? cartDurationCount,
        i: items.map((it) => `${it.product.id}:${it.quantity}`),
        ft: fulfilmentChoice,
        cb: collectionBranchId,
        z: selectedZoneIdx,
        inst: orderRequiresInstallation && includeInstallation,
        pm: paymentMethod,
      }),
    [
      checkoutMode,
      packageSelection,
      cartPaymentFrequency,
      cartDurationCount,
      items,
      fulfilmentChoice,
      collectionBranchId,
      selectedZoneIdx,
      orderRequiresInstallation,
      includeInstallation,
      paymentMethod,
    ]
  );

  useEffect(() => {
    setIdempotencyKey(
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `idem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
    );
  }, [cartOrderFingerprint]);

  const minProductInstalmentNgn = storeSettings.minProductInstalmentNgn ?? 100000;
  const allCartItemsAllowInstalment = items.every(
    (i) => i.product.allowInstalment !== false && i.product.instalmentConfig?.allowInstalment !== false
  );
  const cartInstalmentEligible =
    !isPackageMode &&
    items.length > 0 &&
    subtotalNgn >= minProductInstalmentNgn &&
    allCartItemsAllowInstalment;

  const effectivePricingConfig = useMemo(() => {
    if (isPackageMode && packageSelection) {
      return resolveEffectiveItemPricingConfig(
        storeSettings.instalmentPricingConfig,
        packageSelection.pkg.instalmentConfig || null,
        packageSelection.pkg.allowedDurations
      );
    }
    const singleItemConfig = items.length === 1 ? items[0]?.product.instalmentConfig || null : null;
    return resolveEffectiveItemPricingConfig(storeSettings.instalmentPricingConfig, singleItemConfig);
  }, [isPackageMode, packageSelection, items, storeSettings.instalmentPricingConfig]);
  const payOnceRatePct = resolveApprovedServiceChargePercent(effectivePricingConfig, 'full', 1).percent;

  const deliveryZones = useMemo(
    () => buildAllCheckoutDeliveryZones(storeSettings.deliveryZones || gatewayConfig.deliveryZones),
    [storeSettings.deliveryZones, gatewayConfig.deliveryZones]
  );

  useEffect(() => {
    if (fulfilmentChoice === 'DELIVERY' && (selectedZoneIdx < 1 || selectedZoneIdx >= deliveryZones.length)) {
      setSelectedZoneIdx(1);
    }
  }, [fulfilmentChoice, selectedZoneIdx, deliveryZones.length]);

  const safeZoneIdx =
    fulfilmentChoice === 'BRANCH_PICKUP'
      ? 0
      : selectedZoneIdx >= 1 && selectedZoneIdx < deliveryZones.length
        ? selectedZoneIdx
        : 1;
  const deliveryZone = deliveryZones[safeZoneIdx] || deliveryZones[1] || deliveryZones[0];
  const deliveryFeeNgn = fulfilmentChoice === 'BRANCH_PICKUP' || isPackageMode ? 0 : deliveryZone.fee;
  const installationFeeNgn =
    !isPackageMode && orderRequiresInstallation && includeInstallation ? 50000 : 0;

  const eligibleFlashSale = useMemo(() => {
    const candidates = [
      ...(activeFlashSale ? [activeFlashSale] : []),
      ...activeFlashSales.filter((s) => s.id !== activeFlashSale?.id),
    ];
    return (
      candidates.find((sale) => {
        if (!sale.isActive || sale.status !== 'ACTIVE') return false;
        if (sale.claimedCount >= sale.maxBuyers) return false;
        if (user?.uid && sale.claimedUserIds.includes(user.uid)) return false;
        if (sale.endsAt) {
          const endMs = new Date(sale.endsAt).getTime();
          if (Number.isFinite(endMs) && Date.now() > endMs) return false;
        }
        if (isPackageMode && packageSelection) {
          return sale.targetType === 'package' && sale.targetId === packageSelection.pkg.id;
        }
        return (
          sale.targetType === 'product' &&
          items.some((item) => item.product.id === sale.targetId)
        );
      }) || null
    );
  }, [activeFlashSale, activeFlashSales, user?.uid, isPackageMode, packageSelection, items]);

  const flashSaleDiscountNgn = useMemo(() => {
    if (!eligibleFlashSale) return 0;
    if (isPackageMode && packageSelection) {
      return Math.max(0, Math.round(packageSelection.pkg.priceNgn - eligibleFlashSale.flashPriceNgn));
    }
    const targetItem = items.find((i) => i.product.id === eligibleFlashSale.targetId);
    if (!targetItem) return 0;
    const unitPrice = getEffectiveProductPrice(targetItem.product, isInstaller);
    return Math.max(0, Math.round(unitPrice - eligibleFlashSale.flashPriceNgn));
  }, [eligibleFlashSale, isPackageMode, packageSelection, items, isInstaller]);

  const effectiveSubtotalNgn = Math.max(0, subtotalNgn - flashSaleDiscountNgn);

  const activeMonthlyDurations = useMemo(() => {
    return getActiveMonthlyDurations(effectivePricingConfig);
  }, [effectivePricingConfig]);

  const activeWeeklyDurations = useMemo(() => {
    return getActiveWeeklyDurations(effectivePricingConfig);
  }, [effectivePricingConfig]);

  // Snap invalid or unchecked durations in cart to an active approved option (or Pay Once if none active)
  useEffect(() => {
    if (cartPaymentFrequency === 'monthly') {
      if (activeMonthlyDurations.length === 0) {
        if (activeWeeklyDurations.length > 0) {
          setCartPaymentFrequency('weekly');
          setCartDurationCount(activeWeeklyDurations[0]);
        } else {
          setCartPaymentFrequency('full');
          setCartDurationCount(1);
        }
      } else if (!activeMonthlyDurations.includes(cartDurationCount)) {
        setCartDurationCount(activeMonthlyDurations[0]);
      }
    } else if (cartPaymentFrequency === 'weekly') {
      if (activeWeeklyDurations.length === 0) {
        if (activeMonthlyDurations.length > 0) {
          setCartPaymentFrequency('monthly');
          setCartDurationCount(activeMonthlyDurations[0]);
        } else {
          setCartPaymentFrequency('full');
          setCartDurationCount(1);
        }
      } else if (!activeWeeklyDurations.includes(cartDurationCount)) {
        setCartDurationCount(activeWeeklyDurations[0]);
      }
    }
  }, [
    cartPaymentFrequency,
    cartDurationCount,
    activeMonthlyDurations,
    activeWeeklyDurations,
    setCartPaymentFrequency,
    setCartDurationCount,
  ]);

  // Snap invalid or unchecked durations in package checkout mode immediately when Super Admin updates durations
  useEffect(() => {
    if (!isPackageMode || !packageSelection) return;
    const allowPkgInstalment = packageSelection.pkg.instalmentConfig?.allowInstalment !== false;
    const curFreq: PaymentFrequency = !allowPkgInstalment
      ? 'full'
      : packageSelection.paymentFrequency ?? (packageSelection.durationMonths > 1 ? 'monthly' : 'full');
    const curCount =
      curFreq === 'weekly'
        ? Math.min(MAX_WEEKLY_DURATION, Math.max(1, packageSelection.durationCount ?? packageSelection.durationMonths * 4))
        : curFreq === 'monthly'
          ? Math.min(MAX_MONTHLY_DURATION, Math.max(1, packageSelection.durationCount ?? packageSelection.durationMonths))
          : 1;

    if (curFreq === 'full') return;

    if (curFreq === 'monthly') {
      if (activeMonthlyDurations.includes(curCount)) return;
      if (activeMonthlyDurations.length > 0) {
        const nextM = activeMonthlyDurations[0];
        setPackageSelection({
          ...packageSelection,
          paymentFrequency: 'monthly',
          durationCount: nextM,
          durationMonths: nextM,
        });
      } else if (activeWeeklyDurations.length > 0) {
        const nextW = activeWeeklyDurations[0];
        setPackageSelection({
          ...packageSelection,
          paymentFrequency: 'weekly',
          durationCount: nextW,
          durationMonths: Math.min(MAX_MONTHLY_DURATION, Math.max(1, Math.ceil(nextW / 4.333))),
        });
      } else {
        setPackageSelection({
          ...packageSelection,
          paymentFrequency: 'full',
          durationCount: 1,
          durationMonths: 1,
        });
      }
      return;
    }

    if (curFreq === 'weekly') {
      if (activeWeeklyDurations.includes(curCount)) return;
      if (activeWeeklyDurations.length > 0) {
        const nextW = activeWeeklyDurations[0];
        setPackageSelection({
          ...packageSelection,
          paymentFrequency: 'weekly',
          durationCount: nextW,
          durationMonths: Math.min(MAX_MONTHLY_DURATION, Math.max(1, Math.ceil(nextW / 4.333))),
        });
      } else if (activeMonthlyDurations.length > 0) {
        const nextM = activeMonthlyDurations[0];
        setPackageSelection({
          ...packageSelection,
          paymentFrequency: 'monthly',
          durationCount: nextM,
          durationMonths: nextM,
        });
      } else {
        setPackageSelection({
          ...packageSelection,
          paymentFrequency: 'full',
          durationCount: 1,
          durationMonths: 1,
        });
      }
    }
  }, [
    isPackageMode,
    packageSelection,
    activeMonthlyDurations,
    activeWeeklyDurations,
    setPackageSelection,
  ]);

  // Determine active calculation cleanly via useMemo (always before any early returns)
  const activeCalc = useMemo(() => {
    if (isPackageMode && packageSelection) {
      const pkg = packageSelection.pkg;
      const rawPkgFreq: PaymentFrequency =
        packageSelection.paymentFrequency ??
        (packageSelection.durationMonths > 1 ? 'monthly' : 'full');
      const rawPkgCount =
        rawPkgFreq === 'weekly'
          ? Math.min(MAX_WEEKLY_DURATION, Math.max(1, packageSelection.durationCount ?? packageSelection.durationMonths * 4))
          : rawPkgFreq === 'monthly'
            ? Math.min(MAX_MONTHLY_DURATION, Math.max(1, packageSelection.durationCount ?? packageSelection.durationMonths))
            : 1;
      const pkgFreq: PaymentFrequency =
        rawPkgFreq === 'monthly'
          ? activeMonthlyDurations.length > 0
            ? 'monthly'
            : activeWeeklyDurations.length > 0
              ? 'weekly'
              : 'full'
          : rawPkgFreq === 'weekly'
            ? activeWeeklyDurations.length > 0
              ? 'weekly'
              : activeMonthlyDurations.length > 0
                ? 'monthly'
                : 'full'
            : 'full';
      const pkgCount =
        pkgFreq === 'full'
          ? 1
          : pkgFreq === 'weekly'
            ? activeWeeklyDurations.includes(rawPkgCount)
              ? rawPkgCount
              : activeWeeklyDurations[0] || 1
            : activeMonthlyDurations.includes(rawPkgCount)
              ? rawPkgCount
              : activeMonthlyDurations[0] || 1;
      const discountedPkgPrice = Math.max(0, pkg.priceNgn - flashSaleDiscountNgn);
      return calculateInstalmentPlan({
        basePriceNgn: discountedPkgPrice,
        durationMonths:
          pkgFreq === 'weekly'
            ? Math.min(MAX_MONTHLY_DURATION, Math.max(1, Math.ceil(pkgCount / 4.333)))
            : pkgFreq === 'full'
              ? 1
              : pkgCount,
        paymentFrequency: pkgFreq,
        durationCount: pkgCount,
        pricingConfig: effectivePricingConfig,
      });
    }

    const cartFreq: PaymentFrequency = cartInstalmentEligible ? cartPaymentFrequency : 'full';
    const cartCount =
      cartFreq === 'full'
        ? 1
        : cartFreq === 'weekly'
          ? activeWeeklyDurations.includes(cartDurationCount)
            ? cartDurationCount
            : activeWeeklyDurations[0] || 4
          : activeMonthlyDurations.includes(cartDurationCount)
            ? cartDurationCount
            : activeMonthlyDurations[0] || 1;

    return calculateInstalmentPlan({
      basePriceNgn: effectiveSubtotalNgn,
      durationMonths:
        cartFreq === 'weekly'
          ? Math.min(MAX_MONTHLY_DURATION, Math.max(1, Math.ceil(cartCount / 4.333)))
          : cartFreq === 'full'
            ? 1
            : cartCount,
      paymentFrequency: cartFreq,
      durationCount: cartCount,
      pricingConfig: effectivePricingConfig,
      feesNgn: deliveryFeeNgn + installationFeeNgn,
    });
  }, [
    isPackageMode,
    packageSelection,
    flashSaleDiscountNgn,
    effectivePricingConfig,
    cartInstalmentEligible,
    cartPaymentFrequency,
    cartDurationCount,
    activeMonthlyDurations,
    activeWeeklyDurations,
    effectiveSubtotalNgn,
    deliveryFeeNgn,
    installationFeeNgn,
  ]);

  if (!user) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 space-y-4">
          <Lock className="w-10 h-10 text-emerald-700 dark:text-emerald-400 mx-auto" />
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            Sign In Required to Checkout
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Please sign in or register an OFFNOT ENERGY account so we can securely link your order,
            instalment schedule, payment receipts, and delivery address.
          </p>
          <button
            type="button"
            onClick={() => {
              try {
                sessionStorage.setItem('offnot_intended_auth_route_v1', 'checkout');
              } catch {
                // ignore
              }
              onNavigate('auth');
            }}
            className="w-full py-3 rounded-lg bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800 cursor-pointer"
          >
            Sign In / Create Account
          </button>
        </div>
      </div>
    );
  }

  if (completedReceiptModal) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-12 text-center space-y-5">
        <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-white dark:bg-slate-900 p-8 space-y-4 shadow-sm">
          <CheckCircle2 className="w-12 h-12 text-emerald-700 dark:text-emerald-400 mx-auto" />
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">
            Order Submitted — Official Receipt Issued
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Order <strong className="font-mono-num">{completedReceiptModal.order.orderNumber}</strong>{' '}
            (Receipt <strong className="font-mono-num">{completedReceiptModal.order.primaryReceiptNumber}</strong>)
            has been recorded. Bank transfers remain in <strong>PENDING_VERIFICATION</strong> until
            confirmed by OFFNOT ENERGY management.
          </p>
          <div className="flex flex-wrap gap-3 justify-center pt-2">
            <button
              type="button"
              onClick={() => onNavigate('account')}
              className="px-5 py-2.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 cursor-pointer"
            >
              View Order in My Account
            </button>
          </div>
        </div>

        <ReceiptModal
          payment={completedReceiptModal.payment}
          order={completedReceiptModal.order}
          orderPayments={completedReceiptModal.payment ? [completedReceiptModal.payment] : []}
          onClose={() => {
            setCompletedReceiptModal(null);
            onNavigate('account');
          }}
        />
      </div>
    );
  }

  if (!isPackageMode && items.length === 0) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 space-y-4">
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            No Active Checkout Items
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Add individual solar products to your cart or choose a complete solar package first.
          </p>
          <div className="flex gap-3 justify-center">
            <button
              type="button"
              onClick={() => onNavigate('shop')}
              className="px-4 py-2.5 rounded-lg bg-emerald-700 text-white text-xs font-bold cursor-pointer"
            >
              Shop Products
            </button>
            <button
              type="button"
              onClick={() => onNavigate('packages')}
              className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold cursor-pointer"
            >
              Solar Packages
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isInstalmentOrder = activeCalc.paymentFrequency !== 'full';
  const totalAmountNgn = activeCalc.totalPayableNgn;
  const firstInstalmentDueNgn = isInstalmentOrder
    ? Math.min(
        Math.round(totalAmountNgn),
        Math.max(
          1,
          Math.round(
            activeCalc.schedule?.[0]?.amountNgn ||
              (activeCalc.initialDepositNgn > 0
                ? activeCalc.initialDepositNgn
                : activeCalc.periodInstalmentNgn)
          )
        )
      )
    : Math.round(totalAmountNgn);
  const planSummaryLabel =
    activeCalc.paymentFrequency === 'full'
      ? `Pay Once (${activeCalc.approvedServiceChargePercent}% Service Charge)`
      : activeCalc.paymentFrequency === 'weekly'
        ? `${activeCalc.durationCount}-Week Weekly Instalment (${activeCalc.approvedServiceChargePercent}% service charge)`
        : `${activeCalc.durationCount}-Month Monthly Instalment (${activeCalc.approvedServiceChargePercent}% service charge)`;

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError('');
    setGatewayMessage('');

    const isBranchPickup = fulfilmentChoice === 'BRANCH_PICKUP';
    const cleanName = sanitizeSingleLine(customerName, 120);
    const cleanPhone = sanitizePhone(customerPhone);
    const cleanAddress = isBranchPickup
      ? `${selectedCollectionBranch.name} — ${selectedCollectionBranch.address}`
      : sanitizeSingleLine(deliveryAddress, 350);
    const cleanTransferRef = sanitizeSingleLine(transferReference, 120);

    if (!cleanName) {
      setError('Please enter your full name.');
      return;
    }
    if (cleanPhone.length < 5) {
      setError('Please enter a valid phone number (at least 5 digits).');
      return;
    }
    if (!isBranchPickup && cleanAddress.length < 3) {
      setError('Please enter a complete delivery street address or select Branch Pickup.');
      return;
    }
    if (!acceptedPolicy) {
      setError('You must accept the Pay Fully Before Delivery and Installation policy terms.');
      return;
    }

    if (paymentMethod === 'bank_transfer' && cleanTransferRef.length < 4) {
      setError('Please enter your bank transfer reference or sender name for Accounts verification.');
      return;
    }

    setSubmitting(true);

    try {
      if (eligibleFlashSale && supabase && supabaseSchemaReady) {
        const { data: liveSale } = await supabase
          .from('flash_sales')
          .select('is_active,status,claimed_count,max_buyers,claimed_user_ids')
          .eq('id', eligibleFlashSale.id)
          .maybeSingle();
        if (liveSale) {
          const claimedIds = Array.isArray(liveSale.claimed_user_ids)
            ? (liveSale.claimed_user_ids as string[])
            : [];
          if (
            !liveSale.is_active ||
            liveSale.status !== 'ACTIVE' ||
            Number(liveSale.claimed_count || 0) >= Number(liveSale.max_buyers || 0) ||
            claimedIds.includes(profileId || user.uid)
          ) {
            setActiveFlashSale(null);
            setError(
              `All ${eligibleFlashSale.maxBuyers} promotional slots for "${eligibleFlashSale.title}" have just been claimed by faster buyers.`
            );
            setSubmitting(false);
            return;
          }
        }
      }

      if (paymentMethod === 'bank_transfer' && !isBankTransferAllowed) {
        setGatewayMessage(
          'Direct Bank Transfer is currently disabled by OFFNOT ENERGY management. Please complete payment online via Paystack Titan.'
        );
        setSubmitting(false);
        return;
      }
      if (paymentMethod === 'paystack' && !gatewayConfig.paystackConfigured) {
        setGatewayMessage(
          isBankTransferAllowed
            ? 'Paystack Titan online checkout is temporarily unavailable. Please select Direct Bank Transfer below for Accounts verification.'
            : 'Paystack Titan online checkout is currently unavailable. Please contact Customer Support on 07047053453.'
        );
        setSubmitting(false);
        return;
      }

      if (!supabase || !supabaseSchemaReady || !profileId) {
        throw new Error(
          'Checkout service is temporarily syncing your account. Please refresh once and try again.'
        );
      }

      const payloadFulfilmentType: FulfilmentType = isBranchPickup
        ? 'BRANCH_PICKUP'
        : orderRequiresInstallation
          ? 'INSTALLATION'
          : 'DELIVERY';

      const idToken = await user.getAccessToken();
      const checkoutRes = await fetch('/api/orders/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          idempotencyKey,
          orderMode: isPackageMode ? 'package' : 'cart',
          packageId: isPackageMode && packageSelection ? packageSelection.pkg.id : undefined,
          items: isPackageMode
            ? undefined
            : items.map((it) => ({ productId: it.product.id, quantity: it.quantity })),
          paymentFrequency: activeCalc.paymentFrequency,
          durationCount: activeCalc.durationCount,
          deliveryZoneId: isBranchPickup ? 'branch_pickup' : deliveryZone.id,
          deliveryZoneIndex: isBranchPickup ? 0 : safeZoneIdx,
          includeInstallation: !isPackageMode && orderRequiresInstallation && includeInstallation,
          fulfilmentType: payloadFulfilmentType,
          collectionBranchId: isBranchPickup ? selectedCollectionBranch.id : undefined,
          preferredFulfilmentDate: preferredFulfilmentDate || undefined,
          siteSurveyNotes: orderRequiresInstallation ? siteSurveyNotes.trim() || undefined : undefined,
          customerName: cleanName,
          customerPhone: cleanPhone,
          deliveryAddress: cleanAddress,
          deliveryBranch: sanitizeSingleLine(selectedCollectionBranch.name || deliveryBranch, 80),
          acceptedPolicy: true,
          paymentMethod,
          transferReference: paymentMethod === 'bank_transfer' ? cleanTransferRef : undefined,
          flashSaleId: eligibleFlashSale?.id || undefined,
        }),
      });
      const checkoutPayload = (await checkoutRes.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        orderId?: string;
        orderNumber?: string;
        primaryReceiptNumber?: string;
        createdBankPaymentId?: string | null;
        fulfilmentType?: FulfilmentType;
        requiresInstallation?: boolean;
        collectionBranchId?: string | null;
        collectionBranchName?: string | null;
        collectionBranchAddress?: string | null;
        collectionBranchPhone?: string | null;
        chargeNowNgn?: number;
        totalAmountNgn?: number;
      };
      if (!checkoutRes.ok || !checkoutPayload.orderId || !checkoutPayload.orderNumber) {
        throw new Error(
          checkoutPayload.message ||
            checkoutPayload.error ||
            'Unable to submit order to checkout server.'
        );
      }
      const orderId = checkoutPayload.orderId;
      const orderNumber = checkoutPayload.orderNumber;
      const primaryReceiptNumber =
        checkoutPayload.primaryReceiptNumber || `RCP-${orderNumber}`;
      const authoritativeTotalNgn = Math.round(
        checkoutPayload.totalAmountNgn ?? totalAmountNgn
      );
      const chargeNowNgn = Math.round(
        checkoutPayload.chargeNowNgn ?? firstInstalmentDueNgn
      );

      if (paymentMethod === 'paystack') {
        const initRes = await fetch('/api/payments/paystack/initialize', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            email: user.email,
            amountNgn: chargeNowNgn,
            orderId,
            orderNumber,
            instalmentNumber: 1,
            callbackUrl: window.location.href,
          }),
        });
        const initPayload = (await initRes.json().catch(() => ({}))) as {
          message?: string;
          authorizationUrl?: string;
        };
        if (!initRes.ok) {
          if (!isPackageMode) clearCart();
          else setPackageSelection(null);
          setActiveFlashSale(null);
          window.dispatchEvent(new CustomEvent('offnot-refresh-store'));
          setGatewayMessage(
            initPayload.message ||
              `Order ${orderNumber} was logged. Paystack initialization could not complete; you can pay anytime from My Account.`
          );
          setSubmitting(false);
          return;
        }
        if (!isPackageMode) clearCart();
        else setPackageSelection(null);
        setActiveFlashSale(null);
        if (initPayload.authorizationUrl) {
          sessionStorage.setItem(
            'offnot_pending_paystack',
            JSON.stringify({
              orderId,
              orderNumber,
              amountNgn: chargeNowNgn,
              instalmentNumber: 1,
              flashSaleId: eligibleFlashSale?.id || undefined,
            })
          );
          window.location.assign(initPayload.authorizationUrl);
          return;
        }
      }

      const orderedItemsSnapshot = isPackageMode
        ? []
        : items.map((i) => ({
            productId: i.product.id,
            name: i.product.name,
            model: i.product.model,
            category: i.product.category,
            quantity: i.quantity,
            unitPriceNgn: getEffectiveProductPrice(i.product, isInstaller),
            lineTotalNgn: getEffectiveProductPrice(i.product, isInstaller) * i.quantity,
          }));
      const pkgNameSnapshot = isPackageMode ? packageSelection!.pkg.name : undefined;
      const subjectLabel = pkgNameSnapshot
        ? pkgNameSnapshot
        : orderedItemsSnapshot.map((i) => `${i.name} (${i.quantity})`).join(', ');

      // Bank transfer already recorded by /api/orders/checkout — immediately build Order & Receipt preview!
      if (!isPackageMode) clearCart();
      else setPackageSelection(null);
      setActiveFlashSale(null);

      await logAndSendNotification({
        userId: profileId || user.uid,
        recipientEmail: user.email || '',
        recipientPhone: cleanPhone,
        type: isInstalmentOrder ? 'INSTALMENT_PLAN_ACTIVATED' : 'ORDER_CONFIRMATION',
        title: isInstalmentOrder
          ? `Instalment Plan Started (${orderNumber})`
          : `Order Confirmation (${orderNumber})`,
        message: isInstalmentOrder
          ? `Your ${planSummaryLabel} for ${subjectLabel} (${formatNgn(authoritativeTotalNgn)}) is active! Receipt ${primaryReceiptNumber} has been issued. Your 1st payment transfer of ${formatNgn(chargeNowNgn)} is awaiting OFFNOT ENERGY verification. ${STRICT_RELEASE_POLICY_COPY}`
          : `Your OFFNOT ENERGY order ${orderNumber} (Receipt ${primaryReceiptNumber}) totaling ${formatNgn(authoritativeTotalNgn)} has been logged (${paymentMethod === 'bank_transfer' ? 'awaiting OFFNOT ENERGY transfer verification' : 'awaiting payment'}). ${STRICT_RELEASE_POLICY_COPY}`,
        orderId,
      });

      const nowIso = new Date().toISOString();
      const previewOrder: Order = {
        id: orderId,
        orderNumber,
        userId: profileId || user.uid,
        customerName: cleanName,
        customerEmail: user.email || '',
        customerPhone: cleanPhone,
        orderType: isPackageMode ? 'package_order' : 'product_order',
        items: orderedItemsSnapshot,
        packageName: pkgNameSnapshot,
        subtotalNgn: isPackageMode ? activeCalc.basePriceNgn : subtotalNgn,
        originalProductPriceNgn: activeCalc.basePriceNgn,
        approvedServiceChargePercent: activeCalc.approvedServiceChargePercent,
        serviceChargeNgn: activeCalc.serviceChargeNgn,
        instalmentSurchargeNgn: activeCalc.serviceChargeNgn,
        deliveryFeeNgn,
        installationFeeNgn,
        adminChargeNgn: 0,
        totalAmountNgn: authoritativeTotalNgn,
        amountPaidNgn: 0,
        outstandingBalanceNgn: authoritativeTotalNgn,
        paymentPlan: isInstalmentOrder ? 'instalment' : 'full',
        paymentFrequency: activeCalc.paymentFrequency,
        durationMonths: activeCalc.durationMonths,
        durationCount: activeCalc.durationCount,
        monthlyInstalmentNgn: activeCalc.periodInstalmentNgn,
        initialDepositNgn: chargeNowNgn,
        approvalStatus: isInstalmentOrder ? 'APPROVED' : 'NOT_REQUIRED',
        paymentStatus: 'AWAITING_VERIFICATION',
        paymentVerificationStatus: 'PENDING',
        orderStatus: 'AWAITING_PAYMENT',
        deliveryAuthorized: false,
        fulfilmentType: checkoutPayload.fulfilmentType || payloadFulfilmentType,
        requiresInstallation: Boolean(checkoutPayload.requiresInstallation ?? orderRequiresInstallation),
        collectionBranchId: checkoutPayload.collectionBranchId || (isBranchPickup ? selectedCollectionBranch.id : undefined),
        collectionBranchName: checkoutPayload.collectionBranchName || (isBranchPickup ? selectedCollectionBranch.name : undefined),
        collectionBranchAddress: checkoutPayload.collectionBranchAddress || (isBranchPickup ? selectedCollectionBranch.address : undefined),
        collectionBranchPhone: checkoutPayload.collectionBranchPhone || (isBranchPickup ? selectedCollectionBranch.phone : undefined),
        preferredFulfilmentDate: preferredFulfilmentDate || undefined,
        primaryReceiptNumber,
        deliveryAddress: cleanAddress,
        deliveryState: deliveryZone.state,
        deliveryBranch: selectedCollectionBranch.name,
        acceptedPolicyAt: nowIso,
        overrideApplied: false,
        createdAt: nowIso,
      };
      const previewPayment: PaymentRecord | null =
        paymentMethod === 'bank_transfer'
          ? {
              id: checkoutPayload.createdBankPaymentId || `pay_${Date.now()}`,
              receiptNumber: primaryReceiptNumber,
              reference: cleanTransferRef,
              orderId,
              orderNumber,
              userId: profileId || user.uid,
              customerName: cleanName,
              customerEmail: user.email || '',
              amountNgn: chargeNowNgn,
              method: 'bank_transfer',
              channel: 'Direct Bank Transfer',
              status: 'PENDING_VERIFICATION',
              instalmentNumber: 1,
              verifiedBy: 'Awaiting Verification',
              createdAt: nowIso,
            }
          : null;

      window.dispatchEvent(new CustomEvent('offnot-refresh-store'));
      setCompletedReceiptModal({ order: previewOrder, payment: previewPayment });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit order.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-10">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <button
          type="button"
          onClick={() => onNavigate(isPackageMode ? 'packages' : 'shop')}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-400 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to {isPackageMode ? 'Solar Packages' : 'Product Store'}
        </button>

        {items.length > 0 && packageSelection && (
          <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setCheckoutMode('cart')}
              className={`px-3 py-1.5 rounded-md cursor-pointer ${
                !isPackageMode
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Product Cart ({items.length})
            </button>
            <button
              type="button"
              onClick={() => setCheckoutMode('package')}
              className={`px-3 py-1.5 rounded-md cursor-pointer ${
                isPackageMode
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Solar Package Plan
            </button>
          </div>
        )}
      </div>

      <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white mb-2">
        {isInstalmentOrder
          ? isPackageMode
            ? 'Solar Package Instalment Application'
            : 'Solar Product Instalment Application'
          : isPackageMode
            ? 'Solar Package Full-Payment Checkout'
            : 'Individual Solar Products Checkout'}
      </h1>
      <p className="text-sm text-slate-600 dark:text-slate-300 mb-8">
        {isInstalmentOrder
          ? `Start your weekly or monthly plan right away by paying your 1st instalment via Paystack Titan or verified bank transfer. ${STRICT_RELEASE_POLICY_COPY}`
          : `Complete full payment (${payOnceRatePct}% service charge) via Paystack Titan or verified bank transfer. ${STRICT_RELEASE_POLICY_COPY}`}
      </p>

      <form onSubmit={handlePlaceOrder} className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Customer, Plan (for Eligible Products) & Delivery Form */}
        <div className="lg:col-span-7 space-y-6 min-w-0">
          {cartInstalmentEligible && (
            <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-bold text-slate-900 dark:text-white inline-flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  Choose Pay Once or Weekly / Monthly Plan (Up to 1 Year)
                </h2>
                <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                  Eligible Order
                </span>
              </div>
              {(() => {
                const modeTabs: Array<{ id: 'full' | 'monthly' | 'weekly'; label: string }> = [
                  { id: 'full', label: `Pay Once (${payOnceRatePct}%)` },
                  ...(activeMonthlyDurations.length > 0
                    ? [{ id: 'monthly' as const, label: 'Monthly (1–12m)' }]
                    : []),
                  ...(activeWeeklyDurations.length > 0
                    ? [{ id: 'weekly' as const, label: 'Weekly (1–52w)' }]
                    : []),
                ];
                return (
                  <div
                    className={`grid gap-2 ${
                      modeTabs.length === 3
                        ? 'grid-cols-3'
                        : modeTabs.length === 2
                          ? 'grid-cols-2'
                          : 'grid-cols-1'
                    }`}
                  >
                    {modeTabs.map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => {
                          setCartPaymentFrequency(tab.id);
                          if (tab.id === 'monthly') {
                            setCartDurationCount(
                              activeMonthlyDurations.includes(cartDurationCount)
                                ? cartDurationCount
                                : activeMonthlyDurations[0] || 1
                            );
                          } else if (tab.id === 'weekly') {
                            setCartDurationCount(
                              activeWeeklyDurations.includes(cartDurationCount)
                                ? cartDurationCount
                                : activeWeeklyDurations[0] || 1
                            );
                          }
                        }}
                        className={`py-2.5 px-2 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                          cartPaymentFrequency === tab.id
                            ? 'bg-emerald-700 border-emerald-700 text-white'
                            : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                );
              })()}

              {activeMonthlyDurations.length === 0 && activeWeeklyDurations.length === 0 && (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  All instalment repayment durations are currently turned off by management. Only Pay Once ({payOnceRatePct}% service charge) is available right now.
                </p>
              )}

              {cartPaymentFrequency !== 'full' &&
                (cartPaymentFrequency === 'weekly'
                  ? activeWeeklyDurations.length > 0
                  : activeMonthlyDurations.length > 0) && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap gap-1.5">
                    {(cartPaymentFrequency === 'weekly'
                      ? activeWeeklyDurations
                      : activeMonthlyDurations
                    ).map((cnt) => {
                      const optCalc = computeAuthoritativeInstalmentPricing({
                        originalPriceNgn: effectiveSubtotalNgn,
                        paymentFrequency: cartPaymentFrequency,
                        durationCount: cnt,
                        pricingConfig: effectivePricingConfig,
                        feesNgn: deliveryFeeNgn + installationFeeNgn,
                      });
                      return (
                        <button
                          key={cnt}
                          type="button"
                          onClick={() => setCartDurationCount(cnt)}
                          className={`px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer ${
                            cartDurationCount === cnt
                              ? 'bg-orange-600 border-orange-600 text-white'
                              : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {cnt}{' '}
                          {cartPaymentFrequency === 'weekly'
                            ? cnt === 1
                              ? 'Week'
                              : 'Weeks'
                            : cnt === 1
                              ? 'Month'
                              : 'Months'}{' '}
                          ({optCalc.approvedServiceChargePercent}%)
                        </button>
                      );
                    })}
                  </div>
                  <select
                    id="checkout-duration"
                    aria-label="Select instalment plan duration"
                    value={cartDurationCount}
                    onChange={(e) => setCartDurationCount(Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                  >
                    {(cartPaymentFrequency === 'weekly'
                      ? activeWeeklyDurations
                      : activeMonthlyDurations
                    ).map((n) => {
                      const optCalc = computeAuthoritativeInstalmentPricing({
                        originalPriceNgn: effectiveSubtotalNgn,
                        paymentFrequency: cartPaymentFrequency,
                        durationCount: n,
                        pricingConfig: effectivePricingConfig,
                        feesNgn: deliveryFeeNgn + installationFeeNgn,
                      });
                      return (
                        <option key={n} value={n}>
                          {n}{' '}
                          {cartPaymentFrequency === 'weekly'
                            ? n === 1
                              ? 'Week'
                              : 'Weeks'
                            : n === 1
                              ? 'Month'
                              : 'Months'}{' '}
                          — {optCalc.approvedServiceChargePercent}% Service Charge (
                          {formatNgn(optCalc.perInstalmentNgn)}/
                          {cartPaymentFrequency === 'weekly' ? 'wk' : 'mo'})
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}
            </div>
          )}

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              1. Customer &amp; Fulfilment Details ({orderRequiresInstallation ? 'Delivery / Collection / Installation' : 'Branch Collection or Delivery'})
            </h2>

            {/* Fulfilment Mode Selector */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setFulfilmentChoice('BRANCH_PICKUP');
                  setSelectedZoneIdx(0);
                }}
                className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                  fulfilmentChoice === 'BRANCH_PICKUP'
                    ? 'border-emerald-700 bg-emerald-50/70 dark:bg-emerald-950/35'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <p className="text-xs font-extrabold text-slate-900 dark:text-white">
                  Branch Pickup Collection (₦0)
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Pick up directly at Dugbe Branch or Dalute Branch once paid &amp; verified.
                </p>
              </button>
              <button
                type="button"
                onClick={() => {
                  setFulfilmentChoice('DELIVERY');
                  if (selectedZoneIdx === 0) setSelectedZoneIdx(1);
                }}
                className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                  fulfilmentChoice === 'DELIVERY'
                    ? 'border-emerald-700 bg-emerald-50/70 dark:bg-emerald-950/35'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <p className="text-xs font-extrabold text-slate-900 dark:text-white">
                  {orderRequiresInstallation
                    ? 'Home / Business Delivery & Installation'
                    : 'Home / Business Delivery'}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {orderRequiresInstallation
                    ? 'Delivered & scheduled for engineering installation upon full payment.'
                    : 'Delivered to your specified address after full payment verification.'}
                </p>
              </button>
            </div>

            {fulfilmentChoice === 'BRANCH_PICKUP' && (
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/25 p-4 space-y-2.5">
                <label className="block text-xs font-bold text-slate-800 dark:text-slate-100">
                  Select OFFNOT ENERGY Collection Branch
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {branches.map((branch) => {
                    const selected = selectedCollectionBranch.id === branch.id;
                    return (
                      <button
                        key={branch.id}
                        type="button"
                        onClick={() => {
                          setCollectionBranchId(branch.id);
                          setDeliveryBranch(branch.name);
                        }}
                        className={`p-3 rounded-lg border text-left text-xs cursor-pointer ${
                          selected
                            ? 'border-emerald-700 bg-white dark:bg-slate-900 shadow-xs'
                            : 'border-slate-200 dark:border-slate-800 bg-white/60 dark:bg-slate-900/50'
                        }`}
                      >
                        <p className="font-extrabold text-slate-900 dark:text-white">{branch.name}</p>
                        <p className="text-slate-600 dark:text-slate-300 mt-0.5">{branch.address}</p>
                        <p className="font-mono-num font-bold text-emerald-700 dark:text-emerald-400 mt-1">
                          Tel: {branch.phone}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {fulfilmentChoice === 'DELIVERY' && savedAddresses.length > 0 && (
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                  Use a Saved Delivery Address
                </label>
                <div className="flex flex-wrap gap-2">
                  {savedAddresses.map((addr) => (
                    <button
                      key={addr.id}
                      type="button"
                      onClick={() => {
                        setCustomerName(addr.recipientName);
                        setCustomerPhone(addr.phone);
                        setDeliveryAddress(`${addr.streetAddress}, ${addr.city}, ${addr.state}`);
                      }}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 hover:border-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                    >
                      {addr.label}: {addr.city}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="checkout-full-name" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Full Name
                </label>
                <input
                  id="checkout-full-name"
                  required
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                  placeholder="Recipient full name"
                />
              </div>
              <div>
                <label htmlFor="checkout-phone" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  WhatsApp / Phone Number
                </label>
                <input
                  id="checkout-phone"
                  required
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                  placeholder="e.g. 0803..."
                />
              </div>
            </div>

            {fulfilmentChoice === 'DELIVERY' && (
              <>
                <div>
                  <label htmlFor="checkout-delivery-address" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {orderRequiresInstallation
                      ? 'Delivery & Installation Street Address'
                      : 'Delivery Street Address'}
                  </label>
                  <AddressAutocomplete
                    id="checkout-delivery-address"
                    value={deliveryAddress}
                    onChange={setDeliveryAddress}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="checkout-branch" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Coordinating OFFNOT Branch
                    </label>
                    <select
                      id="checkout-branch"
                      value={deliveryBranch}
                      onChange={(e) => {
                        setDeliveryBranch(e.target.value);
                        const matched = resolveBranchByNameOrId(e.target.value, branches);
                        if (matched) setCollectionBranchId(matched.id);
                      }}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      {branches.map((branch) => (
                        <option key={branch.id} value={branch.name}>
                          {branch.name} ({branch.phone})
                        </option>
                      ))}
                    </select>
                  </div>

                  {!isPackageMode && (
                    <div>
                      <label htmlFor="checkout-delivery-zone" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Delivery Zone
                      </label>
                      <select
                        id="checkout-delivery-zone"
                        value={safeZoneIdx}
                        onChange={(e) => setSelectedZoneIdx(Number(e.target.value))}
                        className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      >
                        {deliveryZones.filter((_, idx) => idx > 0).map((z, relIdx) => {
                          const realIdx = relIdx + 1;
                          return (
                            <option key={z.id} value={realIdx}>
                              {z.label} ({formatNgn(z.fee)})
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  )}
                </div>
              </>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
              <div>
                <label htmlFor="checkout-fulfilment-date" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {fulfilmentChoice === 'BRANCH_PICKUP'
                    ? 'Preferred Branch Collection Date (Optional)'
                    : orderRequiresInstallation
                      ? 'Preferred Installation Target Date (After Full Payment)'
                      : 'Preferred Delivery Date (After Full Payment)'}
                </label>
                <input
                  id="checkout-fulfilment-date"
                  type="date"
                  value={preferredFulfilmentDate}
                  onChange={(e) => setPreferredFulfilmentDate(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 font-mono-num"
                />
              </div>

              {orderRequiresInstallation && (
                <div>
                  <label htmlFor="checkout-site-notes" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Site Survey / Installation Notes (Optional)
                  </label>
                  <input
                    id="checkout-site-notes"
                    value={siteSurveyNotes}
                    onChange={(e) => setSiteSurveyNotes(e.target.value)}
                    placeholder="Roof type, inverter wall location, estate access"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
              )}
            </div>

            {!isPackageMode && orderRequiresInstallation && (
              <label className="flex items-center gap-2.5 pt-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeInstallation}
                  onChange={(e) => setIncludeInstallation(e.target.checked)}
                  className="w-4 h-4 accent-emerald-700"
                />
                <span>
                  Add Professional Installation Support (+{formatNgn(50000)})
                </span>
              </label>
            )}
          </div>

          {/* Payment Method Selection */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              2. {isInstalmentOrder ? 'Start Plan & Pay 1st Instalment' : 'Select Payment Method'}
            </h2>

            {isInstalmentOrder && (
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 p-4 text-xs sm:text-sm text-emerald-950 dark:text-emerald-100 space-y-1.5">
                <p className="font-bold">
                  Instant Plan Activation · No Admin Wait Required
                </p>
                <p>
                  Your <strong>{planSummaryLabel}</strong> starts immediately upon payment of your
                  1st instalment of{' '}
                  <strong className="font-mono-num">{formatNgn(firstInstalmentDueNgn)}</strong>{' '}
                  via Paystack Titan
                  {isBankTransferAllowed ? ' or Direct Bank Transfer' : ''}. Subsequent{' '}
                  {activeCalc.paymentFrequency === 'weekly' ? 'weekly' : 'monthly'} payments are
                  managed smoothly inside My Account.
                </p>
              </div>
            )}

            <AntiScamNoticeBanner compact />

            <div className="space-y-3">
              {[
                {
                  id: 'paystack' as const,
                  title: 'Paystack Titan Online Checkout (Card, Transfer, USSD)',
                  subtitle: gatewayConfig.paystackConfigured
                    ? isInstalmentOrder
                      ? `Instant activation (${gatewayConfig.mode}) · Pays ${formatNgn(firstInstalmentDueNgn)} now`
                      : `Verified Online Checkout (${gatewayConfig.mode})`
                    : isBankTransferAllowed
                      ? 'Temporarily unavailable — choose Direct Bank Transfer below'
                      : 'Temporarily unavailable — contact Customer Support on 07047053453',
                },
                ...(isBankTransferAllowed
                  ? [
                      {
                        id: 'bank_transfer' as const,
                        title: 'Direct Bank Transfer / Branch Payment Verification',
                        subtitle: isInstalmentOrder
                          ? `Transfer ${formatNgn(firstInstalmentDueNgn)} (1st instalment) & submit reference for Accounts confirmation`
                          : 'Transfer to OFFNOT ENERGY account & submit reference for Accounts Staff confirmation',
                      },
                    ]
                  : []),
              ].map((opt) => (
                <label
                  key={opt.id}
                  className={`flex items-start gap-3 p-4 rounded-xl border cursor-pointer ${
                    paymentMethod === opt.id
                      ? 'border-emerald-700 dark:border-emerald-500 bg-emerald-50/50 dark:bg-emerald-950/35'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <input
                    type="radio"
                    name="paymentMethod"
                    checked={paymentMethod === opt.id}
                    onChange={() => {
                      setPaymentMethodTouched(true);
                      setPaymentMethod(opt.id);
                    }}
                    className="mt-1 accent-emerald-700"
                  />
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      {opt.title}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {opt.subtitle}
                    </p>
                  </div>
                </label>
              ))}

              {isBankTransferAllowed && paymentMethod === 'bank_transfer' && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-4 space-y-3 text-xs">
                  <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                    <Building2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                    OFFNOT ENERGY Bank Details
                  </div>
                  <p className="text-slate-700 dark:text-slate-300">
                    Bank: <strong>{storeSettings.bankName}</strong> · Account Name:{' '}
                    <strong>{storeSettings.bankAccountName}</strong> · Account Number:{' '}
                    <strong className="font-mono-num">{storeSettings.bankAccountNumber}</strong>
                    {isInstalmentOrder && (
                      <>
                        {' '}
                        · Amount Due Now:{' '}
                        <strong className="font-mono-num text-emerald-700 dark:text-emerald-400">
                          {formatNgn(firstInstalmentDueNgn)}
                        </strong>
                      </>
                    )}
                  </p>
                  <div>
                    <label htmlFor="checkout-transfer-ref" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Bank Transfer Reference / Sender Name
                    </label>
                    <input
                      id="checkout-transfer-ref"
                      value={transferReference}
                      onChange={(e) => setTransferReference(e.target.value)}
                      placeholder="e.g. NIP-8493021 / Sender Name"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Strict Policy & Refund Summary Confirmation */}
            <div className="rounded-xl border border-orange-200 dark:border-orange-900 bg-orange-50 dark:bg-orange-950/40 p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-orange-950 dark:text-orange-200">
                <Lock className="w-4 h-4 text-orange-700 dark:text-orange-400" aria-hidden="true" />
                STRICT POLICY: PAY FULLY BEFORE DELIVERY AND INSTALLATION
              </div>
              <p className="text-[11px] text-orange-900/90 dark:text-orange-200/90 leading-relaxed">
                <strong>Refund &amp; Cancellation Policy:</strong>{' '}
                {storeSettings.refundPolicySummary || DEFAULT_REFUND_POLICY_SUMMARY}
              </p>
              <label htmlFor="checkout-accept-policy" className="flex items-start gap-2.5 text-xs text-orange-950 dark:text-orange-200 cursor-pointer">
                <input
                  id="checkout-accept-policy"
                  type="checkbox"
                  checked={acceptedPolicy}
                  onChange={(e) => setAcceptedPolicy(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-emerald-700 shrink-0"
                />
                <span>
                  I understand and agree to OFFNOT ENERGY&apos;s strict Pay Fully Before Delivery and
                  Installation policy,{' '}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      setPolicyModalTab('instalment');
                    }}
                    className="font-bold underline text-emerald-800 dark:text-emerald-300 hover:text-emerald-900 dark:hover:text-emerald-200 cursor-pointer"
                  >
                    Instalment Terms
                  </button>
                  ,{' '}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      setPolicyModalTab('returns');
                    }}
                    className="font-bold underline text-emerald-800 dark:text-emerald-300 hover:text-emerald-900 dark:hover:text-emerald-200 cursor-pointer"
                  >
                    Refund Policy
                  </button>
                  ,{' '}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      setPolicyModalTab('terms');
                    }}
                    className="font-bold underline text-emerald-800 dark:text-emerald-300 hover:text-emerald-900 dark:hover:text-emerald-200 cursor-pointer"
                  >
                    Terms &amp; Conditions
                  </button>
                  , and{' '}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      setPolicyModalTab('privacy');
                    }}
                    className="font-bold underline text-emerald-800 dark:text-emerald-300 hover:text-emerald-900 dark:hover:text-emerald-200 cursor-pointer"
                  >
                    Privacy Policy
                  </button>
                  . {STRICT_RELEASE_POLICY_COPY}
                </span>
              </label>
            </div>
          </div>

          {gatewayMessage && (
            <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-4 flex items-start gap-2.5 text-xs text-amber-950 dark:text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
              <span>{gatewayMessage}</span>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 p-4 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
        </div>

        {/* Right: Order Review Summary */}
        <div className="lg:col-span-5 lg:sticky lg:top-24 min-w-0">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5 shadow-xs">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Order Review</h2>

            {eligibleFlashSale && flashSaleDiscountNgn > 0 && (
              <div className="rounded-xl border border-orange-300 dark:border-orange-800 bg-orange-50 dark:bg-orange-950/40 p-3 space-y-1 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 font-extrabold text-orange-800 dark:text-orange-300 uppercase tracking-wide">
                    <Zap className="w-3.5 h-3.5" />
                    {eligibleFlashSale.badgeText || 'FLASH SLASH SALE'}
                  </span>
                  <span className="font-mono-num font-bold text-slate-800 dark:text-slate-100">
                    {Math.max(0, eligibleFlashSale.maxBuyers - eligibleFlashSale.claimedCount)} of{' '}
                    {eligibleFlashSale.maxBuyers} slots left
                  </span>
                </div>
                <p className="text-[11px] text-orange-900 dark:text-orange-200 leading-snug">
                  First buyers to complete verified payment claim the slash discount (−
                  {formatNgn(flashSaleDiscountNgn)} saved).
                </p>
              </div>
            )}

            {isPackageMode && packageSelection ? (
              <div className="space-y-3 text-sm">
                <div className="pb-3 border-b border-slate-100 dark:border-slate-800">
                  <p className="font-bold text-slate-900 dark:text-white">
                    {packageSelection.pkg.name}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {packageSelection.pkg.capacityKva} · {planSummaryLabel}
                  </p>
                  {packageSelection.pkg.loadCapacity && (
                    <p className="text-xs text-emerald-700 dark:text-emerald-400 mt-1.5">
                      Carries: {packageSelection.pkg.loadCapacity}
                    </p>
                  )}
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600 dark:text-slate-400">Original Package Price</span>
                  <span className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">
                    {formatNgn(packageSelection.pkg.priceNgn)}
                  </span>
                </div>
                {flashSaleDiscountNgn > 0 && (
                  <div className="flex justify-between text-orange-700 dark:text-orange-400">
                    <span>Slash Sale Savings</span>
                    <span className="font-mono-num font-semibold">
                      −{formatNgn(flashSaleDiscountNgn)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between text-orange-700 dark:text-orange-400">
                  <span>
                    Service Charge ({activeCalc.approvedServiceChargePercent}% applied once)
                  </span>
                  <span className="font-mono-num font-semibold">
                    +{formatNgn(activeCalc.serviceChargeNgn)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600 dark:text-slate-400">
                    Installation (Upon Full Payment)
                  </span>
                  <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                    Included
                  </span>
                </div>
                <div className="flex justify-between border-t border-slate-200 dark:border-slate-800 pt-3">
                  <span className="font-bold text-slate-900 dark:text-white">
                    Total Repayment Amount
                  </span>
                  <span className="text-xl font-extrabold font-mono-num text-emerald-800 dark:text-emerald-400">
                    {formatNgn(totalAmountNgn)}
                  </span>
                </div>
                {isInstalmentOrder && activeCalc.durationCount > 1 && (
                  <div className="space-y-1 text-xs text-orange-700 dark:text-orange-400 font-semibold">
                    <div className="flex justify-between">
                      <span>
                        Instalment Amount ({activeCalc.durationCount}{' '}
                        {activeCalc.paymentFrequency === 'weekly' ? 'weeks' : 'months'})
                      </span>
                      <span className="font-mono-num">
                        {formatNgn(activeCalc.periodInstalmentNgn)}/
                        {activeCalc.paymentFrequency === 'weekly' ? 'wk' : 'mo'}
                      </span>
                    </div>
                    {activeCalc.finalInstalmentNgn !== activeCalc.periodInstalmentNgn && (
                      <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-400">
                        <span>Final Period (Rounding Adjusted)</span>
                        <span className="font-mono-num">
                          {formatNgn(activeCalc.finalInstalmentNgn)}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3 text-sm">
                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-60 overflow-y-auto">
                  {items.map(({ product, quantity }) => {
                    const unitPrice = getEffectiveProductPrice(product, isInstaller);
                    return (
                      <div key={product.id} className="py-2.5 flex justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {product.name}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-num">
                            Qty {quantity} × {formatNgn(unitPrice)}
                            {isInstaller ? ' (Installer)' : ''}
                          </p>
                        </div>
                        <span className="font-bold font-mono-num text-slate-900 dark:text-slate-100 shrink-0">
                          {formatNgn(unitPrice * quantity)}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-slate-600 dark:text-slate-400">Original Product Price</span>
                    <span className="font-mono-num text-slate-900 dark:text-slate-100">
                      {formatNgn(subtotalNgn)}
                    </span>
                  </div>
                  {flashSaleDiscountNgn > 0 && (
                    <div className="flex justify-between text-orange-700 dark:text-orange-400">
                      <span>Flash Slash Discount</span>
                      <span className="font-mono-num font-semibold">
                        −{formatNgn(flashSaleDiscountNgn)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between text-orange-700 dark:text-orange-400">
                    <span>
                      Service Charge ({activeCalc.approvedServiceChargePercent}% applied once)
                    </span>
                    <span className="font-mono-num font-semibold">
                      +{formatNgn(activeCalc.serviceChargeNgn)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600 dark:text-slate-400">Delivery Charge</span>
                    <span className="font-mono-num text-slate-900 dark:text-slate-100">
                      {formatNgn(deliveryFeeNgn)}
                    </span>
                  </div>
                  {installationFeeNgn > 0 && (
                    <div className="flex justify-between">
                      <span className="text-slate-600 dark:text-slate-400">
                        Installation Support
                      </span>
                      <span className="font-mono-num text-slate-900 dark:text-slate-100">
                        {formatNgn(installationFeeNgn)}
                      </span>
                    </div>
                  )}
                </div>
                <div className="flex justify-between border-t border-slate-200 dark:border-slate-800 pt-3">
                  <span className="font-bold text-slate-900 dark:text-white">Total Repayment</span>
                  <span className="text-xl font-extrabold font-mono-num text-emerald-800 dark:text-emerald-400">
                    {formatNgn(totalAmountNgn)}
                  </span>
                </div>
                {isInstalmentOrder && activeCalc.durationCount > 1 && (
                  <div className="space-y-1 text-xs text-orange-700 dark:text-orange-400 font-semibold">
                    <div className="flex justify-between">
                      <span>
                        Instalment Amount ({activeCalc.durationCount}{' '}
                        {activeCalc.paymentFrequency === 'weekly' ? 'weeks' : 'months'})
                      </span>
                      <span className="font-mono-num">
                        {formatNgn(activeCalc.periodInstalmentNgn)}/
                        {activeCalc.paymentFrequency === 'weekly' ? 'wk' : 'mo'}
                      </span>
                    </div>
                    {activeCalc.finalInstalmentNgn !== activeCalc.periodInstalmentNgn && (
                      <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-400">
                        <span>Final Period (Rounding Adjusted)</span>
                        <span className="font-mono-num">
                          {formatNgn(activeCalc.finalInstalmentNgn)}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {isInstalmentOrder && (
              <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 p-3 flex items-center justify-between text-xs font-bold text-emerald-900 dark:text-emerald-200">
                <span>
                  1st Instalment Due Today
                </span>
                <span className="font-mono-num text-base">{formatNgn(firstInstalmentDueNgn)}</span>
              </div>
            )}

            <PolicyProtectionAccordion
              supportPhone={storeSettings.supportPhone || '07047053453'}
            />

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3.5 rounded-xl bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800 disabled:opacity-60 flex items-center justify-center gap-2 cursor-pointer"
            >
              {isInstalmentOrder ? (
                <>
                  <CreditCard className="w-4 h-4" />
                  {submitting
                    ? 'Starting Plan...'
                    : paymentMethod === 'bank_transfer'
                      ? `Submit Plan & 1st Transfer (${formatNgn(firstInstalmentDueNgn)})`
                      : `Pay 1st Instalment Now (${formatNgn(firstInstalmentDueNgn)})`}
                </>
              ) : (
                <>
                  <CreditCard className="w-4 h-4" />
                  {submitting
                    ? 'Processing Order...'
                    : `Confirm & Proceed to Payment (${formatNgn(totalAmountNgn)})`}
                </>
              )}
            </button>

            <BranchAndPaymentSecurityStrip
              compact
              supportPhone={storeSettings.supportPhone || '07047053453'}
            />

            <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 p-3.5 space-y-1.5 text-xs">
              <div className="flex items-center gap-1.5 font-bold text-emerald-900 dark:text-emerald-200">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                Verified Payment Protection
              </div>
              <ul className="space-y-1 text-[11px] text-emerald-950/90 dark:text-emerald-200/90 leading-snug list-disc pl-4">
                <li>100% Locked Price Guarantee &amp; early payoff allowed anytime.</li>
                <li>Unique gateway/bank reference &amp; official <span className="font-mono-num font-semibold">RCP-*</span> sealed receipt issued for every payment.</li>
                <li>Full chronological payment audit ledger saved permanently in My Account.</li>
              </ul>
            </div>
          </div>
        </div>
      </form>

      {policyModalTab && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs"
          onClick={() => setPolicyModalTab(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="checkout-policy-modal-title"
            className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h2
                  id="checkout-policy-modal-title"
                  className="text-lg font-extrabold text-slate-900 dark:text-white"
                >
                  {policyModalTab === 'instalment'
                    ? 'Instalment Payment & Release Terms'
                    : policyModalTab === 'returns'
                      ? 'Refund, Return & Cancellation Policy'
                      : policyModalTab === 'privacy'
                        ? 'Privacy Policy Summary (NDPA 2023)'
                        : 'Terms & Conditions'}
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  Review full terms without losing your checkout details.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close policy dialog"
                onClick={() => setPolicyModalTab(null)}
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              {(
                [
                  ['instalment', 'Instalment Terms'],
                  ['returns', 'Refund Policy'],
                  ['terms', 'Terms & Conditions'],
                  ['privacy', 'Privacy Policy'],
                ] as const
              ).map(([tab, label]) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setPolicyModalTab(tab)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                    policyModalTab === tab
                      ? 'border-emerald-700 bg-emerald-700 text-white'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {policyModalTab === 'instalment' && (
              <div className="space-y-3 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                <p>
                  <strong>Strict Pay-Before-Delivery &amp; Installation Policy:</strong>{' '}
                  {STRICT_RELEASE_POLICY_COPY}
                </p>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>
                    Approved weekly and monthly instalment plans apply the displayed service charge
                    once against the original item price (no compounding).
                  </li>
                  <li>
                    No equipment dispatch, branch pickup release, or engineering installation is
                    scheduled until 100% of the order balance is verified and cleared.
                  </li>
                  <li>
                    Every verified Paystack or bank transfer payment issues a sealed digital receipt
                    and updates your balance automatically inside My Account.
                  </li>
                </ul>
              </div>
            )}

            {policyModalTab === 'returns' && (
              <div className="space-y-3 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                <p>
                  {storeSettings.refundPolicySummary || DEFAULT_REFUND_POLICY_SUMMARY}
                </p>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>
                    Requests for refunds or cancellations must be submitted via customer support (
                    {storeSettings.supportPhone || '07047053453'} /{' '}
                    {storeSettings.supportEmail || 'offnotenergy@gmail.com'}) with your Order ID.
                  </li>
                  <li>
                    Approved refunds are returned via verified bank transfer after Accounts review
                    and reconciliation against official payment receipts.
                  </li>
                  <li>
                    Hardware warranties cover genuine manufacturing defects as specified on each
                    product or solar package sheet.
                  </li>
                </ul>
              </div>
            )}

            {policyModalTab === 'terms' && (
              <div className="space-y-3 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                <p>
                  By placing an order with OFFNOT ENERGY, you confirm that you are at least 18 years
                  old and authorized to make the purchase.
                </p>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>
                    All prices are quoted in Nigerian Naira (₦). Payment gateway transactions are
                    verified server-side before order statuses update.
                  </li>
                  <li>{STRICT_RELEASE_POLICY_COPY}</li>
                  <li>
                    Delivery timelines and installation schedules begin only after full payment
                    verification and branch coordination.
                  </li>
                </ul>
              </div>
            )}

            {policyModalTab === 'privacy' && (
              <div className="space-y-3 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                <p>
                  OFFNOT ENERGY processes your personal information strictly in line with the Nigeria
                  Data Protection Act (NDPA 2023) to fulfil your order, issue payment receipts,
                  coordinate delivery or branch pickup, and provide warranty support.
                </p>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>
                    Accounts and purchases are restricted to individuals aged 18 years or older.
                  </li>
                  <li>
                    Transactional emails (OTP verification, order receipts, payment reminders) are
                    sent to keep your order secure. Promotional emails are sent only if you opt in
                    and include a one-click unsubscribe link.
                  </li>
                  <li>
                    Optional third-party maps and address autocomplete load only after you allow
                    preference cookies.
                  </li>
                </ul>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-800 pt-4">
              <a
                href={`/?route=policies#${policyModalTab}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-bold text-emerald-700 dark:text-emerald-400 underline"
              >
                Open full policy page in new tab
              </a>
              <button
                type="button"
                onClick={() => setPolicyModalTab(null)}
                className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer"
              >
                Close &amp; Return to Checkout
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
