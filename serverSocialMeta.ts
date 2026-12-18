export const CANONICAL_PRODUCTION_ORIGIN = 'https://www.offnotenergy.com';
export const DEFAULT_OG_IMAGE_URL = `${CANONICAL_PRODUCTION_ORIGIN}/og-image.jpg`;

const VALID_CATALOG_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export interface SocialMetaProductRow {
  id?: string | null;
  name?: string | null;
  category?: string | null;
  description?: string | null;
  image_url?: string | null;
  gallery_images?: unknown;
  is_published?: boolean | null;
  is_demo?: boolean | null;
}

export interface SocialMetaPackageRow {
  id?: string | null;
  name?: string | null;
  description?: string | null;
  capacity_kva?: string | number | null;
  image_url?: string | null;
  gallery_images?: unknown;
  is_published?: boolean | null;
  is_demo?: boolean | null;
  is_special_customer_package?: boolean | null;
  assigned_user_id?: string | null;
}

export interface ResolvedSocialMeta {
  matched: boolean;
  title: string;
  description: string;
  ogTitle: string;
  ogDescription: string;
  ogImage: string;
  ogImageAlt: string;
  canonicalUrl: string;
  robots?: string;
}

export function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function truncateSeoCopy(raw: string, maxLen: number): string {
  const clean = raw.replace(/[\x00-\x1F\x7F]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

export function sanitizeCatalogIdParam(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || !VALID_CATALOG_ID_RE.test(trimmed)) return null;
  return trimmed;
}

export function resolveSafeSocialImageUrl(
  primaryUrl: unknown,
  galleryImages?: unknown
): string {
  const candidates: string[] = [];
  if (typeof primaryUrl === 'string') {
    candidates.push(primaryUrl);
  }
  if (Array.isArray(galleryImages)) {
    for (const entry of galleryImages) {
      if (typeof entry === 'string') {
        candidates.push(entry);
      }
      if (candidates.length >= 10) break;
    }
  }

  for (const raw of candidates) {
    const trimmed = raw.replace(/[\x00-\x1F\x7F]/g, '').trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (
      lower.startsWith('data:') ||
      lower.startsWith('blob:') ||
      lower.startsWith('javascript:') ||
      lower.startsWith('/assets/products/') ||
      lower.includes('/assets/products/')
    ) {
      continue;
    }
    if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
      return `${CANONICAL_PRODUCTION_ORIGIN}${trimmed}`;
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'https:') {
        const host = parsed.hostname.toLowerCase();
        if (host === 'offnotenergy.com' || host === 'www.offnotenergy.com') {
          return `${CANONICAL_PRODUCTION_ORIGIN}${parsed.pathname}${parsed.search}`;
        }
        return parsed.toString();
      }
      if (
        parsed.protocol === 'http:' &&
        (parsed.hostname.toLowerCase() === 'offnotenergy.com' ||
          parsed.hostname.toLowerCase() === 'www.offnotenergy.com')
      ) {
        return `${CANONICAL_PRODUCTION_ORIGIN}${parsed.pathname}${parsed.search}`;
      }
    } catch {
      // Try next candidate
    }
  }

  return DEFAULT_OG_IMAGE_URL;
}

export function buildPublicProductSocialMeta(
  row: SocialMetaProductRow | null | undefined
): ResolvedSocialMeta | null {
  if (!row || typeof row !== 'object') return null;
  const id = sanitizeCatalogIdParam(row.id);
  if (!id) return null;
  if (row.is_published !== true || row.is_demo === true) return null;

  const cleanName = truncateSeoCopy(String(row.name || '').trim(), 90);
  if (!cleanName) return null;

  const cleanCategory = truncateSeoCopy(String(row.category || 'Solar Equipment').trim(), 50);
  const rawDesc = String(row.description || '').trim();
  const baseDesc =
    rawDesc ||
    `${cleanName} (${cleanCategory}) available from OFFNOT ENERGY in Ibadan and nationwide across Nigeria.`;
  const description = truncateSeoCopy(
    `${baseDesc} Genuine solar equipment from OFFNOT ENERGY, Ibadan & Nigeria.`,
    160
  );
  const title = `${cleanName} | OFFNOT ENERGY Nigeria`;
  const canonicalUrl = `${CANONICAL_PRODUCTION_ORIGIN}/?route=product-detail&prod=${encodeURIComponent(id)}`;
  const ogImage = resolveSafeSocialImageUrl(row.image_url, row.gallery_images);

  return {
    matched: true,
    title,
    description,
    ogTitle: title,
    ogDescription: description,
    ogImage,
    ogImageAlt: `${cleanName} — OFFNOT ENERGY`,
    canonicalUrl,
  };
}

export function buildPublicPackageSocialMeta(
  row: SocialMetaPackageRow | null | undefined
): ResolvedSocialMeta | null {
  if (!row || typeof row !== 'object') return null;
  const id = sanitizeCatalogIdParam(row.id);
  if (!id) return null;
  if (
    row.is_published !== true ||
    row.is_demo === true ||
    row.is_special_customer_package === true ||
    (row.assigned_user_id !== null &&
      row.assigned_user_id !== undefined &&
      String(row.assigned_user_id).trim() !== '')
  ) {
    return null;
  }

  const cleanName = truncateSeoCopy(String(row.name || '').trim(), 90);
  if (!cleanName) return null;

  const rawDesc = String(row.description || '').trim();
  const baseDesc =
    rawDesc ||
    `${cleanName} complete solar power package supplied and installed by OFFNOT ENERGY in Ibadan and across Nigeria.`;
  const description = truncateSeoCopy(baseDesc, 160);
  const title = `${cleanName} | OFFNOT ENERGY Solar Packages`;
  const canonicalUrl = `${CANONICAL_PRODUCTION_ORIGIN}/?route=package-detail&pkg=${encodeURIComponent(id)}`;
  const ogImage = resolveSafeSocialImageUrl(row.image_url, row.gallery_images);

  return {
    matched: true,
    title,
    description,
    ogTitle: title,
    ogDescription: description,
    ogImage,
    ogImageAlt: `${cleanName} — OFFNOT ENERGY`,
    canonicalUrl,
  };
}

export function buildPrivateOrMissingFallbackSocialMeta(): ResolvedSocialMeta {
  return {
    matched: false,
    title: 'OFFNOT ENERGY | Solar Products, Inverters & Installation in Nigeria',
    description:
      'Shop genuine solar inverters, lithium batteries, solar panels and complete solar power systems from OFFNOT ENERGY. Professional solar supply and installation in Ibadan and across Nigeria.',
    ogTitle: 'OFFNOT ENERGY | Solar Products & Installation in Nigeria',
    ogDescription:
      'Explore genuine solar inverters, lithium batteries, solar panels and complete solar solutions from OFFNOT ENERGY. Serving Ibadan and customers across Nigeria.',
    ogImage: DEFAULT_OG_IMAGE_URL,
    ogImageAlt: 'OFFNOT ENERGY — Solar Products & Installation in Nigeria',
    canonicalUrl: `${CANONICAL_PRODUCTION_ORIGIN}/`,
    robots: 'noindex, nofollow',
  };
}

function replaceMetaContent(
  html: string,
  attrName: 'name' | 'property',
  attrValue: string,
  content: string
): string {
  const escapedContent = escapeHtmlAttr(content);
  const escapedAttr = attrValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(
    `<meta\\b([^>]*\\b${attrName}\\s*=\\s*["']${escapedAttr}["'][^>]*)>`,
    'i'
  );
  if (!pattern.test(html)) {
    return html;
  }
  return html.replace(pattern, `<meta ${attrName}="${attrValue}" content="${escapedContent}" />`);
}

export function injectSocialMetadataIntoHtml(
  html: string,
  meta: ResolvedSocialMeta
): string {
  let out = html;

  // 1. Document <title>
  out = out.replace(
    /<title>[\s\S]*?<\/title>/i,
    `<title>${escapeHtmlAttr(meta.title)}</title>`
  );

  // 2. Canonical link
  out = out.replace(
    /<link\b[^>]*\brel\s*=\s*["']canonical["'][^>]*>/i,
    `<link rel="canonical" href="${escapeHtmlAttr(meta.canonicalUrl)}" />`
  );

  // 3. Description & optional robots
  out = replaceMetaContent(out, 'name', 'description', meta.description);
  if (meta.robots) {
    out = replaceMetaContent(out, 'name', 'robots', meta.robots);
  }

  // 4. Open Graph tags
  out = replaceMetaContent(out, 'property', 'og:url', meta.canonicalUrl);
  out = replaceMetaContent(out, 'property', 'og:title', meta.ogTitle);
  out = replaceMetaContent(out, 'property', 'og:description', meta.ogDescription);
  out = replaceMetaContent(out, 'property', 'og:image', meta.ogImage);
  out = replaceMetaContent(out, 'property', 'og:image:secure_url', meta.ogImage);
  out = replaceMetaContent(out, 'property', 'og:image:alt', meta.ogImageAlt);

  // Remove static 1200x630 JPEG image dimension/type assertions when using a dynamic product/package image
  if (meta.ogImage !== DEFAULT_OG_IMAGE_URL) {
    out = out
      .replace(/\s*<meta\b[^>]*\bproperty\s*=\s*["']og:image:type["'][^>]*>\s*/gi, '\n    ')
      .replace(/\s*<meta\b[^>]*\bproperty\s*=\s*["']og:image:width["'][^>]*>\s*/gi, '\n    ')
      .replace(/\s*<meta\b[^>]*\bproperty\s*=\s*["']og:image:height["'][^>]*>\s*/gi, '\n    ');
  }

  // 5. Twitter tags
  out = replaceMetaContent(out, 'name', 'twitter:title', meta.ogTitle);
  out = replaceMetaContent(out, 'name', 'twitter:description', meta.ogDescription);
  out = replaceMetaContent(out, 'name', 'twitter:image', meta.ogImage);
  out = replaceMetaContent(out, 'name', 'twitter:image:alt', meta.ogImageAlt);

  return out;
}
