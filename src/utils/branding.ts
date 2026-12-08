import { sanitizeAssetImageUrl } from './sanitize';
import {
  DEFAULT_APP_ICON_URL,
  DEFAULT_FAVICON_URL,
  DEFAULT_LOGO_URL,
  LEGACY_DEFAULT_LOGO_URL,
  LEGACY_SLOW_LOGO_URL,
} from './seedData';
import type { StoreSetting } from '../types';

export const DEFAULT_BRAND_MARK_DATA_URI =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 48" width="180" height="48">' +
      '<rect width="48" height="48" rx="12" fill="#047857"/>' +
      '<path d="M27 8L15 26h9l-2 14 13-18h-9l1-14z" fill="#fbbf24"/>' +
      '<text x="58" y="23" font-family="system-ui,-apple-system,sans-serif" font-size="14" font-weight="800" fill="#0f172a">OFFNOT</text>' +
      '<text x="58" y="38" font-family="system-ui,-apple-system,sans-serif" font-size="11" font-weight="700" letter-spacing="1.5" fill="#047857">ENERGY</text>' +
    '</svg>'
  );

function normalizeBrandAsset(
  rawValue: string | undefined | null,
  fallback: string,
  extraLegacyValues: string[] = []
): string {
  const trimmed = (rawValue || '').trim();
  if (
    !trimmed ||
    trimmed === LEGACY_DEFAULT_LOGO_URL ||
    trimmed === LEGACY_SLOW_LOGO_URL ||
    extraLegacyValues.includes(trimmed)
  ) {
    return fallback;
  }
  return sanitizeAssetImageUrl(trimmed, fallback);
}

export interface ResolvedBrandAssets {
  logoUrl: string;
  faviconUrl: string;
  appIconUrl: string;
}

export function resolveBrandBranding(
  storeSettings?: Partial<StoreSetting> | null
): ResolvedBrandAssets {
  return {
    logoUrl: normalizeBrandAsset(storeSettings?.logoUrl, DEFAULT_LOGO_URL),
    faviconUrl: normalizeBrandAsset(storeSettings?.faviconUrl, DEFAULT_FAVICON_URL),
    appIconUrl: normalizeBrandAsset(storeSettings?.appIconUrl, DEFAULT_APP_ICON_URL, [
      '/pwa-512x512.png',
    ]),
  };
}
