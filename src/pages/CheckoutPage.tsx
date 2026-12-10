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
  Zap,
} from 'lucide-react';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { AddressAutocomplete } from '../components/AddressAutocomplete';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useStore } from '../context/StoreContext';
import { auth, db } from '../firebase';
import { supabase } from '../lib/supabase';
import {
  computeAuthoritativeInstalmentPricing,
  getActiveMonthlyDurations,
  getActiveWeeklyDurations,
  STRICT_RELEASE_POLICY_COPY,
} from '../shared/instalmentPricing';
import type { Order, PageRoute, PaymentFrequency } from '../types';
import {
  calculateInstalmentPlan,
  formatNgn,
  getEffectiveProductPrice,
} from '../utils/instalments';
import { sanitizePhone, sanitizeSingleLine } from '../utils/sanitize';

interface CheckoutPageProps {
  onNavigate: (route: PageRoute) => void;
}

const DELIVERY_ZONES = [
  { label: 'Branch Pickup (Free)', fee: 0, state: 'Oyo State' },
  { label: 'Ibadan Metropolis Delivery', fee: 15000, state: 'Oyo State' },
  { label: 'Oyo / Ogun / Lagos / Osun Express', fee: 35000, state: 'South West' },
  { label: 'Nationwide Logistics Delivery', fee: 65000, state: 'Nigeria Nationwide' },
];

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
  const { storeSettings, gatewayConfig, activeFlashSales, logAndSendNotification } = useStore();

  const branches = storeSettings.branches || [];
  const defaultBranchName = branches[0]?.name || 'Dugbe Branch';

  const [customerName, setCustomerName] = useState(profile?.displayName || user?.displayName || '');
  const [customerPhone, setCustomerPhone] = useState(profile?.phone || '');
  const [deliveryAddress, setDeliveryAddress] = useState(profile?.defaultAddress || '');
  const [deliveryBranch, setDeliveryBranch] = useState(defaultBranchName);
  const [selectedZoneIdx, setSelectedZoneIdx] = useState(1);
  const [includeInstallation, setIncludeInstallation] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<'paystack' | 'flutterwave' | 'bank_transfer'>(
    gatewayConfig.paystackConfigured
      ? 'paystack'
      : gatewayConfig.flutterwaveConfigured
        ? 'flutterwave'
        : 'bank_transfer'
  );
  const [paymentMethodTouched, setPaymentMethodTouched] = useState(false);
  const [transferReference, setTransferReference] = useState('');
  const [acceptedPolicy, setAcceptedPolicy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [gatewayMessage, setGatewayMessage] = useState('');

  useEffect(() => {
    if (paymentMethodTouched) return;
    if (gatewayConfig.paystackConfigured) {
      setPaymentMethod('paystack');
    } else if (gatewayConfig.flutterwaveConfigured) {
      setPaymentMethod('flutterwave');
    }
  }, [gatewayConfig.paystackConfigured, gatewayConfig.flutterwaveConfigured, paymentMethodTouched]);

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
    }
  }, [branches, deliveryBranch]);

  const isPackageMode = Boolean(checkoutMode === 'package' && packageSelection);
  const minProductInstalmentNgn = storeSettings.minProductInstalmentNgn ?? 100000;
  const allCartItemsAllowInstalment = items.every((i) => i.product.allowInstalment !== false);
  const cartInstalmentEligible =
    !isPackageMode &&
    items.length > 0 &&
    subtotalNgn >= minProductInstalmentNgn &&
    allCartItemsAllowInstalment;

  const deliveryZone = DELIVERY_ZONES[selectedZoneIdx] || DELIVERY_ZONES[0];
  const deliveryFeeNgn = isPackageMode ? 0 : deliveryZone.fee;
  const installationFeeNgn = !isPackageMode && includeInstallation ? 50000 : 0;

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
    const active = getActiveMonthlyDurations(storeSettings.instalmentPricingConfig);
    return active.length > 0 ? active : [1, 2, 3, 4];
  }, [storeSettings.instalmentPricingConfig]);

  const activeWeeklyDurations = useMemo(() => {
    const active = getActiveWeeklyDurations(storeSettings.instalmentPricingConfig);
    return active.length > 0 ? active : [2, 4, 8, 12, 16];
  }, [storeSettings.instalmentPricingConfig]);

  // Snap invalid legacy durations in cart to an active approved option
  useEffect(() => {
    if (cartPaymentFrequency === 'monthly' && !activeMonthlyDurations.includes(cartDurationCount)) {
      setCartDurationCount(activeMonthlyDurations[0] || 1);
    } else if (cartPaymentFrequency === 'weekly' && !activeWeeklyDurations.includes(cartDurationCount)) {
      setCartDurationCount(activeWeeklyDurations[0] || 4);
    }
  }, [
    cartPaymentFrequency,
    cartDurationCount,
    activeMonthlyDurations,
    activeWeeklyDurations,
    setCartDurationCount,
  ]);

  // Determine active calculation cleanly via useMemo (always before any early returns)
  const activeCalc = useMemo(() => {
    if (isPackageMode && packageSelection) {
      const pkg = packageSelection.pkg;
      const pkgFreq: PaymentFrequency =
        packageSelection.paymentFrequency ??
        (packageSelection.durationMonths > 1 ? 'monthly' : 'full');
      const pkgCount =
        pkgFreq === 'weekly'
          ? Math.min(16, Math.max(2, packageSelection.durationCount ?? packageSelection.durationMonths * 4))
          : pkgFreq === 'monthly'
            ? Math.min(4, Math.max(1, packageSelection.durationCount ?? packageSelection.durationMonths))
            : 1;
      const discountedPkgPrice = Math.max(0, pkg.priceNgn - flashSaleDiscountNgn);
      return calculateInstalmentPlan({
        basePriceNgn: discountedPkgPrice,
        durationMonths: Math.min(4, Math.max(1, packageSelection.durationMonths)),
        paymentFrequency: pkgFreq,
        durationCount: pkgCount,
        pricingConfig: storeSettings.instalmentPricingConfig,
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
          ? Math.min(4, Math.max(1, Math.ceil(cartCount / 4)))
          : cartFreq === 'full'
            ? 1
            : cartCount,
      paymentFrequency: cartFreq,
      durationCount: cartCount,
      pricingConfig: storeSettings.instalmentPricingConfig,
      feesNgn: deliveryFeeNgn + installationFeeNgn,
    });
  }, [
    isPackageMode,
    packageSelection,
    flashSaleDiscountNgn,
    storeSettings,
    cartInstalmentEligible,
    cartPaymentFrequency,
    cartDurationCount,
    items,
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
      ? 'Pay Once (0% Service Charge)'
      : activeCalc.paymentFrequency === 'weekly'
        ? `${activeCalc.durationCount}-Week Weekly Instalment (${activeCalc.approvedServiceChargePercent}% service charge)`
        : `${activeCalc.durationCount}-Month Monthly Instalment (${activeCalc.approvedServiceChargePercent}% service charge)`;

  const decrementProductStockIfNeeded = async () => {
    if (isPackageMode) return;
    if (supabase && supabaseSchemaReady) {
      for (const item of items) {
        if (!item.product.isDemo && item.product.stock >= item.quantity) {
          try {
            await supabase.rpc('reserve_product_inventory', {
              p_product_id: item.product.id,
              p_quantity: item.quantity,
            });
          } catch {
            // non-fatal if product has not been seeded to Supabase inventory yet
          }
        }
      }
      return;
    }
    if (!auth.currentUser) return;
    for (const item of items) {
      if (!item.product.isDemo && item.product.stock >= item.quantity) {
        try {
          await updateDoc(doc(db, 'products', item.product.id), {
            stock: Math.max(0, item.product.stock - item.quantity),
            updatedAt: serverTimestamp(),
          });
        } catch {
          // ignore if demo product wasn't seeded to Firestore yet
        }
      }
    }
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setGatewayMessage('');

    const cleanName = sanitizeSingleLine(customerName, 120);
    const cleanPhone = sanitizePhone(customerPhone);
    const cleanAddress = sanitizeSingleLine(deliveryAddress, 350);
    const cleanTransferRef = sanitizeSingleLine(transferReference, 120);

    if (!cleanName) {
      setError('Please enter your full name.');
      return;
    }
    if (cleanPhone.length < 5) {
      setError('Please enter a valid phone number (at least 5 digits).');
      return;
    }
    if (cleanAddress.length < 3) {
      setError('Please enter a complete delivery street address.');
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
      if (eligibleFlashSale && auth.currentUser) {
        const liveSaleSnap = await getDoc(doc(db, 'flashSales', eligibleFlashSale.id)).catch(() => null);
        if (liveSaleSnap && liveSaleSnap.exists()) {
          const liveSale = liveSaleSnap.data() as {
            isActive?: boolean;
            status?: string;
            claimedCount?: number;
            maxBuyers?: number;
            claimedUserIds?: string[];
          };
          if (
            !liveSale.isActive ||
            liveSale.status !== 'ACTIVE' ||
            (liveSale.claimedCount || 0) >= (liveSale.maxBuyers || 0) ||
            (liveSale.claimedUserIds || []).includes(user.uid)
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

      if (paymentMethod === 'paystack' && !gatewayConfig.paystackConfigured) {
        setGatewayMessage(
          'Paystack gateway credentials are not configured yet. Please select Direct Bank Transfer for Accounts verification.'
        );
        setSubmitting(false);
        return;
      }
      if (paymentMethod === 'flutterwave' && !gatewayConfig.flutterwaveConfigured) {
        setGatewayMessage(
          'Flutterwave gateway credentials are not configured yet. Please select Direct Bank Transfer for Accounts verification.'
        );
        setSubmitting(false);
        return;
      }

      const idToken = await user.getIdToken();
      let orderId = `ord_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      let orderNumber = `OFF-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`;
      let authoritativeTotalNgn = Math.round(totalAmountNgn);
      let chargeNowNgn = Math.round(firstInstalmentDueNgn);

      if (supabase && supabaseSchemaReady && profileId) {
        // Server-authoritative order creation & pricing validation
        const checkoutRes = await fetch('/api/orders/checkout', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            orderMode: isPackageMode ? 'package' : 'cart',
            packageId: isPackageMode && packageSelection ? packageSelection.pkg.id : undefined,
            items: isPackageMode
              ? undefined
              : items.map((it) => ({ productId: it.product.id, quantity: it.quantity })),
            paymentFrequency: activeCalc.paymentFrequency,
            durationCount: activeCalc.durationCount,
            deliveryZoneIndex: selectedZoneIdx,
            includeInstallation: !isPackageMode && includeInstallation,
            customerName: cleanName,
            customerPhone: cleanPhone,
            deliveryAddress: cleanAddress,
            deliveryBranch: sanitizeSingleLine(deliveryBranch, 80),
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
        orderId = checkoutPayload.orderId;
        orderNumber = checkoutPayload.orderNumber;
        authoritativeTotalNgn = Math.round(checkoutPayload.totalAmountNgn ?? authoritativeTotalNgn);
        chargeNowNgn = Math.round(checkoutPayload.chargeNowNgn ?? chargeNowNgn);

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

        if (paymentMethod === 'flutterwave') {
          const initRes = await fetch('/api/payments/flutterwave/initialize', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({
              email: user.email,
              customerName: cleanName,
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
                `Order ${orderNumber} was logged. Flutterwave initialization could not complete; you can pay anytime from My Account.`
            );
            setSubmitting(false);
            return;
          }
          if (!isPackageMode) clearCart();
          else setPackageSelection(null);
          setActiveFlashSale(null);
          if (initPayload.authorizationUrl) {
            sessionStorage.setItem(
              'offnot_pending_flutterwave',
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

        // Bank transfer already recorded by /api/orders/checkout
        if (!isPackageMode) clearCart();
        else setPackageSelection(null);
        setActiveFlashSale(null);
      } else {
        // Legacy fallback when Supabase schema is unavailable
        const nowIso = new Date().toISOString();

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
            setGatewayMessage(
              initPayload.message ||
                'Paystack gateway credentials are not configured yet. You can submit via Direct Bank Transfer below for Accounts verification.'
            );
            setSubmitting(false);
            return;
          }
          await createOrderRecord(orderId, orderNumber, nowIso, 'UNPAID', 'AWAITING_PAYMENT');
          await decrementProductStockIfNeeded();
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

        if (paymentMethod === 'flutterwave') {
          const initRes = await fetch('/api/payments/flutterwave/initialize', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({
              email: user.email,
              customerName: cleanName,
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
            setGatewayMessage(
              initPayload.message ||
                'Flutterwave gateway credentials are not configured yet. You can submit via Direct Bank Transfer below for Accounts verification.'
            );
            setSubmitting(false);
            return;
          }
          await createOrderRecord(orderId, orderNumber, nowIso, 'UNPAID', 'AWAITING_PAYMENT');
          await decrementProductStockIfNeeded();
          if (!isPackageMode) clearCart();
          else setPackageSelection(null);
          setActiveFlashSale(null);
          if (initPayload.authorizationUrl) {
            sessionStorage.setItem(
              'offnot_pending_flutterwave',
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

        const initialPaymentStatus =
          paymentMethod === 'bank_transfer' ? 'AWAITING_VERIFICATION' : 'UNPAID';
        await createOrderRecord(orderId, orderNumber, nowIso, initialPaymentStatus, 'AWAITING_PAYMENT');
        if (paymentMethod === 'bank_transfer' && auth.currentUser) {
          const paymentId = `pay_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
          const receiptNumber = `RCP-${String(Date.now()).slice(-7)}`;
          await setDoc(doc(db, 'payments', paymentId), {
            id: paymentId,
            receiptNumber,
            reference: cleanTransferRef,
            orderId,
            orderNumber,
            userId: user.uid,
            customerName: cleanName,
            customerEmail: user.email || '',
            amountNgn: chargeNowNgn,
            method: 'bank_transfer',
            channel: 'Direct Bank Transfer',
            status: 'PENDING_VERIFICATION',
            instalmentNumber: 1,
            notes: isInstalmentOrder
              ? `1st instalment bank transfer submitted at checkout for ${orderNumber}`
              : `Submitted at checkout for ${orderNumber}`,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        await decrementProductStockIfNeeded();
        if (!isPackageMode) clearCart();
        else setPackageSelection(null);
        setActiveFlashSale(null);
      }

      const subjectLabel = isPackageMode
        ? packageSelection!.pkg.name
        : items.map((i) => `${i.product.name} (${i.quantity})`).join(', ');

      await logAndSendNotification({
        userId: profileId || user.uid,
        recipientEmail: user.email || '',
        recipientPhone: cleanPhone,
        type: isInstalmentOrder ? 'INSTALMENT_PLAN_ACTIVATED' : 'ORDER_CONFIRMATION',
        title: isInstalmentOrder
          ? `Instalment Plan Started (${orderNumber})`
          : `Order Confirmation (${orderNumber})`,
        message: isInstalmentOrder
          ? `Your ${planSummaryLabel} for ${subjectLabel} (${formatNgn(authoritativeTotalNgn)}) is active! Your 1st payment transfer of ${formatNgn(chargeNowNgn)} is awaiting Accounts verification. ${STRICT_RELEASE_POLICY_COPY}`
          : `Your OFFNOT ENERGY order ${orderNumber} totaling ${formatNgn(authoritativeTotalNgn)} has been logged (${paymentMethod === 'bank_transfer' ? 'awaiting Accounts transfer verification' : 'awaiting payment'}). ${STRICT_RELEASE_POLICY_COPY}`,
        orderId,
      });

      window.dispatchEvent(new CustomEvent('offnot-refresh-store'));
      onNavigate('account');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit order.');
    } finally {
      setSubmitting(false);
    }
  };

  async function createOrderRecord(
    orderId: string,
    orderNumber: string,
    nowIso: string,
    paymentStatus: Order['paymentStatus'],
    orderStatus: Order['orderStatus']
  ) {
    if (!user) return;
    const roundedTotal = Math.round(totalAmountNgn);

    if (supabase && supabaseSchemaReady && profileId) {
      const safeDurationMonths = isInstalmentOrder
        ? Math.min(4, Math.max(1, Math.round(activeCalc.durationMonths || 1)))
        : 1;
      const orderRow = {
        id: orderId,
        order_number: orderNumber,
        user_id: profileId,
        customer_name: sanitizeSingleLine(customerName, 120),
        customer_email: (user.email || '').slice(0, 160),
        customer_phone: sanitizePhone(customerPhone).slice(0, 32),
        order_type: isPackageMode ? 'package_order' : 'product_order',
        package_id: isPackageMode && packageSelection ? packageSelection.pkg.id : null,
        package_name:
          isPackageMode && packageSelection ? packageSelection.pkg.name.slice(0, 160) : null,
        package_original_price_ngn:
          isPackageMode && packageSelection ? Math.round(packageSelection.pkg.priceNgn) : null,
        subtotal_ngn: Math.round(isPackageMode ? packageSelection!.pkg.priceNgn : subtotalNgn),
        instalment_surcharge_ngn: Math.round(activeCalc.instalmentSurchargeNgn),
        delivery_fee_ngn: Math.round(deliveryFeeNgn),
        installation_fee_ngn: Math.round(installationFeeNgn),
        admin_charge_ngn: Math.round(activeCalc.adminChargeNgn),
        total_amount_ngn: roundedTotal,
        amount_paid_ngn: 0,
        outstanding_balance_ngn: roundedTotal,
        payment_plan: isInstalmentOrder ? 'instalment' : 'full',
        payment_frequency: isInstalmentOrder ? 'monthly' : 'full',
        duration_months: safeDurationMonths,
        initial_deposit_ngn: Math.round(activeCalc.initialDepositNgn),
        monthly_instalment_ngn: Math.round(activeCalc.periodInstalmentNgn),
        approval_status: isInstalmentOrder ? 'APPROVED' : 'NOT_REQUIRED',
        approval_notes: isInstalmentOrder
          ? 'Auto-activated at checkout; Pay-Before-Delivery strictly enforced.'
          : '',
        approved_by: isInstalmentOrder ? 'Instant Gateway Checkout' : null,
        payment_status: 'UNPAID',
        order_status: orderStatus,
        delivery_authorized: false,
        delivery_address: sanitizeSingleLine(deliveryAddress, 350),
        delivery_state: deliveryZone.state,
        delivery_branch: sanitizeSingleLine(deliveryBranch, 80),
        accepted_policy_at: nowIso,
        override_applied: false,
        flash_sale_id: eligibleFlashSale && flashSaleDiscountNgn > 0 ? eligibleFlashSale.id : null,
        flash_sale_discount_ngn:
          eligibleFlashSale && flashSaleDiscountNgn > 0 ? flashSaleDiscountNgn : 0,
      };

      const { error: ordErr } = await supabase.from('orders').insert(orderRow);
      if (ordErr) {
        throw new Error(ordErr.message);
      }

      if (!isPackageMode && items.length > 0) {
        const orderItemRows = items.map((i) => {
          const unitPriceNgn = getEffectiveProductPrice(i.product, isInstaller);
          return {
            order_id: orderId,
            product_id: i.product.id,
            product_name: i.product.name,
            model: i.product.model,
            category: i.product.category,
            quantity: i.quantity,
            unit_price_ngn: unitPriceNgn,
            line_total_ngn: unitPriceNgn * i.quantity,
          };
        });
        await supabase.from('order_items').insert(orderItemRows);
      }

      if (isInstalmentOrder) {
        const planId = `plan_${orderId}`;
        const monthlyMarkup =
          isPackageMode && packageSelection
            ? packageSelection.pkg.monthlyMarkupPercent ?? storeSettings.monthlyMarkupPercent ?? 3
            : storeSettings.monthlyMarkupPercent ?? 3;
        await supabase.from('instalment_plans').insert({
          id: planId,
          order_id: orderId,
          user_id: profileId,
          original_principal_ngn: orderRow.subtotal_ngn,
          markup_percent: monthlyMarkup,
          markup_amount_ngn: Math.round(activeCalc.instalmentSurchargeNgn),
          total_payable_ngn: roundedTotal,
          duration_months: safeDurationMonths,
          initial_deposit_ngn: Math.round(activeCalc.initialDepositNgn),
          monthly_amount_ngn: Math.round(activeCalc.periodInstalmentNgn),
          amount_paid_ngn: 0,
          remaining_balance_ngn: roundedTotal,
          status: 'ACTIVE',
          next_due_date: activeCalc.nextPaymentDueDate || nowIso.split('T')[0],
        });

        const milestoneRows = (activeCalc.schedule || []).slice(0, 4).map((m, idx) => ({
          id: `inst_${orderId}_${idx + 1}`,
          plan_id: planId,
          order_id: orderId,
          user_id: profileId,
          instalment_number: m.instalmentNumber || idx + 1,
          label: m.label || `Instalment ${idx + 1}`,
          due_date: m.dueDate || nowIso.split('T')[0],
          amount_due_ngn: Math.round(m.amountNgn || 0),
          amount_paid_ngn: 0,
          status: 'PENDING',
        }));
        if (milestoneRows.length > 0) {
          await supabase.from('instalment_payments').insert(milestoneRows);
        }
      }

      await supabase.from('delivery_records').insert({
        order_id: orderId,
        user_id: profileId,
        recipient_name: orderRow.customer_name,
        recipient_phone: orderRow.customer_phone,
        delivery_address: orderRow.delivery_address,
        delivery_state: orderRow.delivery_state,
        branch: orderRow.delivery_branch,
        status: 'LOCKED_UNPAID',
      });

      if (isPackageMode && packageSelection) {
        await supabase.from('installation_bookings').insert({
          order_id: orderId,
          user_id: profileId,
          package_id: packageSelection.pkg.id,
          status: 'LOCKED_UNPAID',
        });
      }
      return;
    }

    if (!auth.currentUser) {
      throw new Error(
        'Database tables are not initialized in Supabase yet. Please execute the SQL migrations in your Supabase SQL Editor first to place orders.'
      );
    }

    try {
      const payload: Record<string, unknown> = {
        id: orderId,
        orderNumber,
        userId: user.uid,
        customerName: sanitizeSingleLine(customerName, 120),
        customerEmail: user.email || '',
        customerPhone: sanitizePhone(customerPhone).slice(0, 32),
        orderType: isPackageMode ? 'package_order' : 'product_order',
        subtotalNgn: Math.round(isPackageMode ? packageSelection!.pkg.priceNgn : subtotalNgn),
        deliveryFeeNgn: Math.round(deliveryFeeNgn),
        installationFeeNgn: Math.round(installationFeeNgn),
        instalmentSurchargeNgn: Math.round(activeCalc.instalmentSurchargeNgn),
        adminChargeNgn: Math.round(activeCalc.adminChargeNgn),
        totalAmountNgn: roundedTotal,
        amountPaidNgn: 0,
        outstandingBalanceNgn: roundedTotal,
        paymentPlan: isInstalmentOrder ? 'instalment' : 'full',
        paymentFrequency: activeCalc.paymentFrequency,
        durationCount: activeCalc.durationCount,
        durationMonths: activeCalc.durationMonths,
        monthlyInstalmentNgn: Math.round(activeCalc.periodInstalmentNgn),
        initialDepositNgn: Math.round(activeCalc.initialDepositNgn),
        approvalStatus: isInstalmentOrder ? 'APPROVED' : 'NOT_REQUIRED',
        ...(isInstalmentOrder
          ? {
              approvedBy: 'Instant Gateway Checkout',
              approvalNotes: 'Auto-activated at checkout; Pay-Before-Delivery strictly enforced.',
            }
          : {}),
        paymentStatus,
        orderStatus,
        deliveryAuthorized: false,
        deliveryAddress: sanitizeSingleLine(deliveryAddress, 350),
        deliveryState: deliveryZone.state,
        deliveryBranch: sanitizeSingleLine(deliveryBranch, 80),
        nextPaymentDueDate: isInstalmentOrder
          ? activeCalc.nextPaymentDueDate
          : nowIso.split('T')[0],
        acceptedPolicyAt: nowIso,
        ...(eligibleFlashSale && flashSaleDiscountNgn > 0
          ? {
              flashSaleId: eligibleFlashSale.id,
              flashSaleDiscountNgn,
            }
          : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      if (isInstalmentOrder || isPackageMode) {
        payload.schedule = activeCalc.schedule;
      }

      if (isPackageMode && packageSelection) {
        payload.packageId = packageSelection.pkg.id;
        payload.packageName = packageSelection.pkg.name.slice(0, 160);
        payload.items = [];
      } else {
        payload.items = items.map((i) => {
          const unitPriceNgn = getEffectiveProductPrice(i.product, isInstaller);
          return {
            productId: i.product.id,
            name: i.product.name,
            model: i.product.model,
            category: i.product.category,
            quantity: i.quantity,
            unitPriceNgn,
            lineTotalNgn: unitPriceNgn * i.quantity,
          };
        });
      }

      await setDoc(doc(db, 'orders', orderId), payload);
    } catch (err) {
      throw new Error(err instanceof Error ? err.message : 'Unable to save order.');
    }
  }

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
          ? `Start your weekly or monthly plan right away by paying your 1st instalment via Paystack, Flutterwave, or bank transfer. ${STRICT_RELEASE_POLICY_COPY}`
          : `Complete full payment (0% service charge) via online gateway or verified bank transfer. ${STRICT_RELEASE_POLICY_COPY}`}
      </p>

      <form onSubmit={handlePlaceOrder} className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Customer, Plan (for Eligible Products) & Delivery Form */}
        <div className="lg:col-span-7 space-y-6 min-w-0">
          {cartInstalmentEligible && (
            <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-bold text-slate-900 dark:text-white inline-flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  Choose Pay Once or Weekly / Monthly Plan (Up to 4 Months)
                </h2>
                <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                  Eligible Order
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'full', label: 'Pay Once (0%)' },
                    { id: 'monthly', label: 'Monthly (1–4m)' },
                    { id: 'weekly', label: 'Weekly (2–16w)' },
                  ] as const
                ).map((tab) => (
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
                            : activeWeeklyDurations[0] || 4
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

              {cartPaymentFrequency !== 'full' && (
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
                        pricingConfig: storeSettings.instalmentPricingConfig,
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
                            ? 'Weeks'
                            : cnt === 1
                              ? 'Month'
                              : 'Months'}{' '}
                          ({optCalc.approvedServiceChargePercent}%)
                        </button>
                      );
                    })}
                  </div>
                  <select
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
                        pricingConfig: storeSettings.instalmentPricingConfig,
                        feesNgn: deliveryFeeNgn + installationFeeNgn,
                      });
                      return (
                        <option key={n} value={n}>
                          {n}{' '}
                          {cartPaymentFrequency === 'weekly'
                            ? 'Weeks'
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
              1. Customer &amp; Delivery Details
            </h2>

            {savedAddresses.length > 0 && (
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
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Full Name
                </label>
                <input
                  required
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                  placeholder="Recipient full name"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  WhatsApp / Phone Number
                </label>
                <input
                  required
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                  placeholder="e.g. 0803..."
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Delivery &amp; Installation Street Address
              </label>
              <AddressAutocomplete value={deliveryAddress} onChange={setDeliveryAddress} />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Coordinating OFFNOT Branch
                </label>
                <select
                  value={deliveryBranch}
                  onChange={(e) => setDeliveryBranch(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  {branches.map((branch) => (
                    <option key={branch.id} value={branch.name}>
                      {branch.name} ({branch.address})
                    </option>
                  ))}
                </select>
              </div>

              {!isPackageMode && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Delivery Zone
                  </label>
                  <select
                    value={selectedZoneIdx}
                    onChange={(e) => setSelectedZoneIdx(Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    {DELIVERY_ZONES.map((z, idx) => (
                      <option key={z.label} value={idx}>
                        {z.label} ({z.fee === 0 ? 'Free' : formatNgn(z.fee)})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {!isPackageMode && (
              <label className="flex items-center gap-2.5 pt-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeInstallation}
                  onChange={(e) => setIncludeInstallation(e.target.checked)}
                  className="w-4 h-4 accent-emerald-700"
                />
                <span>
                  Add Optional Professional Installation Support (+{formatNgn(50000)})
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
                  through Paystack, Flutterwave, or Direct Bank Transfer. Subsequent{' '}
                  {activeCalc.paymentFrequency === 'weekly' ? 'weekly' : 'monthly'} payments are
                  managed smoothly inside My Account.
                </p>
              </div>
            )}

            <div className="space-y-3">
              {[
                {
                  id: 'paystack' as const,
                  title: 'Paystack Online Checkout (Card, Bank Transfer, USSD)',
                  subtitle: gatewayConfig.paystackConfigured
                    ? isInstalmentOrder
                      ? `Instant activation (${gatewayConfig.mode}) · Pays ${formatNgn(firstInstalmentDueNgn)} now`
                      : `Sandbox/Live Verified (${gatewayConfig.mode})`
                    : 'Requires PAYSTACK_SECRET_KEY & VITE_PAYSTACK_PUBLIC_KEY in Secrets',
                },
                {
                  id: 'flutterwave' as const,
                  title: 'Flutterwave Online Checkout',
                  subtitle: gatewayConfig.flutterwaveConfigured
                    ? isInstalmentOrder
                      ? `Instant activation (${gatewayConfig.mode}) · Pays ${formatNgn(firstInstalmentDueNgn)} now`
                      : `Gateway Ready (${gatewayConfig.mode})`
                    : 'Requires FLUTTERWAVE_SECRET_KEY & VITE_FLUTTERWAVE_PUBLIC_KEY in Secrets',
                },
                {
                  id: 'bank_transfer' as const,
                  title: 'Direct Bank Transfer / Branch Payment Verification',
                  subtitle: isInstalmentOrder
                    ? `Transfer ${formatNgn(firstInstalmentDueNgn)} (1st instalment) & submit reference for Accounts confirmation`
                    : 'Transfer to OFFNOT ENERGY account & submit reference for Accounts Staff confirmation',
                },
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

              {paymentMethod === 'bank_transfer' && (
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
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Bank Transfer Reference / Sender Name
                    </label>
                    <input
                      value={transferReference}
                      onChange={(e) => setTransferReference(e.target.value)}
                      placeholder="e.g. NIP-8493021 / Sender Name"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Strict Policy Confirmation */}
            <div className="rounded-xl border border-orange-200 dark:border-orange-900 bg-orange-50 dark:bg-orange-950/40 p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-orange-950 dark:text-orange-200">
                <Lock className="w-4 h-4 text-orange-700 dark:text-orange-400" />
                STRICT POLICY: PAY FULLY BEFORE DELIVERY AND INSTALLATION
              </div>
              <label className="flex items-start gap-2.5 text-xs text-orange-950 dark:text-orange-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={acceptedPolicy}
                  onChange={(e) => setAcceptedPolicy(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-emerald-700"
                />
                <span>
                  I understand and agree to OFFNOT ENERGY&apos;s strict Pay Fully Before Delivery and
                  Installation policy and Instalment Terms. {STRICT_RELEASE_POLICY_COPY}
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

            <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 p-3.5 space-y-1.5 text-xs">
              <div className="flex items-center gap-1.5 font-bold text-emerald-900 dark:text-emerald-200">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                Verified Payment Protection
              </div>
              <ul className="space-y-1 text-[11px] text-emerald-950/90 dark:text-emerald-200/90 leading-snug list-disc pl-4">
                <li>Unique gateway/bank reference &amp; official <span className="font-mono-num font-semibold">RCP-*</span> sealed receipt issued for every payment.</li>
                <li>Full chronological payment audit ledger saved permanently in My Account.</li>
                <li>Physical branch support at Ibadan ({storeSettings.supportPhone || '07047053453'}).</li>
              </ul>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
}
