import React, { useState } from 'react';
import { Heart, Share2, ShoppingBag, Sun } from 'lucide-react';
import { PackageGridCard, ProductGridCard } from '../components/CatalogCards';
import { useCart } from '../context/CartContext';
import type { PageRoute, Product, SolarPackage } from '../types';
import { formatNgn } from '../utils/instalments';

interface WishlistPageProps {
  onNavigate: (route: PageRoute) => void;
  onSelectProduct: (product: Product) => void;
  onSelectPackage: (pkg: SolarPackage, initialDuration?: number) => void;
}

export function WishlistPage({
  onNavigate,
  onSelectProduct,
  onSelectPackage,
}: WishlistPageProps) {
  const { wishlistProducts, wishlistPackages, wishlistCount } = useCart();
  const [shareFeedback, setShareFeedback] = useState('');

  const handleShareWishlist = async () => {
    const lines: string[] = ['My OFFNOT ENERGY Wishlist:'];
    for (const p of wishlistProducts) {
      lines.push(`• ${p.name} — ${formatNgn(p.priceNgn)}`);
    }
    for (const pkg of wishlistPackages) {
      lines.push(`• ${pkg.name} (${pkg.capacityKva}) — ${formatNgn(pkg.priceNgn)}`);
    }
    const text = lines.join('\n');
    try {
      if (navigator.share) {
        await navigator.share({
          title: 'My OFFNOT ENERGY Wishlist',
          text,
          url: window.location.href,
        });
        return;
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      }
      setShareFeedback('Wishlist copied to clipboard!');
      setTimeout(() => setShareFeedback(''), 2500);
    } catch {
      // dismissed share sheet
    }
  };

  return (
    <div className="w-full max-w-[1760px] mx-auto px-3 sm:px-6 lg:px-8 py-5 sm:py-8 min-h-[70vh] space-y-6 pb-20">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white">
            My OFFNOT Wishlist <span className="font-mono-num">({wishlistCount})</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Tap any saved item to select a Full Pay, Weekly, or Monthly plan up to 1 year.
          </p>
        </div>

        {wishlistCount > 0 && (
          <button
            type="button"
            onClick={handleShareWishlist}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-orange-600 hover:bg-orange-700 text-white text-xs sm:text-sm font-bold shadow-sm cursor-pointer"
          >
            <Share2 className="w-4 h-4" />
            <span>Share wishlist</span>
          </button>
        )}
      </div>

      {shareFeedback && (
        <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 px-4 py-2.5 text-xs font-bold text-emerald-800 dark:text-emerald-200">
          {shareFeedback}
        </div>
      )}

      {wishlistCount === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-16 px-6 text-center max-w-lg mx-auto space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-orange-50 dark:bg-orange-950/40 text-orange-600 dark:text-orange-400 flex items-center justify-center mx-auto">
            <Heart className="w-7 h-7" />
          </div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            Your wishlist is empty
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Tap the heart icon on any inverter, battery, solar panel, or solar package to save it
            here for quick comparison.
          </p>
          <div className="flex flex-wrap justify-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => onNavigate('shop')}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 cursor-pointer"
            >
              <ShoppingBag className="w-4 h-4" />
              Shop Products
            </button>
            <button
              type="button"
              onClick={() => onNavigate('packages')}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Sun className="w-4 h-4 text-orange-600" />
              Explore Solar Packages
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-8">
          {wishlistPackages.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-sm font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                Saved Solar Packages ({wishlistPackages.length})
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
                {wishlistPackages.map((pkg) => (
                  <PackageGridCard key={pkg.id} pkg={pkg} onSelect={onSelectPackage} />
                ))}
              </div>
            </div>
          )}

          {wishlistProducts.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-sm font-bold uppercase tracking-wider text-orange-700 dark:text-orange-400">
                Saved Individual Products ({wishlistProducts.length})
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-5">
                {wishlistProducts.map((product) => (
                  <ProductGridCard
                    key={product.id}
                    product={product}
                    onSelect={onSelectProduct}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
