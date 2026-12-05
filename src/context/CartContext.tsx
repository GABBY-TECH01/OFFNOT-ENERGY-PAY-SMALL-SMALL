import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { CartItem, FlashSale, PaymentFrequency, Product, SolarPackage } from '../types';
import { getEffectiveProductPrice } from '../utils/instalments';
import { useAuth } from './AuthContext';
import { useStore } from './StoreContext';

export interface PackageCheckoutSelection {
  pkg: SolarPackage;
  durationMonths: number;
  paymentFrequency?: PaymentFrequency;
  durationCount?: number;
}

interface StoredWishlist {
  productIds: string[];
  packageIds: string[];
}

interface CartContextValue {
  items: CartItem[];
  itemCount: number;
  subtotalNgn: number;
  isDrawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
  addToCart: (product: Product, quantity?: number, openDrawer?: boolean) => void;
  updateQuantity: (productId: string, quantity: number) => void;
  removeFromCart: (productId: string) => void;
  clearCart: () => void;
  reconcileWithCatalog: (products: Product[], packages?: SolarPackage[]) => void;
  packageSelection: PackageCheckoutSelection | null;
  setPackageSelection: (sel: PackageCheckoutSelection | null) => void;
  cartPaymentFrequency: PaymentFrequency;
  setCartPaymentFrequency: (freq: PaymentFrequency) => void;
  cartDurationCount: number;
  setCartDurationCount: (count: number) => void;
  checkoutMode: 'cart' | 'package';
  setCheckoutMode: (mode: 'cart' | 'package') => void;
  activeFlashSale: FlashSale | null;
  setActiveFlashSale: (sale: FlashSale | null) => void;
  wishlistProducts: Product[];
  wishlistPackages: SolarPackage[];
  wishlistCount: number;
  isProductWishlisted: (productId: string) => boolean;
  isPackageWishlisted: (packageId: string) => boolean;
  toggleWishlistProduct: (productId: string) => void;
  toggleWishlistPackage: (packageId: string) => void;
}

const CART_STORAGE_KEY = 'offnot_energy_cart_v1';
const CHECKOUT_META_KEY = 'offnot_energy_checkout_meta_v1';
const WISHLIST_KEY_PREFIX = 'offnot_energy_wishlist_v1_';

interface PersistedCheckoutMeta {
  packageSelection: PackageCheckoutSelection | null;
  cartPaymentFrequency: PaymentFrequency;
  cartDurationCount: number;
  checkoutMode: 'cart' | 'package';
  activeFlashSaleId: string | null;
}

function readCheckoutMeta(): Partial<PersistedCheckoutMeta> {
  try {
    const raw = sessionStorage.getItem(CHECKOUT_META_KEY);
    if (raw) return JSON.parse(raw) as Partial<PersistedCheckoutMeta>;
  } catch {
    // ignore storage read error
  }
  return {};
}

function readWishlistStorage(key: string): StoredWishlist {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredWishlist>;
      return {
        productIds: Array.isArray(parsed.productIds) ? parsed.productIds : [],
        packageIds: Array.isArray(parsed.packageIds) ? parsed.packageIds : [],
      };
    }
  } catch {
    // ignore storage read error
  }
  return { productIds: [], packageIds: [] };
}

const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({ children }: { children: React.ReactNode }) {
  const { user, isInstaller } = useAuth();
  const { products, packages, activeFlashSales } = useStore();
  const [rawItems, setRawItems] = useState<CartItem[]>(() => {
    try {
      const raw = localStorage.getItem(CART_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore storage read error
    }
    return [];
  });

  const wishlistStorageKey = `${WISHLIST_KEY_PREFIX}${user?.uid || 'guest'}`;
  const [wishlistIds, setWishlistIds] = useState<StoredWishlist>(() =>
    readWishlistStorage(wishlistStorageKey)
  );

  useEffect(() => {
    setWishlistIds(readWishlistStorage(wishlistStorageKey));
  }, [wishlistStorageKey]);

  useEffect(() => {
    try {
      localStorage.setItem(wishlistStorageKey, JSON.stringify(wishlistIds));
    } catch {
      // ignore storage write error
    }
  }, [wishlistStorageKey, wishlistIds]);

  const [initialMeta] = useState(() => readCheckoutMeta());
  const [isDrawerOpen, setDrawerOpen] = useState(false);
  const [rawPackageSelection, setRawPackageSelection] = useState<PackageCheckoutSelection | null>(
    () => initialMeta.packageSelection || null
  );
  const [cartPaymentFrequency, setCartPaymentFrequency] = useState<PaymentFrequency>(
    () => initialMeta.cartPaymentFrequency || 'full'
  );
  const [cartDurationCount, setCartDurationCount] = useState<number>(
    () => initialMeta.cartDurationCount || 3
  );
  const [checkoutMode, setCheckoutMode] = useState<'cart' | 'package'>(
    () => initialMeta.checkoutMode || 'cart'
  );
  const [rawFlashSale, setRawFlashSale] = useState<FlashSale | null>(null);
  const [persistedFlashSaleId, setPersistedFlashSaleId] = useState<string | null>(
    () => initialMeta.activeFlashSaleId || null
  );

  const setActiveFlashSale = useCallback((sale: FlashSale | null) => {
    setRawFlashSale(sale);
    setPersistedFlashSaleId(sale ? sale.id : null);
  }, []);

  const activeFlashSale = useMemo<FlashSale | null>(() => {
    const targetId = rawFlashSale?.id || persistedFlashSaleId;
    if (!targetId) return null;
    const live = activeFlashSales.find((s) => s.id === targetId);
    if (live) return live;
    if (
      rawFlashSale &&
      rawFlashSale.isActive &&
      rawFlashSale.status === 'ACTIVE' &&
      (rawFlashSale.claimedCount || 0) < (rawFlashSale.maxBuyers || 1)
    ) {
      return rawFlashSale;
    }
    return null;
  }, [rawFlashSale, persistedFlashSaleId, activeFlashSales]);

  useEffect(() => {
    try {
      const payload: PersistedCheckoutMeta = {
        packageSelection: rawPackageSelection,
        cartPaymentFrequency,
        cartDurationCount,
        checkoutMode,
        activeFlashSaleId: persistedFlashSaleId,
      };
      sessionStorage.setItem(CHECKOUT_META_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage write error
    }
  }, [rawPackageSelection, cartPaymentFrequency, cartDurationCount, checkoutMode, persistedFlashSaleId]);

  // Clear cart state & persisted storage on logout or account switch (keep guest cart on guest->sign-in)
  const prevUidRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const currentUid = user?.uid ?? null;
    const prevUid = prevUidRef.current;
    prevUidRef.current = currentUid;
    if (typeof prevUid === 'string' && prevUid.length > 0 && currentUid !== prevUid) {
      setRawItems([]);
      setRawPackageSelection(null);
      setCartPaymentFrequency('full');
      setCheckoutMode('cart');
      setActiveFlashSale(null);
      setDrawerOpen(false);
      try {
        localStorage.removeItem(CART_STORAGE_KEY);
        sessionStorage.removeItem(CHECKOUT_META_KEY);
      } catch {
        // ignore storage remove error
      }
    }
  }, [user?.uid, setActiveFlashSale]);

  useEffect(() => {
    const handleClearCart = () => {
      setRawItems([]);
      setRawPackageSelection(null);
      setCartPaymentFrequency('full');
      setCheckoutMode('cart');
      setActiveFlashSale(null);
      setDrawerOpen(false);
      try {
        localStorage.removeItem(CART_STORAGE_KEY);
        sessionStorage.removeItem(CHECKOUT_META_KEY);
      } catch {
        // ignore storage remove error
      }
    };
    window.addEventListener('offnot-clear-cart', handleClearCart);
    return () => window.removeEventListener('offnot-clear-cart', handleClearCart);
  }, [setActiveFlashSale]);

  // Hydrate cart items live from StoreContext so admin edits (price, stock, image, name, publish status) propagate immediately
  const items = useMemo<CartItem[]>(() => {
    if (products.length === 0) return rawItems;
    const byId = new Map(products.map((p) => [p.id, p]));
    const resolved: CartItem[] = [];
    for (const entry of rawItems) {
      const live = byId.get(entry.product.id);
      if (!live) continue;
      if (!live.isPublished || live.stock <= 0) continue;
      const qty = Math.min(live.stock, Math.max(1, entry.quantity));
      resolved.push({ product: live, quantity: qty });
    }
    return resolved;
  }, [rawItems, products]);

  // Hydrate selected package live from StoreContext
  const packageSelection = useMemo<PackageCheckoutSelection | null>(() => {
    if (!rawPackageSelection) return null;
    if (packages.length === 0) return rawPackageSelection;
    const livePkg = packages.find((p) => p.id === rawPackageSelection.pkg.id);
    if (!livePkg || !livePkg.isPublished) return null;
    return { ...rawPackageSelection, pkg: livePkg };
  }, [rawPackageSelection, packages]);

  const wishlistProducts = useMemo<Product[]>(() => {
    const idSet = new Set(wishlistIds.productIds);
    return products.filter((p) => p.isPublished && idSet.has(p.id));
  }, [products, wishlistIds.productIds]);

  const wishlistPackages = useMemo<SolarPackage[]>(() => {
    const idSet = new Set(wishlistIds.packageIds);
    return packages.filter((p) => p.isPublished && idSet.has(p.id));
  }, [packages, wishlistIds.packageIds]);

  const wishlistCount = wishlistProducts.length + wishlistPackages.length;

  useEffect(() => {
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items));
    } catch {
      // ignore storage write error
    }
  }, [items]);

  const addToCart = (product: Product, quantity = 1, openDrawer = true) => {
    const liveProduct = products.find((p) => p.id === product.id) || product;
    if (liveProduct.stock <= 0) return;
    setRawItems((prev) => {
      const existing = prev.find((i) => i.product.id === liveProduct.id);
      if (existing) {
        const nextQty = Math.min(liveProduct.stock, existing.quantity + quantity);
        return prev.map((i) =>
          i.product.id === liveProduct.id ? { ...i, product: liveProduct, quantity: nextQty } : i
        );
      }
      return [
        ...prev,
        { product: liveProduct, quantity: Math.min(liveProduct.stock, Math.max(1, quantity)) },
      ];
    });
    if (openDrawer) {
      setDrawerOpen(true);
    }
  };

  const updateQuantity = (productId: string, quantity: number) => {
    if (quantity <= 0) {
      removeFromCart(productId);
      return;
    }
    const liveProduct = products.find((p) => p.id === productId);
    setRawItems((prev) =>
      prev.map((i) => {
        if (i.product.id !== productId) return i;
        const maxStock = liveProduct ? liveProduct.stock : i.product.stock;
        return {
          product: liveProduct || i.product,
          quantity: Math.min(maxStock, quantity),
        };
      })
    );
  };

  const removeFromCart = (productId: string) => {
    setRawItems((prev) => prev.filter((i) => i.product.id !== productId));
  };

  const clearCart = () => {
    setRawItems([]);
    setRawPackageSelection(null);
    setCartPaymentFrequency('full');
    setCheckoutMode('cart');
    setActiveFlashSale(null);
    try {
      localStorage.removeItem(CART_STORAGE_KEY);
      sessionStorage.removeItem(CHECKOUT_META_KEY);
    } catch {
      // ignore storage remove error
    }
  };

  const reconcileWithCatalog = useCallback(
    (_latestProducts: Product[], _latestPackages?: SolarPackage[]) => {
      // Live synchronization is automatically derived via useMemo against StoreContext
    },
    []
  );

  const isProductWishlisted = useCallback(
    (productId: string) => wishlistIds.productIds.includes(productId),
    [wishlistIds.productIds]
  );

  const isPackageWishlisted = useCallback(
    (packageId: string) => wishlistIds.packageIds.includes(packageId),
    [wishlistIds.packageIds]
  );

  const toggleWishlistProduct = useCallback((productId: string) => {
    setWishlistIds((prev) => ({
      ...prev,
      productIds: prev.productIds.includes(productId)
        ? prev.productIds.filter((id) => id !== productId)
        : [productId, ...prev.productIds],
    }));
  }, []);

  const toggleWishlistPackage = useCallback((packageId: string) => {
    setWishlistIds((prev) => ({
      ...prev,
      packageIds: prev.packageIds.includes(packageId)
        ? prev.packageIds.filter((id) => id !== packageId)
        : [packageId, ...prev.packageIds],
    }));
  }, []);

  const itemCount = items.reduce((acc, i) => acc + i.quantity, 0);
  const subtotalNgn = items.reduce(
    (acc, i) => acc + getEffectiveProductPrice(i.product, isInstaller) * i.quantity,
    0
  );

  return (
    <CartContext.Provider
      value={{
        items,
        itemCount,
        subtotalNgn,
        isDrawerOpen,
        setDrawerOpen,
        addToCart,
        updateQuantity,
        removeFromCart,
        clearCart,
        reconcileWithCatalog,
        packageSelection,
        setPackageSelection: setRawPackageSelection,
        cartPaymentFrequency,
        setCartPaymentFrequency,
        cartDurationCount,
        setCartDurationCount,
        checkoutMode,
        setCheckoutMode,
        activeFlashSale,
        setActiveFlashSale,
        wishlistProducts,
        wishlistPackages,
        wishlistCount,
        isProductWishlisted,
        isPackageWishlisted,
        toggleWishlistProduct,
        toggleWishlistPackage,
      }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used inside CartProvider');
  return ctx;
}
