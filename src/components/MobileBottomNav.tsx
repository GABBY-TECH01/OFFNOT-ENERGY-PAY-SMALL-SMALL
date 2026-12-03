import React from 'react';
import { Heart, ShoppingBag, ShoppingCart, Sun, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useStore } from '../context/StoreContext';
import type { PageRoute } from '../types';

interface MobileBottomNavProps {
  currentRoute: PageRoute;
  onNavigate: (route: PageRoute) => void;
}

export function MobileBottomNav({ currentRoute, onNavigate }: MobileBottomNavProps) {
  const { user, isStaff } = useAuth();
  const { itemCount, wishlistCount, setDrawerOpen } = useCart();
  const { customerOrders, customerNotifications } = useStore();

  // Hide on admin, checkout, and auth to leave full vertical room for primary form CTAs
  if (currentRoute === 'admin' || currentRoute === 'checkout' || currentRoute === 'auth') {
    return null;
  }

  const overdueOrDueCount = user
    ? customerOrders.filter(
        (o) =>
          o.outstandingBalanceNgn > 0 &&
          o.approvalStatus !== 'PENDING_APPROVAL' &&
          o.orderStatus !== 'CANCELLED' &&
          o.orderStatus !== 'REJECTED' &&
          o.orderStatus !== 'REFUNDED'
      ).length
    : 0;
  const accountBadge = user ? Math.min(99, overdueOrDueCount + (customerNotifications.length > 0 ? 1 : 0)) : 0;

  const navItems: {
    id: string;
    label: string;
    active: boolean;
    badge?: number;
    onClick: () => void;
    Icon: typeof ShoppingBag;
    filled?: boolean;
  }[] = [
    {
      id: 'shop',
      label: 'Shop',
      active: currentRoute === 'home' || currentRoute === 'shop' || currentRoute === 'product-detail',
      onClick: () => onNavigate('shop'),
      Icon: ShoppingBag,
    },
    {
      id: 'packages',
      label: 'Packages',
      active: currentRoute === 'packages' || currentRoute === 'package-detail',
      onClick: () => onNavigate('packages'),
      Icon: Sun,
    },
    {
      id: 'cart',
      label: 'Cart',
      active: false,
      badge: itemCount,
      onClick: () => setDrawerOpen(true),
      Icon: ShoppingCart,
    },
    {
      id: 'wishlist',
      label: 'Wishlist',
      active: currentRoute === 'wishlist',
      badge: wishlistCount,
      onClick: () => onNavigate('wishlist'),
      Icon: Heart,
      filled: currentRoute === 'wishlist',
    },
    {
      id: 'account',
      label: isStaff ? 'Portal' : 'Account',
      active: currentRoute === 'account',
      badge: accountBadge,
      onClick: () => onNavigate('account'),
      Icon: User,
    },
  ];

  return (
    <nav
      aria-label="Mobile Navigation"
      className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-[env(safe-area-inset-bottom)] no-print"
    >
      <div className="grid grid-cols-5 h-14 items-center">
        {navItems.map(({ id, label, active, badge, onClick, Icon, filled }) => (
          <button
            key={id}
            type="button"
            onClick={onClick}
            className={`relative h-full min-h-[44px] flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
              active
                ? 'text-emerald-700 dark:text-emerald-400 font-bold'
                : 'text-slate-500 dark:text-slate-400 font-medium'
            }`}
          >
            <div className="relative">
              <Icon
                className={`w-5 h-5 ${filled && active ? 'fill-emerald-700 dark:fill-emerald-400' : ''}`}
                strokeWidth={active ? 2.25 : 1.75}
              />
              {typeof badge === 'number' && badge > 0 && (
                <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-orange-600 text-white text-[9px] font-extrabold flex items-center justify-center font-mono-num leading-none">
                  {badge > 99 ? '99+' : badge}
                </span>
              )}
            </div>
            <span className="text-[10px] tracking-tight leading-none">{label}</span>
            {active && (
              <span className="w-1 h-1 rounded-full bg-emerald-700 dark:bg-emerald-400 mt-0.5" />
            )}
          </button>
        ))}
      </div>
    </nav>
  );
}
