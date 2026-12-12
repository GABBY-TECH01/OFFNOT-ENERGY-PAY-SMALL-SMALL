const CONTROL_CHARS_MULTILINE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;
const CONTROL_CHARS_ALL = /[\x00-\x1F\x7F]/g;
const SAFE_RASTER_DATA_URI = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
const MAX_DATA_URI_LENGTH = 300_000;

export function sanitizeText(value: unknown, maxLength = 2000): string {
  if (value === null || value === undefined) return '';
  const cleaned = String(value).replace(CONTROL_CHARS_MULTILINE, '').trim();
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

export function sanitizeSingleLine(value: unknown, maxLength = 250): string {
  if (value === null || value === undefined) return '';
  const cleaned = String(value)
    .replace(CONTROL_CHARS_ALL, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

export function sanitizeEmail(value: unknown): string {
  return sanitizeSingleLine(value, 254).toLowerCase();
}

export function sanitizePhone(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[^0-9+\-()\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 30);
}

export function sanitizeHttpUrl(
  value: unknown,
  fallback = '',
  allowRelative = false,
): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.replace(CONTROL_CHARS_ALL, '').trim();
  if (!trimmed) return fallback;

  if (allowRelative && trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return fallback;
  }
  return fallback;
}

export function isLegacyPlaceholderProductAsset(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim().toLowerCase();
  return (
    trimmed.startsWith('/assets/products/') ||
    trimmed.includes('/assets/products/')
  );
}

export function sanitizeAssetImageUrl(value: unknown, fallback = ''): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.replace(CONTROL_CHARS_ALL, '').trim();
  if (!trimmed) return fallback;

  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }

  if (SAFE_RASTER_DATA_URI.test(trimmed) && trimmed.length <= MAX_DATA_URI_LENGTH) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return fallback;
  }

  return fallback;
}

export function sanitizeCatalogImageUrl(value: unknown, fallback = ''): string {
  const sanitized = sanitizeAssetImageUrl(value, fallback);
  if (!sanitized || isLegacyPlaceholderProductAsset(sanitized)) {
    return isLegacyPlaceholderProductAsset(fallback) ? '' : fallback;
  }
  return sanitized;
}

export function normalizeGalleryImageList(
  primaryUrl: unknown,
  gallery: unknown
): string[] {
  const seen = new Set<string>();
  const add = (candidate: unknown) => {
    const clean = sanitizeCatalogImageUrl(candidate, '');
    if (clean && !seen.has(clean)) {
      seen.add(clean);
    }
  };
  add(primaryUrl);
  if (Array.isArray(gallery)) {
    for (const item of gallery) {
      add(item);
      if (seen.size >= 10) break;
    }
  }
  return Array.from(seen);
}

