import type { PageRoute, Product, ProductCategory, SolarPackage } from '../types';

export const CANONICAL_ORIGIN = 'https://www.offnotenergy.com';
export const DEFAULT_OG_IMAGE_URL = `${CANONICAL_ORIGIN}/og-image.jpg`;
export const DEFAULT_ROBOTS_INDEX =
  'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1';
export const DEFAULT_ROBOTS_NOINDEX = 'noindex, nofollow';

export const PUBLIC_PATH_TO_ROUTE: Record<string, PageRoute> = {
  '/': 'home',
  '/shop': 'shop',
  '/packages': 'packages',
  '/services': 'services',
  '/how-it-works': 'how-it-works',
  '/about': 'about',
  '/contact': 'contact',
  '/policies': 'policies',
  '/wishlist': 'wishlist',
  '/account': 'account',
  '/auth': 'auth',
  '/reset-password': 'auth',
  '/checkout': 'checkout',
  '/admin': 'admin',
};

export interface ApplyRouteSeoInput {
  route: PageRoute;
  isLaunchGateActive: boolean;
  shopCategoryFilter: 'ALL' | ProductCategory;
  shopSearchQuery: string;
  activeProduct: Product | null;
  activePackage: SolarPackage | null;
}

function truncateSeoText(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

function resolveSafeSchemaImageUrl(rawUrl?: string): string {
  const candidate = (rawUrl || '').trim();
  if (!candidate || candidate.startsWith('data:') || candidate.startsWith('blob:')) {
    return DEFAULT_OG_IMAGE_URL;
  }
  if (candidate.startsWith('/')) {
    return `${CANONICAL_ORIGIN}${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'https:') {
      if (
        parsed.hostname === 'offnotenergy.com' ||
        parsed.hostname === 'www.offnotenergy.com'
      ) {
        return `${CANONICAL_ORIGIN}${parsed.pathname}${parsed.search}`;
      }
      return parsed.toString();
    }
  } catch {
    // fallback below
  }
  return DEFAULT_OG_IMAGE_URL;
}

function upsertMetaTag(
  attrName: 'name' | 'property',
  attrValue: string,
  content: string
): void {
  if (typeof document === 'undefined') return;
  let el = document.head.querySelector(
    `meta[${attrName}="${attrValue}"]`
  ) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attrName, attrValue);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonicalLink(href: string): void {
  if (typeof document === 'undefined') return;
  let link = document.head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    document.head.appendChild(link);
  }
  link.setAttribute('href', href);
}

function upsertRouteJsonLd(payload: Record<string, unknown> | null): void {
  if (typeof document === 'undefined') return;
  const existing = document.getElementById('offnot-route-jsonld');
  if (!payload) {
    if (existing) existing.remove();
    return;
  }
  let script = existing as HTMLScriptElement | null;
  if (!script) {
    script = document.createElement('script');
    script.id = 'offnot-route-jsonld';
    script.type = 'application/ld+json';
    document.head.appendChild(script);
  }
  script.textContent = JSON.stringify(payload);
}

function makeBreadcrumbList(items: Array<{ name: string; item: string }>) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((entry, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: entry.name,
      item: entry.item,
    })),
  };
}

export function applyRouteSeoMetadata(input: ApplyRouteSeoInput): void {
  if (typeof document === 'undefined') return;

  const {
    route,
    isLaunchGateActive,
    shopCategoryFilter,
    shopSearchQuery,
    activeProduct,
    activePackage,
  } = input;

  const homeTitle =
    'OFFNOT ENERGY | Solar Products, Inverters & Installation in Nigeria';
  const homeDesc =
    'Shop genuine solar inverters, lithium batteries, solar panels and complete solar power systems from OFFNOT ENERGY. Professional solar supply and installation in Ibadan and across Nigeria.';
  const homeOgTitle =
    'OFFNOT ENERGY | Solar Products & Installation in Nigeria';
  const homeOgDesc =
    'Explore genuine solar inverters, lithium batteries, solar panels and complete solar solutions from OFFNOT ENERGY. Serving Ibadan and customers across Nigeria.';

  let title = homeTitle;
  let description = homeDesc;
  let ogTitle = homeOgTitle;
  let ogDescription = homeOgDesc;
  let ogImage = DEFAULT_OG_IMAGE_URL;
  let canonicalUrl = `${CANONICAL_ORIGIN}/`;
  let robots = DEFAULT_ROBOTS_INDEX;
  let routeJsonLd: Record<string, unknown> | null = null;

  if (route === 'policies') {
    title = 'Store Policies, Warranty & Privacy (NDPA 2023) | OFFNOT ENERGY';
    description =
      'Read OFFNOT ENERGY policies on solar product warranty, instalment release terms, returns, delivery, and NDPA 2023 privacy protection in Nigeria.';
    ogTitle = title;
    ogDescription = description;
    canonicalUrl = `${CANONICAL_ORIGIN}/?route=policies`;
    routeJsonLd = {
      '@context': 'https://schema.org',
      '@graph': [
        makeBreadcrumbList([
          { name: 'Home', item: `${CANONICAL_ORIGIN}/` },
          { name: 'Policies & Terms', item: canonicalUrl },
        ]),
      ],
    };
  } else if (route === 'auth') {
    title = 'Customer & Staff Sign In | OFFNOT ENERGY';
    description = 'Sign in to your OFFNOT ENERGY customer or staff account.';
    ogTitle = title;
    ogDescription = description;
    canonicalUrl = `${CANONICAL_ORIGIN}/?route=auth`;
    robots = DEFAULT_ROBOTS_NOINDEX;
  } else if (route === 'admin') {
    title = 'Operations Portal | OFFNOT ENERGY';
    description = 'Internal OFFNOT ENERGY administration portal.';
    ogTitle = title;
    ogDescription = description;
    canonicalUrl = `${CANONICAL_ORIGIN}/?route=admin`;
    robots = DEFAULT_ROBOTS_NOINDEX;
  } else if (isLaunchGateActive) {
    // Public visitors in PRE-LAUNCH mode view the waitlist landing page at root
    title = homeTitle;
    description = homeDesc;
    ogTitle = homeOgTitle;
    ogDescription = homeOgDesc;
    canonicalUrl = `${CANONICAL_ORIGIN}/`;
    robots = DEFAULT_ROBOTS_INDEX;
  } else {
    switch (route) {
      case 'home': {
        title = homeTitle;
        description = homeDesc;
        ogTitle = homeOgTitle;
        ogDescription = homeOgDesc;
        canonicalUrl = `${CANONICAL_ORIGIN}/`;
        break;
      }
      case 'shop': {
        if (shopSearchQuery.trim()) {
          title = `Search: ${shopSearchQuery.trim()} | OFFNOT ENERGY Shop`;
          description =
            'Browse OFFNOT ENERGY solar inverters, lithium batteries, tubular batteries, solar panels, and protection devices across Nigeria.';
          ogTitle = title;
          ogDescription = description;
          canonicalUrl = `${CANONICAL_ORIGIN}/?route=shop`;
          robots = 'noindex, follow';
        } else if (shopCategoryFilter !== 'ALL') {
          title = `${shopCategoryFilter} | OFFNOT ENERGY Solar Shop Nigeria`;
          description = `Shop genuine ${shopCategoryFilter} from OFFNOT ENERGY in Ibadan and nationwide across Nigeria with outright or instalment payment options.`;
          ogTitle = `${shopCategoryFilter} | OFFNOT ENERGY Nigeria`;
          ogDescription = description;
          canonicalUrl = `${CANONICAL_ORIGIN}/?route=shop&cat=${encodeURIComponent(shopCategoryFilter)}`;
          routeJsonLd = {
            '@context': 'https://schema.org',
            '@graph': [
              makeBreadcrumbList([
                { name: 'Home', item: `${CANONICAL_ORIGIN}/` },
                { name: 'Solar Shop', item: `${CANONICAL_ORIGIN}/?route=shop` },
                { name: shopCategoryFilter, item: canonicalUrl },
              ]),
            ],
          };
        } else {
          title = 'Solar Inverters, Batteries & Panels Shop | OFFNOT ENERGY Nigeria';
          description =
            'Browse genuine solar inverters, lithium batteries, tall tubular batteries, monocrystalline solar panels, and electrical protection devices from OFFNOT ENERGY in Ibadan and across Nigeria.';
          ogTitle = title;
          ogDescription = description;
          canonicalUrl = `${CANONICAL_ORIGIN}/?route=shop`;
          routeJsonLd = {
            '@context': 'https://schema.org',
            '@graph': [
              makeBreadcrumbList([
                { name: 'Home', item: `${CANONICAL_ORIGIN}/` },
                { name: 'Solar Shop', item: canonicalUrl },
              ]),
            ],
          };
        }
        break;
      }
      case 'product-detail': {
        if (activeProduct) {
          canonicalUrl = `${CANONICAL_ORIGIN}/?route=product-detail&prod=${encodeURIComponent(activeProduct.id)}`;
          title = `${activeProduct.name} | OFFNOT ENERGY Nigeria`;
          const rawProductDesc =
            activeProduct.description ||
            `${activeProduct.name} (${activeProduct.category}) available from OFFNOT ENERGY in Ibadan and nationwide across Nigeria.`;
          description = truncateSeoText(
            `${rawProductDesc} Genuine solar equipment from OFFNOT ENERGY, Ibadan & Nigeria.`,
            158
          );
          ogTitle = title;
          ogDescription = description;
          ogImage = resolveSafeSchemaImageUrl(activeProduct.imageUrl || activeProduct.galleryImages?.[0]);
          const inStock = (activeProduct.stock ?? 0) > 0;
          routeJsonLd = {
            '@context': 'https://schema.org',
            '@graph': [
              makeBreadcrumbList([
                { name: 'Home', item: `${CANONICAL_ORIGIN}/` },
                { name: 'Solar Shop', item: `${CANONICAL_ORIGIN}/?route=shop` },
                { name: activeProduct.name, item: canonicalUrl },
              ]),
              {
                '@type': 'Product',
                name: activeProduct.name,
                description: rawProductDesc,
                image: ogImage,
                sku: activeProduct.id,
                ...(activeProduct.model ? { model: activeProduct.model } : {}),
                brand: {
                  '@type': 'Brand',
                  name: 'OFFNOT ENERGY',
                },
                category: activeProduct.category,
                offers: {
                  '@type': 'Offer',
                  url: canonicalUrl,
                  priceCurrency: 'NGN',
                  price: activeProduct.priceNgn,
                  availability: inStock
                    ? 'https://schema.org/InStock'
                    : 'https://schema.org/OutOfStock',
                  seller: {
                    '@id': `${CANONICAL_ORIGIN}/#organization`,
                  },
                },
              },
            ],
          };
        } else {
          title = 'Solar Hardware & Equipment | OFFNOT ENERGY Nigeria';
          description = homeDesc;
          ogTitle = homeOgTitle;
          ogDescription = homeOgDesc;
          canonicalUrl = `${CANONICAL_ORIGIN}/?route=shop`;
        }
        break;
      }
      case 'packages': {
        title = 'Complete Solar Power Packages | OFFNOT ENERGY Ibadan & Nigeria';
        description =
          'Compare complete solar power packages with inverters, batteries, solar panels, and professional installation across Ibadan and Nigeria.';
        ogTitle = title;
        ogDescription = description;
        canonicalUrl = `${CANONICAL_ORIGIN}/?route=packages`;
        routeJsonLd = {
          '@context': 'https://schema.org',
          '@graph': [
            makeBreadcrumbList([
              { name: 'Home', item: `${CANONICAL_ORIGIN}/` },
              { name: 'Solar Packages', item: canonicalUrl },
            ]),
          ],
        };
        break;
      }
      case 'package-detail': {
        if (activePackage) {
          canonicalUrl = `${CANONICAL_ORIGIN}/?route=package-detail&pkg=${encodeURIComponent(activePackage.id)}`;
          title = `${activePackage.name} | OFFNOT ENERGY Solar Packages`;
          const rawPkgDesc =
            activePackage.description ||
            `${activePackage.name} complete solar system supplied and installed by OFFNOT ENERGY in Ibadan and across Nigeria.`;
          description = truncateSeoText(rawPkgDesc, 158);
          ogTitle = title;
          ogDescription = description;
          ogImage = resolveSafeSchemaImageUrl(activePackage.imageUrl || activePackage.galleryImages?.[0]);
          if (activePackage.isSpecialCustomerPackage || activePackage.assignedUserId) {
            robots = DEFAULT_ROBOTS_NOINDEX;
          } else {
            routeJsonLd = {
              '@context': 'https://schema.org',
              '@graph': [
                makeBreadcrumbList([
                  { name: 'Home', item: `${CANONICAL_ORIGIN}/` },
                  { name: 'Solar Packages', item: `${CANONICAL_ORIGIN}/?route=packages` },
                  { name: activePackage.name, item: canonicalUrl },
                ]),
                {
                  '@type': 'Product',
                  name: activePackage.name,
                  description: rawPkgDesc,
                  image: ogImage,
                  sku: activePackage.id,
                  brand: {
                    '@type': 'Brand',
                    name: 'OFFNOT ENERGY',
                  },
                  category: 'Complete Solar Power Systems',
                  offers: {
                    '@type': 'Offer',
                    url: canonicalUrl,
                    priceCurrency: 'NGN',
                    price: activePackage.priceNgn,
                    availability: 'https://schema.org/InStock',
                    seller: {
                      '@id': `${CANONICAL_ORIGIN}/#organization`,
                    },
                  },
                },
              ],
            };
          }
        } else {
          title = 'Complete Solar Power Packages | OFFNOT ENERGY Nigeria';
          description = homeDesc;
          ogTitle = homeOgTitle;
          ogDescription = homeOgDesc;
          canonicalUrl = `${CANONICAL_ORIGIN}/?route=packages`;
        }
        break;
      }
      case 'services': {
        title = 'Solar Installation & Engineering Services in Ibadan, Nigeria | OFFNOT ENERGY';
        description =
          'Professional solar installation, inverter & battery distribution, solar panel supply, residential & commercial solar sizing, maintenance, and consultation in Ibadan & Nigeria.';
        ogTitle = title;
        ogDescription = description;
        canonicalUrl = `${CANONICAL_ORIGIN}/?route=services`;
        routeJsonLd = {
          '@context': 'https://schema.org',
          '@graph': [
            makeBreadcrumbList([
              { name: 'Home', item: `${CANONICAL_ORIGIN}/` },
              { name: 'Services', item: canonicalUrl },
            ]),
            {
              '@type': 'Service',
              name: 'OFFNOT ENERGY Solar Supply & Installation Services',
              serviceType:
                'Solar system sales, solar equipment distribution, and professional solar installation',
              provider: {
                '@id': `${CANONICAL_ORIGIN}/#organization`,
              },
              areaServed: ['Ibadan', 'Oyo State', 'Nigeria'],
              url: canonicalUrl,
            },
          ],
        };
        break;
      }
      case 'how-it-works': {
        title = 'How Solar Instalments & Delivery Work | OFFNOT ENERGY Nigeria';
        description =
          'Understand OFFNOT ENERGY Pay Once, weekly (1–52 weeks), and monthly (1–12 months) solar payment plans and release policy.';
        ogTitle = title;
        ogDescription = description;
        canonicalUrl = `${CANONICAL_ORIGIN}/?route=how-it-works`;
        routeJsonLd = {
          '@context': 'https://schema.org',
          '@graph': [
            makeBreadcrumbList([
              { name: 'Home', item: `${CANONICAL_ORIGIN}/` },
              { name: 'How It Works', item: canonicalUrl },
            ]),
          ],
        };
        break;
      }
      case 'about': {
        title = 'About OFFNOT ENERGY | Solar Energy Company in Ibadan, Nigeria';
        description =
          'Learn about OFFNOT ENERGY, a solar equipment distribution and installation company headquartered in Ibadan, Oyo State, serving customers across Nigeria.';
        ogTitle = title;
        ogDescription = description;
        canonicalUrl = `${CANONICAL_ORIGIN}/?route=about`;
        routeJsonLd = {
          '@context': 'https://schema.org',
          '@graph': [
            makeBreadcrumbList([
              { name: 'Home', item: `${CANONICAL_ORIGIN}/` },
              { name: 'About Us', item: canonicalUrl },
            ]),
          ],
        };
        break;
      }
      case 'contact': {
        title = 'Contact OFFNOT ENERGY | Dugbe & Dalute Branches, Ibadan, Nigeria';
        description =
          'Contact OFFNOT ENERGY customer service on 07047053453 or visit our Dugbe Head Office and Dalute Branch in Ibadan, Oyo State, Nigeria.';
        ogTitle = title;
        ogDescription = description;
        canonicalUrl = `${CANONICAL_ORIGIN}/?route=contact`;
        routeJsonLd = {
          '@context': 'https://schema.org',
          '@graph': [
            makeBreadcrumbList([
              { name: 'Home', item: `${CANONICAL_ORIGIN}/` },
              { name: 'Contact', item: canonicalUrl },
            ]),
          ],
        };
        break;
      }
      case 'wishlist': {
        title = 'Saved Wishlist | OFFNOT ENERGY';
        description = 'Your saved solar equipment and packages on OFFNOT ENERGY.';
        ogTitle = title;
        ogDescription = description;
        canonicalUrl = `${CANONICAL_ORIGIN}/?route=wishlist`;
        robots = DEFAULT_ROBOTS_NOINDEX;
        break;
      }
      case 'checkout': {
        title = 'Secure Checkout | OFFNOT ENERGY';
        description = 'Complete your OFFNOT ENERGY solar order checkout.';
        ogTitle = title;
        ogDescription = description;
        canonicalUrl = `${CANONICAL_ORIGIN}/?route=checkout`;
        robots = DEFAULT_ROBOTS_NOINDEX;
        break;
      }
      case 'account': {
        title = 'My Account | OFFNOT ENERGY';
        description = 'Manage your OFFNOT ENERGY orders, receipts, and instalments.';
        ogTitle = title;
        ogDescription = description;
        canonicalUrl = `${CANONICAL_ORIGIN}/?route=account`;
        robots = DEFAULT_ROBOTS_NOINDEX;
        break;
      }
    }
  }

  document.title = title;
  upsertMetaTag('name', 'description', description);
  upsertMetaTag('name', 'robots', robots);
  upsertCanonicalLink(canonicalUrl);

  upsertMetaTag('property', 'og:url', canonicalUrl);
  upsertMetaTag('property', 'og:title', ogTitle);
  upsertMetaTag('property', 'og:description', ogDescription);
  upsertMetaTag('property', 'og:image', ogImage);
  upsertMetaTag('property', 'og:image:secure_url', ogImage);

  upsertMetaTag('name', 'twitter:title', ogTitle);
  upsertMetaTag('name', 'twitter:description', ogDescription);
  upsertMetaTag('name', 'twitter:image', ogImage);

  upsertRouteJsonLd(routeJsonLd);
}
