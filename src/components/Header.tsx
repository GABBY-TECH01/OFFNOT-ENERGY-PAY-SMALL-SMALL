import React, { useState } from 'react';
import {
  Heart,
  LogOut,
  Menu,
  MessageCircle,
  Moon,
  Shield,
  ShoppingCart,
  Sun,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useStore } from '../context/StoreContext';
import { useTheme } from '../context/ThemeContext';
import type { PageRoute } from '../types';
import { buildWhatsAppLink } from '../utils/instalments';
import { sanitizeAssetImageUrl } from '../utils/sanitize';

interface HeaderProps {
  currentRoute: PageRoute;
  onNavigate: (route: PageRoute) => void;
}

const NAV_ITEMS: { label: string; route: PageRoute }[] = [
  { label: 'Home', route: 'home' },
  { label: 'Shop', route: 'shop' },
  { label: 'Solar Packages', route: 'packages' },
  { label: 'How It Works', route: 'how-it-works' },
  { label: 'Our Services', route: 'services' },
  { label: 'About Us', route: 'about' },
  { label: 'Contact Us', route: 'contact' },
];

export function Header({ currentRoute, onNavigate }: HeaderProps) {
  const { user, isStaff, isSuperAdmin, logout } = useAuth();
  const { itemCount, wishlistCount, setDrawerOpen } = useCart();
  const { logoUrl, storeSettings } = useStore();
  const { isDark, toggleTheme } = useTheme();
  const [mobileOpen, setMobileOpen] = useState(false);
  const supportPhone = storeSettings.supportPhone || '07047053453';
  const supportWa = storeSettings.supportWhatsApp || supportPhone;

  const handleNav = (route: PageRoute) => {
    onNavigate(route);
    setMobileOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleLogout = async () => {
    setMobileOpen(false);
    try {
      await logout();
    } catch {
      // ignore signOut race conditions
    }
    onNavigate('home');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <header className="sticky top-0 z-40 bg-white/95 dark:bg-slate-950/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 no-print">
      <div className="w-full max-w-[1760px] mx-auto px-3 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
        {/* Dynamic Brand Logo (controlled by Super Admin in Admin Dashboard) */}
        <button
          type="button"
          onClick={() => handleNav('home')}
          className="flex items-center gap-2 shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 rounded-lg bg-white p-1"
          aria-label="OFFNOT ENERGY Home"
        >
          <img
            src={sanitizeAssetImageUrl(logoUrl, '/assets/offnot-logo.jpg')}
            alt="OFFNOT ENERGY Logo"
            fetchPriority="high"
            decoding="async"
            onError={(e) => {
              const img = e.currentTarget;
              if (!img.src.endsWith('/assets/offnot-logo.jpg')) {
                img.src = '/assets/offnot-logo.jpg';
              }
            }}
            className="h-8 sm:h-10 w-auto max-w-[126px] sm:max-w-none object-contain"
          />
        </button>

        {/* Desktop Navigation */}
        <nav className="hidden lg:flex items-center gap-3 xl:gap-5 text-xs xl:text-sm font-medium text-slate-700 dark:text-slate-200">
          {NAV_ITEMS.map((item) => {
            const active =
              currentRoute === item.route ||
              (item.route === 'packages' && currentRoute === 'package-detail') ||
              (item.route === 'shop' && currentRoute === 'product-detail');
            return (
              <button
                key={item.route}
                type="button"
                onClick={() => handleNav(item.route)}
                className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                  active
                    ? 'border-emerald-700 dark:border-emerald-400 text-emerald-800 dark:text-emerald-300 font-semibold'
                    : 'border-transparent hover:text-emerald-700 dark:hover:text-emerald-300'
                }`}
              >
                {item.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => handleNav('account')}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
              currentRoute === 'account'
                ? 'border-emerald-700 dark:border-emerald-400 text-emerald-800 dark:text-emerald-300 font-semibold'
                : 'border-transparent hover:text-emerald-700 dark:hover:text-emerald-300'
            }`}
          >
            My Account
          </button>
        </nav>

        {/* Actions */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <a
            href={buildWhatsAppLink(
              'Hello OFFNOT ENERGY, I would like assistance with solar products and instalment packages.',
              supportWa
            )}
            target="_blank"
            rel="noopener noreferrer"
            className="hidden md:inline-flex items-center gap-1.5 px-2.5 xl:px-3 py-2 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 text-xs font-semibold hover:bg-emerald-100 dark:hover:bg-emerald-900/70 transition-colors whitespace-nowrap shrink-0"
          >
            <MessageCircle className="w-4 h-4" />
            <span className="lg:hidden xl:inline">WhatsApp Support</span>
            <span className="hidden lg:inline xl:hidden">Support</span>
          </a>

          {isSuperAdmin && (
            <button
              type="button"
              onClick={() => handleNav('admin')}
              className={`hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                currentRoute === 'admin'
                  ? 'bg-slate-900 dark:bg-emerald-700 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <Shield className="w-3.5 h-3.5 text-orange-600 dark:text-orange-400" />
              Admin Portal
            </button>
          )}

          {/* Dark / Light Mode Toggle */}
          <button
            type="button"
            onClick={toggleTheme}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            aria-label={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            title={isDark ? 'Light Mode' : 'Dark Mode'}
          >
            {isDark ? <Sun className="w-4 h-4 sm:w-5 sm:h-5 text-amber-400" /> : <Moon className="w-4 h-4 sm:w-5 sm:h-5" />}
          </button>

          {/* Wishlist Trigger (Desktop & Tablet) */}
          <button
            type="button"
            onClick={() => handleNav('wishlist')}
            className={`hidden md:flex relative min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border transition-colors cursor-pointer ${
              currentRoute === 'wishlist'
                ? 'border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
            aria-label="My Wishlist"
            title="Wishlist"
          >
            <Heart
              className={`w-4 h-4 sm:w-5 sm:h-5 ${
                currentRoute === 'wishlist' ? 'fill-emerald-700 dark:fill-emerald-400' : ''
              }`}
            />
            {wishlistCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 min-w-5 h-5 px-1 rounded-full bg-emerald-700 text-white text-[11px] font-bold flex items-center justify-center font-mono-num">
                {wishlistCount}
              </span>
            )}
          </button>

          {/* Shopping Cart Trigger */}
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="relative min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            aria-label="Open Shopping Cart"
          >
            <ShoppingCart className="w-4 h-4 sm:w-5 sm:h-5" />
            {itemCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 min-w-5 h-5 px-1 rounded-full bg-orange-600 text-white text-[11px] font-bold flex items-center justify-center font-mono-num">
                {itemCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() =>
              handleNav(
                user ? (isSuperAdmin ? 'account' : isStaff ? 'admin' : 'account') : 'auth'
              )
            }
            className="inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3.5 py-2 rounded-lg bg-emerald-700 text-white text-xs sm:text-sm font-semibold hover:bg-emerald-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <User className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            <span>
              {user
                ? isSuperAdmin
                  ? 'Account'
                  : isStaff
                    ? 'Staff Portal'
                    : 'Account'
                : 'Login'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setMobileOpen(!mobileOpen)}
            className="lg:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Toggle Menu"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="lg:hidden border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-4 py-4 space-y-1 max-h-[82dvh] overflow-y-auto">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.route}
              type="button"
              onClick={() => handleNav(item.route)}
              className={`w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium cursor-pointer ${
                currentRoute === item.route
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 font-semibold'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => handleNav('wishlist')}
            className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium cursor-pointer ${
              currentRoute === 'wishlist'
                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 font-semibold'
                : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900'
            }`}
          >
            <span>My Wishlist</span>
            {wishlistCount > 0 && (
              <span className="font-mono-num text-xs font-bold text-orange-600 dark:text-orange-400">
                {wishlistCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => handleNav('account')}
            className={`w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium cursor-pointer ${
              currentRoute === 'account'
                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 font-semibold'
                : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900'
            }`}
          >
            My Account
          </button>
          {isSuperAdmin && (
            <button
              type="button"
              onClick={() => handleNav('admin')}
              className="w-full text-left px-3 py-2.5 rounded-lg text-sm font-semibold text-orange-700 dark:text-orange-300 bg-orange-50 dark:bg-orange-950/40 cursor-pointer"
            >
              Admin Portal
            </button>
          )}
          {isStaff && !isSuperAdmin && (
            <button
              type="button"
              onClick={() => handleNav('admin')}
              className="w-full text-left px-3 py-2.5 rounded-lg text-sm font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 cursor-pointer"
            >
              Staff Portal
            </button>
          )}
          <button
            type="button"
            onClick={toggleTheme}
            className="w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-semibold text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 cursor-pointer"
          >
            <span>Appearance Theme</span>
            <span className="inline-flex items-center gap-1.5 text-xs">
              {isDark ? (
                <>
                  <Sun className="w-4 h-4 text-amber-400" />
                  Dark Mode
                </>
              ) : (
                <>
                  <Moon className="w-4 h-4" />
                  Light Mode
                </>
              )}
            </span>
          </button>
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <a
              href={buildWhatsAppLink(
                'Hello OFFNOT ENERGY, I need support with a solar order or package.',
                supportWa
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-2 w-full py-2.5 rounded-lg bg-emerald-700 text-white text-sm font-semibold"
            >
              <MessageCircle className="w-4 h-4" />
              Chat on WhatsApp ({supportPhone})
            </a>
            {user && (
              <button
                type="button"
                onClick={handleLogout}
                className="flex items-center justify-center gap-2 w-full py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                Log Out
              </button>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
