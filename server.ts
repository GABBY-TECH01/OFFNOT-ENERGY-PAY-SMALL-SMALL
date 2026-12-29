import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express, type Request, type Response } from 'express';
import {
  APPROVED_MONTHLY_DURATIONS,
  computeAuthoritativeInstalmentPricing,
  formatPricingDiffSummary,
  normalizePricingConfig,
  resolveApprovedServiceChargePercent,
  resolveEffectiveItemPricingConfig,
  validatePricingConfigInput,
  type InstalmentFrequency,
  type ItemInstalmentConfig,
} from './src/shared/instalmentPricing.ts';
import {
  buildAllCheckoutDeliveryZones,
  DEFAULT_DELIVERY_ZONES,
  formatDeliveryZonesDiffSummary,
  normalizeDeliveryZones,
  resolveDeliveryZoneForCheckout,
  validateDeliveryZonesInput,
  type DeliveryZoneConfig,
} from './src/shared/deliveryZones.ts';
import { OFFICIAL_BRANCHES, resolveBranchByNameOrId } from './src/utils/branches.ts';
import {
  inferOffnotStaffRoleAndBranch,
  isManagementStaffRole,
  isOfficialStaffEmail,
  isSuperAdminEmail,
  VALID_STAFF_ROLES,
} from './src/shared/staffIdentity.ts';
import {
  buildMarketingUnsubscribeUrl,
  dispatchServerEmail,
  getCanonicalCustomerUrl,
  isServerEmailConfigured,
  registerPhase2Routes,
  sanitizeEmailEnvVar,
  sanitizeResendApiKey,
} from './serverPhase2.ts';
import { registerPhase3Routes } from './serverPhase3.ts';
import { createPhase4Helpers, registerPhase4Routes } from './serverPhase4.ts';
import { registerDatabaseMigrationRoutes } from './serverMigrations.ts';
import { registerAdminDeletionRoutes } from './serverAdminDeletes.ts';
import {
  buildPrivateOrMissingFallbackSocialMeta,
  buildPublicPackageSocialMeta,
  buildPublicProductSocialMeta,
  injectSocialMetadataIntoHtml,
  sanitizeCatalogIdParam,
  type SocialMetaPackageRow,
  type SocialMetaProductRow,
} from './serverSocialMeta.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
const isVercelProduction =
  process.env.VERCEL === '1' && process.env.VERCEL_ENV === 'production';

// Prevent duplicate transaction replay within server runtime (bounded FIFO cache)
const MAX_CACHED_PAYMENT_REFS = 5000;
const processedReferences = new Set<string>();

function recordProcessedReference(key: string): void {
  if (processedReferences.size >= MAX_CACHED_PAYMENT_REFS) {
    const oldest = processedReferences.values().next().value;
    if (oldest) processedReferences.delete(oldest);
  }
  processedReferences.add(key);
}

// Prevent duplicate order creation on double-clicks / retries within server runtime
const MAX_CACHED_CHECKOUT_KEYS = 2000;
const checkoutIdempotencyCache = new Map<string, Record<string, unknown>>();
const checkoutInFlightMap = new Map<string, Promise<{ status: number; body: Record<string, unknown> }>>();

function recordCheckoutIdempotency(key: string, payload: Record<string, unknown>): void {
  if (checkoutIdempotencyCache.size >= MAX_CACHED_CHECKOUT_KEYS) {
    const oldest = checkoutIdempotencyCache.keys().next().value;
    if (oldest) checkoutIdempotencyCache.delete(oldest);
  }
  checkoutIdempotencyCache.set(key, payload);
}

function isSchemaCacheMissingColumnError(
  res: { ok?: boolean; code?: string; message?: string; status?: number },
  columnName?: string
): boolean {
  if (res.ok) return false;
  const code = String(res.code || '').toUpperCase();
  const msg = String(res.message || '').toLowerCase();
  const isMissingCol =
    code === 'PGRST204' ||
    code === '42703' ||
    msg.includes('schema cache') ||
    msg.includes('does not exist') ||
    msg.includes('could not find the');
  if (!isMissingCol) return false;
  if (!columnName) return true;
  return msg.includes(columnName.toLowerCase());
}

function decodeBase64UrlJson<T>(segment: string): T {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as T;
}

interface VerifiedAuthUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  phone?: string;
  phoneVerified?: boolean;
  displayName?: string;
  provider: 'supabase';
  userMetadata?: Record<string, unknown>;
}

interface SupabaseServerConfig {
  url: string;
  publishableKey: string;
  secretKey: string;
  secretFormat: 'sb_secret' | 'service_role' | 'missing';
  urlProjectRef?: string;
  publishableRefMismatch?: boolean;
  secretRefMismatch?: boolean;
}

function sanitizeEnvValueServer(raw?: string): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/\\r|\\n/g, '')
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/[\r\n]+/g, '')
    .trim();
}

function extractUrlProjectRefServer(rawUrl: string): string {
  const clean = sanitizeEnvValueServer(rawUrl).replace(/\/+$/, '');
  if (!clean) return '';
  try {
    const host = new URL(clean).hostname.toLowerCase();
    const match = /^([a-z0-9-]+)\.supabase\.(?:co|in)$/i.exec(host);
    return match ? match[1].toLowerCase() : '';
  } catch {
    return '';
  }
}

function extractJwtProjectRefServer(rawKey: string): string {
  const key = sanitizeEnvValueServer(rawKey);
  if (!key.startsWith('eyJ')) return '';
  try {
    const parts = key.split('.');
    if (parts.length !== 3) return '';
    const payload = decodeBase64UrlJson<{ ref?: unknown }>(parts[1]);
    return typeof payload.ref === 'string' ? payload.ref.trim().toLowerCase() : '';
  } catch {
    return '';
  }
}

function isSafeBrowserSupabaseKeyServer(rawKey: string): boolean {
  const key = sanitizeEnvValueServer(rawKey);
  if (!key) return false;
  const lower = key.toLowerCase();
  if (lower.startsWith('sb_secret_') || lower.includes('service_role')) {
    return false;
  }
  if (key.startsWith('eyJ')) {
    try {
      const parts = key.split('.');
      if (parts.length === 3) {
        const payload = decodeBase64UrlJson<{ role?: unknown }>(parts[1]);
        if (typeof payload.role === 'string' && payload.role.toLowerCase() === 'service_role') {
          return false;
        }
      }
    } catch {
      return false;
    }
  }
  return true;
}

function pickBestMatchingKeyServer(
  candidates: Array<{ value: string; kind: 'modern' | 'legacy' }>,
  urlProjectRef: string,
  requireSafeBrowser: boolean
): { value: string; kind: 'modern' | 'legacy' | 'missing'; refMismatch: boolean } {
  let sawValidSyntax = false;
  let allMismatched = false;
  for (const cand of candidates) {
    const clean = sanitizeEnvValueServer(cand.value);
    if (!clean) continue;
    if (requireSafeBrowser && !isSafeBrowserSupabaseKeyServer(clean)) continue;
    sawValidSyntax = true;
    const keyRef = extractJwtProjectRefServer(clean);
    if (urlProjectRef && keyRef && urlProjectRef !== keyRef) {
      allMismatched = true;
      continue;
    }
    return { value: clean, kind: cand.kind, refMismatch: false };
  }
  return {
    value: '',
    kind: 'missing',
    refMismatch: sawValidSyntax && allMismatched,
  };
}

function getSupabaseServerConfig(): SupabaseServerConfig {
  const url = (
    sanitizeEnvValueServer(process.env.SUPABASE_URL) ||
    sanitizeEnvValueServer(process.env.VITE_SUPABASE_URL)
  ).replace(/\/+$/, '');
  const urlProjectRef = extractUrlProjectRefServer(url);

  const pubPick = pickBestMatchingKeyServer(
    [
      { value: process.env.SUPABASE_PUBLISHABLE_KEY || '', kind: 'modern' },
      { value: process.env.VITE_SUPABASE_PUBLISHABLE_KEY || '', kind: 'modern' },
      { value: process.env.SUPABASE_ANON_KEY || '', kind: 'legacy' },
      { value: process.env.VITE_SUPABASE_ANON_KEY || '', kind: 'legacy' },
    ],
    urlProjectRef,
    true
  );

  const secPick = pickBestMatchingKeyServer(
    [
      { value: process.env.SUPABASE_SECRET_KEY || '', kind: 'modern' },
      { value: process.env.SUPABASE_SERVICE_ROLE_KEY || '', kind: 'legacy' },
    ],
    urlProjectRef,
    false
  );

  const secretFormat: SupabaseServerConfig['secretFormat'] = !secPick.value
    ? 'missing'
    : secPick.value.startsWith('sb_secret_') || secPick.kind === 'modern'
      ? 'sb_secret'
      : 'service_role';

  return {
    url,
    publishableKey: pubPick.value,
    secretKey: secPick.value,
    secretFormat,
    urlProjectRef,
    publishableRefMismatch: pubPick.refMismatch,
    secretRefMismatch: secPick.refMismatch,
  };
}

const CANONICAL_PRODUCTION_ORIGIN = 'https://www.offnotenergy.com';

function normalizeCanonicalHostOrigin(rawOrigin: string): string {
  try {
    const parsed = new URL(rawOrigin);
    const host = parsed.hostname.toLowerCase();
    if (host === 'offnotenergy.com' || host === 'www.offnotenergy.com') {
      return CANONICAL_PRODUCTION_ORIGIN;
    }
    return parsed.origin;
  } catch {
    return CANONICAL_PRODUCTION_ORIGIN;
  }
}

function getCanonicalSiteUrl(req?: Request): string {
  const explicitCandidates = [
    process.env.PUBLIC_SITE_URL,
    process.env.VITE_PUBLIC_SITE_URL,
    process.env.APP_URL,
  ];
  for (const raw of explicitCandidates) {
    const val = (raw || '').trim();
    if (!val) continue;
    const normalized = /^https?:\/\//i.test(val) ? val : `https://${val}`;
    try {
      const parsed = new URL(normalized);
      const host = parsed.hostname.toLowerCase();
      if (isProduction && (host === 'localhost' || host === '127.0.0.1')) continue;
      if (isVercelProduction && host.endsWith('.vercel.app')) continue;
      if (parsed.protocol === 'https:' || (!isProduction && parsed.protocol === 'http:')) {
        return normalizeCanonicalHostOrigin(parsed.origin);
      }
    } catch {
      // skip invalid URL
    }
  }
  if (isVercelProduction) {
    return CANONICAL_PRODUCTION_ORIGIN;
  }
  if (req) {
    const forwardedProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
      .split(',')[0]
      .trim();
    const forwardedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim();
    if (forwardedHost) {
      const hostName = forwardedHost.split(':')[0].toLowerCase();
      if (hostName === 'offnotenergy.com' || hostName === 'www.offnotenergy.com') {
        return CANONICAL_PRODUCTION_ORIGIN;
      }
      if (!isProduction || (hostName !== 'localhost' && hostName !== '127.0.0.1')) {
        return `${forwardedProto}://${forwardedHost}`;
      }
    }
  }
  const vercelFallbackCandidates = [
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
    process.env.VERCEL_URL,
  ];
  for (const raw of vercelFallbackCandidates) {
    const val = (raw || '').trim();
    if (!val) continue;
    const normalized = /^https?:\/\//i.test(val) ? val : `https://${val}`;
    try {
      const parsed = new URL(normalized);
      if (parsed.protocol === 'https:') {
        return normalizeCanonicalHostOrigin(parsed.origin);
      }
    } catch {
      // skip invalid URL
    }
  }
  return CANONICAL_PRODUCTION_ORIGIN;
}

function getBrowserSafePublicConfig(req?: Request) {
  const sb = getSupabaseServerConfig();
  let safeUrl = '';
  if (sb.url) {
    try {
      const parsed = new URL(sb.url);
      if (parsed.protocol === 'https:') {
        safeUrl = sb.url;
      }
    } catch {
      safeUrl = '';
    }
  }
  const rawPaystackPublic =
    sanitizeEnvValueServer(process.env.VITE_PAYSTACK_PUBLIC_KEY) ||
    sanitizeEnvValueServer(process.env.PAYSTACK_PUBLIC_KEY);
  const paystackPublicKey =
    rawPaystackPublic && !rawPaystackPublic.startsWith('sk_') ? rawPaystackPublic : '';
  const googleMapsApiKey =
    sanitizeEnvValueServer(process.env.VITE_GOOGLE_MAPS_API_KEY) ||
    sanitizeEnvValueServer(process.env.GOOGLE_MAPS_API_KEY);
  const publicSiteUrl = getCanonicalSiteUrl(req);

  return {
    supabaseUrl: safeUrl,
    supabasePublishableKey: sb.publishableKey,
    paystackPublicKey,
    googleMapsApiKey,
    publicSiteUrl,
  };
}

function safeJsonForHtmlScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

async function verifySupabaseAccessToken(accessToken: string): Promise<VerifiedAuthUser> {
  const sb = getSupabaseServerConfig();
  const candidateApiKeys = [sb.secretKey, sb.publishableKey].filter(
    (k, idx, arr) => Boolean(k) && arr.indexOf(k) === idx
  );
  if (!sb.url || candidateApiKeys.length === 0) {
    if (sb.publishableRefMismatch || sb.secretRefMismatch) {
      throw new Error(
        'SUPABASE_API_KEY_INVALID:Supabase URL project reference does not match configured Supabase API keys.'
      );
    }
    throw new Error('Supabase server environment variables are not configured.');
  }

  let lastRespOk = false;
  let lastPayload: Record<string, unknown> = {};
  let sawApiKeyError = false;

  for (const apiKey of candidateApiKeys) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    let resp: globalThis.Response;
    try {
      resp = await fetch(`${sb.url}/auth/v1/user`, {
        method: 'GET',
        headers: {
          apikey: apiKey,
          Authorization: `Bearer ${accessToken}`,
        },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    lastRespOk = resp.ok;
    lastPayload = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    if (resp.ok) {
      break;
    }

    const errDetail = String(
      lastPayload.message || lastPayload.msg || lastPayload.error_description || lastPayload.error || ''
    ).toLowerCase();
    if (errDetail.includes('invalid api key') || errDetail.includes('no api key')) {
      sawApiKeyError = true;
      continue;
    }
    break;
  }

  if (!lastRespOk) {
    if (sawApiKeyError) {
      throw new Error(
        'SUPABASE_API_KEY_INVALID:Supabase rejected the server API key ("Invalid API key"). Verify SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, and SUPABASE_SECRET_KEY belong to the same project.'
      );
    }
    throw new Error('Invalid or expired Supabase session token.');
  }

  const userJson = lastPayload as {
    id?: string;
    email?: string;
    phone?: string;
    email_confirmed_at?: string | null;
    phone_confirmed_at?: string | null;
    confirmed_at?: string | null;
    user_metadata?: Record<string, unknown>;
  };
  if (!userJson.id) {
    throw new Error('Supabase token did not return a user ID.');
  }
  return {
    uid: userJson.id,
    email: typeof userJson.email === 'string' ? userJson.email : '',
    emailVerified: Boolean(userJson.email_confirmed_at || (userJson.email && userJson.confirmed_at)),
    phone: typeof userJson.phone === 'string' ? userJson.phone : '',
    phoneVerified: Boolean(userJson.phone_confirmed_at || (userJson.phone && userJson.confirmed_at)),
    provider: 'supabase',
    userMetadata: userJson.user_metadata || {},
  };
}

function buildSupabaseAdminHeaders(
  secretKey: string,
  extra: Record<string, string> = {}
): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: secretKey,
    'Content-Type': 'application/json',
    ...extra,
  };
  if (secretKey.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${secretKey}`;
  }
  return headers;
}

async function findSupabaseAuthUserByEmail(email: string): Promise<{
  id: string;
  email?: string;
  email_confirmed_at?: string | null;
  confirmed_at?: string | null;
  identities?: Array<{ provider?: string }>;
} | null> {
  const sb = getSupabaseServerConfig();
  if (!sb.url || !sb.secretKey) return null;
  const target = email.trim().toLowerCase();
  for (let page = 1; page <= 10; page++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    let resp: globalThis.Response;
    try {
      resp = await fetch(`${sb.url}/auth/v1/admin/users?page=${page}&per_page=100`, {
        method: 'GET',
        headers: buildSupabaseAdminHeaders(sb.secretKey),
        signal: controller.signal,
      });
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
    if (!resp.ok) return null;
    const data = (await resp.json().catch(() => ({}))) as {
      users?: Array<{
        id: string;
        email?: string;
        email_confirmed_at?: string | null;
        confirmed_at?: string | null;
        identities?: Array<{ provider?: string }>;
      }>;
    };
    const list = Array.isArray(data.users) ? data.users : [];
    const hit = list.find((u) => typeof u.email === 'string' && u.email.toLowerCase() === target);
    if (hit) return hit;
    if (list.length < 100) break;
  }
  return null;
}

async function findSupabaseAuthUserByPhone(phoneDigits: string): Promise<{
  id: string;
  email?: string;
  phone?: string;
  phone_confirmed_at?: string | null;
  confirmed_at?: string | null;
  user_metadata?: Record<string, unknown>;
} | null> {
  const sb = getSupabaseServerConfig();
  if (!sb.url || !sb.secretKey) return null;
  const normalizedTarget = normalizeWhatsAppPhone(phoneDigits);
  if (!normalizedTarget) return null;
  for (let page = 1; page <= 10; page++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    let resp: globalThis.Response;
    try {
      resp = await fetch(`${sb.url}/auth/v1/admin/users?page=${page}&per_page=100`, {
        method: 'GET',
        headers: buildSupabaseAdminHeaders(sb.secretKey),
        signal: controller.signal,
      });
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
    if (!resp.ok) return null;
    const data = (await resp.json().catch(() => ({}))) as {
      users?: Array<{
        id: string;
        email?: string;
        phone?: string;
        phone_confirmed_at?: string | null;
        confirmed_at?: string | null;
        user_metadata?: Record<string, unknown>;
      }>;
    };
    const list = Array.isArray(data.users) ? data.users : [];
    const hit = list.find(
      (u) => typeof u.phone === 'string' && normalizeWhatsAppPhone(u.phone) === normalizedTarget
    );
    if (hit) return hit;
    if (list.length < 100) break;
  }
  return null;
}

async function fetchSupabaseRest<T>(
  pathAndQuery: string,
  options?: {
    method?: string;
    bearerToken?: string;
    body?: unknown;
    prefer?: string;
    useSecret?: boolean;
    timeoutMs?: number;
  }
): Promise<{ ok: boolean; status: number; code?: string; message?: string; data: T | null }> {
  const sb = getSupabaseServerConfig();
  const useSecret = options?.useSecret !== false && Boolean(sb.secretKey);
  const apiKey = useSecret ? sb.secretKey : sb.publishableKey;
  if (!sb.url || !apiKey) {
    return {
      ok: false,
      status: 503,
      code: 'SUPABASE_NOT_CONFIGURED',
      message: 'Supabase URL or API key is missing on server.',
      data: null,
    };
  }
  const authHeaderToken = useSecret
    ? sb.secretKey
    : options?.bearerToken || sb.publishableKey;

  const headers: Record<string, string> = {
    apikey: apiKey,
    'Content-Type': 'application/json',
  };
  if (authHeaderToken && (authHeaderToken.startsWith('eyJ') || (!useSecret && Boolean(options?.bearerToken)))) {
    headers.Authorization = `Bearer ${authHeaderToken}`;
  }
  if (options?.prefer) {
    headers.Prefer = options.prefer;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options?.timeoutMs ?? 12000);
  let resp: globalThis.Response;
  try {
    resp = await fetch(`${sb.url}/rest/v1/${pathAndQuery.replace(/^\/+/, '')}`, {
      method: options?.method || 'GET',
      headers,
      signal: controller.signal,
      ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });
  } catch (err) {
    return {
      ok: false,
      status: 504,
      code: 'TIMEOUT_OR_NETWORK',
      message: err instanceof Error ? err.message : 'Supabase request timed out.',
      data: null,
    };
  } finally {
    clearTimeout(timer);
  }

  const text = await resp.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!resp.ok) {
    const errObj = (parsed && typeof parsed === 'object' ? parsed : {}) as {
      code?: string;
      message?: string;
    };
    return {
      ok: false,
      status: resp.status,
      code: errObj.code,
      message: errObj.message || `HTTP ${resp.status}`,
      data: null,
    };
  }

  return {
    ok: true,
    status: resp.status,
    data: parsed as T,
  };
}

async function verifyCallerFromRequest(req: Request): Promise<VerifiedAuthUser> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    throw new Error('UNAUTHORIZED:Missing Bearer authentication token.');
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    throw new Error('UNAUTHORIZED:Empty authentication token.');
  }

  try {
    return await verifySupabaseAccessToken(idToken);
  } catch (sbErr) {
    throw new Error(
      `UNAUTHORIZED:${sbErr instanceof Error ? sbErr.message : 'Invalid or expired authentication token.'}`
    );
  }
}

interface SupabaseLookupProfile {
  id: string;
  auth_user_id?: string | null;
  email?: string | null;
  disabled?: boolean;
  display_name?: string;
  phone?: string;
  phone_normalized?: string | null;
  account_type?: string;
  installer_network_joined?: boolean;
  profile_completed?: boolean;
  phone_verified?: boolean;
  registration_source?: string;
  registered_by_staff_id?: string | null;
  registered_branch?: string | null;
  default_address?: string;
  default_city?: string;
  default_state?: string;
  suspended_at?: string | null;
  suspended_reason?: string | null;
  waitlist_status?: string;
  waitlist_joined_at?: string | null;
  launch_notified_at?: string | null;
  launch_sms_status?: string | null;
  launch_email_status?: string | null;
}

const PROFILE_LOOKUP_BASE_COLUMNS =
  'id,auth_user_id,email,disabled,display_name,phone,account_type,installer_network_joined,default_address,default_city,default_state,suspended_at,suspended_reason';

const PROFILE_LOOKUP_COLUMNS =
  `${PROFILE_LOOKUP_BASE_COLUMNS},waitlist_status,waitlist_joined_at,launch_notified_at,launch_sms_status,launch_email_status,phone_normalized,profile_completed,phone_verified,registration_source,registered_by_staff_id,registered_branch`;

async function upsertAdminStaffRowServer(params: {
  profileId?: string | null;
  email: string;
  displayName: string;
  role: string;
  branch: string;
  addedBy?: string;
  canRegisterCustomers?: boolean;
}): Promise<void> {
  const sb = getSupabaseServerConfig();
  if (!sb.url || !sb.secretKey) return;
  const cleanEmail = params.email.trim().toLowerCase().slice(0, 160);
  if (!cleanEmail) return;

  const existingRes = await fetchSupabaseRest<
    Array<{ id: string; profile_id?: string | null; role?: string; branch?: string; display_name?: string; active?: boolean }>
  >(
    `admin_users?select=id,profile_id,role,branch,display_name,active&email=ilike.${encodeURIComponent(cleanEmail)}&limit=1`
  );
  const existing = existingRes.ok && Array.isArray(existingRes.data) ? existingRes.data[0] : null;
  const existingByProf =
    !existing && params.profileId
      ? await fetchSupabaseRest<
          Array<{ id: string; profile_id?: string | null; role?: string; branch?: string; display_name?: string; active?: boolean }>
        >(
          `admin_users?select=id,profile_id,role,branch,display_name,active&profile_id=eq.${encodeURIComponent(params.profileId)}&limit=1`
        )
      : null;
  const target = existing || (existingByProf?.ok && Array.isArray(existingByProf.data) ? existingByProf.data[0] : null);
  const optionalGrant =
    typeof params.canRegisterCustomers === 'boolean'
      ? { can_register_customers: params.canRegisterCustomers }
      : {};

  const throwAdminWriteError = (res: { status?: number; code?: string; message?: string }, actionLabel: string): never => {
    const msg = String(res.message || '');
    if (res.code === '23514' || msg.includes('admin_users_role_check')) {
      throw new Error(
        `Database role constraint (admin_users_role_check) rejected role "${params.role}". Run the Phase 6 SQL migration (supabase/migrations/202612150001_staff_roles_attribution_onboarding.sql) in Supabase SQL Editor first.`
      );
    }
    throw new Error(msg || `Unable to ${actionLabel} staff record in admin_users.`);
  };

  if (target?.id) {
    let patchRes = await fetchSupabaseRest(`admin_users?id=eq.${encodeURIComponent(target.id)}`, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: {
        ...(params.profileId ? { profile_id: params.profileId } : {}),
        email: cleanEmail,
        ...(target.display_name ? {} : { display_name: params.displayName }),
        role: params.role,
        branch: params.branch,
        active: true,
        ...optionalGrant,
      },
    });
    if (!patchRes.ok && isSchemaCacheMissingColumnError(patchRes, 'can_register_customers')) {
      patchRes = await fetchSupabaseRest(`admin_users?id=eq.${encodeURIComponent(target.id)}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: {
          ...(params.profileId ? { profile_id: params.profileId } : {}),
          email: cleanEmail,
          ...(target.display_name ? {} : { display_name: params.displayName }),
          role: params.role,
          branch: params.branch,
          active: true,
        },
      });
    }
    if (!patchRes.ok) {
      throwAdminWriteError(patchRes, 'update');
    }
  } else if (params.profileId) {
    let insRes = await fetchSupabaseRest('admin_users?on_conflict=profile_id', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: {
        profile_id: params.profileId,
        email: cleanEmail,
        display_name: params.displayName,
        role: params.role,
        branch: params.branch,
        active: true,
        ...optionalGrant,
        ...(params.addedBy ? { added_by: params.addedBy } : {}),
      },
    });
    if (!insRes.ok && isSchemaCacheMissingColumnError(insRes, 'can_register_customers')) {
      insRes = await fetchSupabaseRest('admin_users?on_conflict=profile_id', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=minimal',
        body: {
          profile_id: params.profileId,
          email: cleanEmail,
          display_name: params.displayName,
          role: params.role,
          branch: params.branch,
          active: true,
          ...(params.addedBy ? { added_by: params.addedBy } : {}),
        },
      });
    }
    if (!insRes.ok) {
      throwAdminWriteError(insRes, 'upsert');
    }
  } else {
    let postRes = await fetchSupabaseRest('admin_users', {
      method: 'POST',
      prefer: 'return=minimal',
      body: {
        email: cleanEmail,
        display_name: params.displayName,
        role: params.role,
        branch: params.branch,
        active: true,
        ...optionalGrant,
        ...(params.addedBy ? { added_by: params.addedBy } : {}),
      },
    });
    if (!postRes.ok && isSchemaCacheMissingColumnError(postRes, 'can_register_customers')) {
      postRes = await fetchSupabaseRest('admin_users', {
        method: 'POST',
        prefer: 'return=minimal',
        body: {
          email: cleanEmail,
          display_name: params.displayName,
          role: params.role,
          branch: params.branch,
          active: true,
          ...(params.addedBy ? { added_by: params.addedBy } : {}),
        },
      });
    }
    if (!postRes.ok) {
      throwAdminWriteError(postRes, 'create');
    }
  }

  // Non-destructive classification: preserve customer row, orders, payments, contacts & attribution, while marking is_staff_account = true
  const nowIso = new Date().toISOString();
  const markCustomerAsStaff = async (filterQuery: string) => {
    const res = await fetchSupabaseRest(`customers?${filterQuery}`, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: { is_staff_account: true, staff_classified_at: nowIso, updated_at: nowIso },
    });
    if (!res.ok && isSchemaCacheMissingColumnError(res)) {
      return;
    }
  };

  if (params.profileId) {
    const pid = params.profileId;
    await Promise.allSettled([
      markCustomerAsStaff(`profile_id=eq.${encodeURIComponent(pid)}`),
      fetchSupabaseRest(`profiles?id=eq.${encodeURIComponent(pid)}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: { waitlist_status: 'ACTIVE', account_type: 'end_user', profile_completed: true },
      }).then((r) =>
        !r.ok && isSchemaCacheMissingColumnError(r, 'profile_completed')
          ? fetchSupabaseRest(`profiles?id=eq.${encodeURIComponent(pid)}`, {
              method: 'PATCH',
              prefer: 'return=minimal',
              body: { waitlist_status: 'ACTIVE', account_type: 'end_user' },
            })
          : r
      ),
    ]);
  } else {
    await markCustomerAsStaff(`email=ilike.${encodeURIComponent(cleanEmail)}`).catch(() => undefined);
  }
}

async function lookupSupabaseStaffAndProfile(
  authUserId: string,
  email: string,
  idToken: string,
  options?: { emailVerified?: boolean; displayName?: string; phone?: string }
): Promise<{
  schemaReady: boolean;
  profile: SupabaseLookupProfile | null;
  adminUser: {
    id?: string;
    role: string;
    active: boolean;
    branch?: string;
    display_name?: string;
    email?: string;
    can_register_customers?: boolean;
  } | null;
}> {
  let selectCols = PROFILE_LOOKUP_COLUMNS;
  let [profileRes, adminByEmailRes] = await Promise.all([
    fetchSupabaseRest<Array<SupabaseLookupProfile>>(
      `profiles?select=${selectCols}&auth_user_id=eq.${encodeURIComponent(authUserId)}&limit=1`,
      { bearerToken: idToken, timeoutMs: 4500 }
    ),
    email
      ? fetchSupabaseRest<
          Array<{
            id?: string;
            profile_id?: string | null;
            role: string;
            active: boolean;
            branch?: string;
            display_name?: string;
            email?: string;
            can_register_customers?: boolean;
          }>
        >(
          `admin_users?select=*&email=ilike.${encodeURIComponent(email)}&limit=1`,
          { bearerToken: idToken, timeoutMs: 4500 }
        )
      : Promise.resolve({ ok: true, status: 200, data: null }),
  ]);

  if (!profileRes.ok && isSchemaCacheMissingColumnError(profileRes)) {
    selectCols = PROFILE_LOOKUP_BASE_COLUMNS;
    profileRes = await fetchSupabaseRest<Array<SupabaseLookupProfile>>(
      `profiles?select=${selectCols}&auth_user_id=eq.${encodeURIComponent(authUserId)}&limit=1`,
      { bearerToken: idToken, timeoutMs: 4500 }
    );
  }

  if (!profileRes.ok && (profileRes.code === 'PGRST205' || profileRes.status === 404)) {
    return { schemaReady: false, profile: null, adminUser: null };
  }

  let profile = Array.isArray(profileRes.data) && profileRes.data[0] ? profileRes.data[0] : null;
  if (!profile && email) {
    let byEmail = await fetchSupabaseRest<Array<SupabaseLookupProfile>>(
      `profiles?select=${selectCols}&email=ilike.${encodeURIComponent(email)}&limit=1`,
      {
        bearerToken: idToken,
        timeoutMs: 4500,
      }
    );
    if (!byEmail.ok && isSchemaCacheMissingColumnError(byEmail)) {
      selectCols = PROFILE_LOOKUP_BASE_COLUMNS;
      byEmail = await fetchSupabaseRest<Array<SupabaseLookupProfile>>(
        `profiles?select=${selectCols}&email=ilike.${encodeURIComponent(email)}&limit=1`,
        {
          bearerToken: idToken,
          timeoutMs: 4500,
        }
      );
    }
    if (byEmail.ok && Array.isArray(byEmail.data) && byEmail.data[0]) {
      profile = byEmail.data[0];
    }
  }
  if (!profile && options?.phone) {
    const phoneDigits = normalizeWhatsAppPhone(options.phone);
    if (phoneDigits.length >= 10) {
      const byPhone = await fetchSupabaseRest<Array<SupabaseLookupProfile>>(
        `profiles?select=${selectCols}&phone_normalized=eq.${encodeURIComponent(phoneDigits)}&limit=1`,
        {
          bearerToken: idToken,
          timeoutMs: 4500,
        }
      );
      if (byPhone.ok && Array.isArray(byPhone.data) && byPhone.data[0]) {
        profile = byPhone.data[0];
      }
    }
  }

  let rawAdminRow =
    adminByEmailRes.ok && Array.isArray(adminByEmailRes.data) && adminByEmailRes.data[0]
      ? adminByEmailRes.data[0]
      : null;

  if (!rawAdminRow && profile?.id) {
    const adminRes = await fetchSupabaseRest<
      Array<{
        id?: string;
        profile_id?: string | null;
        role: string;
        active: boolean;
        branch?: string;
        display_name?: string;
        email?: string;
        can_register_customers?: boolean;
      }>
    >(
      `admin_users?select=*&profile_id=eq.${encodeURIComponent(profile.id)}&limit=1`,
      { bearerToken: idToken, timeoutMs: 4500 }
    );
    if (adminRes.ok && Array.isArray(adminRes.data) && adminRes.data[0]) {
      rawAdminRow = adminRes.data[0];
    }
  }

  let adminUser: {
    id?: string;
    role: string;
    active: boolean;
    branch?: string;
    display_name?: string;
    email?: string;
    can_register_customers?: boolean;
  } | null = rawAdminRow
    ? {
        id: rawAdminRow.id,
        role: rawAdminRow.role,
        active: rawAdminRow.active,
        branch: rawAdminRow.branch,
        display_name: rawAdminRow.display_name,
        email: rawAdminRow.email,
        can_register_customers: Boolean(rawAdminRow.can_register_customers),
      }
    : null;

  const cleanEmail = (email || profile?.email || '').trim().toLowerCase();
  const displayName = (
    rawAdminRow?.display_name ||
    profile?.display_name ||
    options?.displayName ||
    cleanEmail.split('@')[0] ||
    'OFFNOT Staff'
  ).trim();

  // Auto-reconcile Super Admin owner & @offnotenergy.com domain staff accounts
  const eligibleSuperAdminOwner =
    isSuperAdminEmail(cleanEmail) && (Boolean(options?.emailVerified) || Boolean(rawAdminRow));
  const eligibleDomainStaff =
    isOfficialStaffEmail(cleanEmail) &&
    (Boolean(options?.emailVerified) || Boolean(rawAdminRow));

  if (
    eligibleSuperAdminOwner ||
    eligibleDomainStaff ||
    (rawAdminRow && (cleanEmail.includes('simon') || /\bceo\b/i.test(displayName)))
  ) {
    const inferred = inferOffnotStaffRoleAndBranch(
      cleanEmail,
      displayName,
      rawAdminRow?.role,
      rawAdminRow?.branch
    );
    const needsSync =
      !rawAdminRow ||
      !rawAdminRow.active ||
      rawAdminRow.role !== inferred.role ||
      (profile?.id && rawAdminRow.profile_id !== profile.id);

    if (needsSync && cleanEmail) {
      await upsertAdminStaffRowServer({
        profileId: profile?.id || null,
        email: cleanEmail,
        displayName,
        role: inferred.role,
        branch: inferred.branch,
      }).catch(() => undefined);
    }

    if (eligibleSuperAdminOwner || eligibleDomainStaff || rawAdminRow?.active) {
      adminUser = {
        id: rawAdminRow?.id,
        role: inferred.role,
        active: true,
        branch: inferred.branch,
        display_name: displayName,
        email: cleanEmail,
        can_register_customers: Boolean(rawAdminRow?.can_register_customers),
      };
    }
  }

  return { schemaReady: true, profile, adminUser };
}

async function verifyAuthorizedStaffFromRequest(
  req: Request
): Promise<{ uid: string; email: string; role: string }> {
  const verifiedUser = await verifyCallerFromRequest(req);
  const idToken = (req.headers.authorization || '').slice(7).trim();
  const { adminUser, profile } = await lookupSupabaseStaffAndProfile(
    verifiedUser.uid,
    verifiedUser.email,
    idToken,
    { emailVerified: verifiedUser.emailVerified }
  );
  const isActive = Boolean(adminUser?.active && profile?.disabled !== true);
  const role = adminUser?.role || '';
  if (!isActive || !['super_admin', 'ceo', 'managing_director', 'manager'].includes(role)) {
    throw new Error('FORBIDDEN:Insufficient role permissions for this management operation.');
  }
  return { uid: verifiedUser.uid, email: verifiedUser.email, role };
}

async function isAnyActiveStaffFromToken(
  uid: string,
  email: string,
  emailVerified: boolean,
  idToken: string
): Promise<boolean> {
  try {
    const { adminUser, profile } = await lookupSupabaseStaffAndProfile(uid, email, idToken, {
      emailVerified,
    });
    return Boolean(adminUser?.active && profile?.disabled !== true);
  } catch {
    return false;
  }
}

async function isUserSuspendedFromToken(
  uid: string,
  email: string,
  emailVerified: boolean,
  idToken: string
): Promise<boolean> {
  try {
    const { profile } = await lookupSupabaseStaffAndProfile(uid, email, idToken, {
      emailVerified,
    });
    return profile?.disabled === true;
  } catch {
    return false;
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function isValidEmail(email: unknown): email is string {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 160;
}

function normalizeWhatsAppPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.startsWith('0') && digits.length === 11) {
    return `234${digits.slice(1)}`;
  }
  return digits;
}

function isSafePublicHttpsUrl(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr.trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.endsWith('.nip.io') ||
      host.endsWith('.sslip.io') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^f[cd][0-9a-f]{2}:/i.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

interface WhatsAppStoreConfig {
  autoWhatsAppWelcome: boolean;
  whatsAppProvider: 'meta_cloud' | 'termii' | 'webhook';
  whatsAppPhoneNumberId: string;
  whatsAppSenderId: string;
  whatsAppWelcomeTemplate: string;
}

const DEFAULT_WA_WELCOME_TEMPLATE =
  'Welcome to OFFNOT ENERGY, {{name}}! Your account ({{phone}}) is now active. Browse solar packages & flexible 1-year Pay-Small plans anytime.';

async function readStoreWhatsAppSettings(idToken: string): Promise<WhatsAppStoreConfig> {
  const defaults: WhatsAppStoreConfig = {
    autoWhatsAppWelcome: true,
    whatsAppProvider: 'meta_cloud',
    whatsAppPhoneNumberId: '',
    whatsAppSenderId: 'OFFNOT ENERGY',
    whatsAppWelcomeTemplate: DEFAULT_WA_WELCOME_TEMPLATE,
  };
  try {
    const settingsRes = await fetchSupabaseRest<
      Array<{
        auto_whatsapp_welcome?: boolean;
        whatsapp_provider?: string;
        whatsapp_phone_number_id?: string;
        whatsapp_sender_id?: string;
        whatsapp_welcome_template?: string;
      }>
    >(
      'store_settings?select=auto_whatsapp_welcome,whatsapp_provider,whatsapp_phone_number_id,whatsapp_sender_id,whatsapp_welcome_template&id=eq.storeConfig&limit=1',
      { bearerToken: idToken, timeoutMs: 4000 }
    );
    const row = settingsRes.ok && Array.isArray(settingsRes.data) ? settingsRes.data[0] : null;
    if (!row) return defaults;
    const providerRaw = row.whatsapp_provider;
    const whatsAppProvider =
      providerRaw === 'termii' || providerRaw === 'webhook' ? providerRaw : 'meta_cloud';
    return {
      autoWhatsAppWelcome: row.auto_whatsapp_welcome !== false,
      whatsAppProvider,
      whatsAppPhoneNumberId: (row.whatsapp_phone_number_id || '').trim(),
      whatsAppSenderId: (row.whatsapp_sender_id || 'OFFNOT ENERGY').trim(),
      whatsAppWelcomeTemplate:
        (row.whatsapp_welcome_template || '').trim() || DEFAULT_WA_WELCOME_TEMPLATE,
    };
  } catch {
    return defaults;
  }
}

function isAllowedOrigin(origin: string, req: Request): boolean {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    if (isVercelProduction && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    const reqHostHeader = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().split(',')[0].trim().toLowerCase();
    const reqHostName = reqHostHeader.split(':')[0];
    if (reqHostName && host === reqHostName) return true;
    if (host === 'offnotenergy.com' || host === 'www.offnotenergy.com') return true;
    if (host === 'offnotenergy-pay-small.vercel.app') return true;
    const appUrl = process.env.APP_URL?.trim();
    if (appUrl && /^https?:\/\//i.test(appUrl)) {
      try {
        if (new URL(appUrl).origin === parsed.origin) return true;
      } catch {
        // ignore invalid APP_URL
      }
    }
    const publicSiteUrl = (process.env.PUBLIC_SITE_URL || process.env.VITE_PUBLIC_SITE_URL || '').trim();
    if (publicSiteUrl && /^https?:\/\//i.test(publicSiteUrl)) {
      try {
        if (new URL(publicSiteUrl).origin === parsed.origin) return true;
      } catch {
        // ignore invalid PUBLIC_SITE_URL
      }
    }
    const vercelHosts = [
      process.env.VERCEL_URL,
      process.env.VERCEL_PROJECT_PRODUCTION_URL,
      process.env.VERCEL_BRANCH_URL,
    ];
    for (const vh of vercelHosts) {
      const cleanVh = (vh || '').trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
      if (cleanVh && host === cleanVh) return true;
    }
    const extraOrigins = (process.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const candidate of extraOrigins) {
      try {
        if (new URL(candidate).origin === parsed.origin) return true;
      } catch {
        if (candidate.toLowerCase() === host) return true;
      }
    }
    if (!isVercelProduction) {
      if (host === 'localhost' || host === '127.0.0.1') return true;
      if (
        host.endsWith('.run.app') ||
        host.endsWith('.aistudio.google.com') ||
        host.endsWith('.googleusercontent.com')
      ) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

function resolveSafeSameOriginCallback(rawUrl: unknown, req: Request): string | undefined {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return undefined;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
    if (!isAllowedOrigin(parsed.origin, req)) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

interface RateBucket {
  timestamps: number[];
}

const rateLimitStore = new Map<string, RateBucket>();

function createRateLimiter(bucketName: string, maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: () => void) => {
    const now = Date.now();
    const rawIp = (req.ip || req.socket.remoteAddress || 'unknown').toString();
    const key = `${bucketName}:${rawIp}`;
    const bucket = rateLimitStore.get(key) || { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((t) => now - t < windowMs);
    if (bucket.timestamps.length >= maxRequests) {
      const oldest = bucket.timestamps[0] || now;
      const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'RATE_LIMITED',
        message: 'Too many requests. Please wait a moment and try again.',
      });
      return;
    }
    bucket.timestamps.push(now);
    rateLimitStore.set(key, bucket);

    if (rateLimitStore.size > 5000) {
      for (const [k, v] of rateLimitStore.entries()) {
        if (v.timestamps.length === 0 || now - v.timestamps[v.timestamps.length - 1] >= windowMs) {
          rateLimitStore.delete(k);
        }
      }
    }
    next();
  };
}

const SENSITIVE_PATH_PATTERN =
  /^\/(?:\.env.*|\.git(?:\/|$).*|\.aistudio(?:\/|$).*|\.gmp_cache(?:\/|$).*|api\/index\.ts|supabase(?:\/|$).*|scripts(?:\/|$).*|server\.ts|vercel\.json|package\.json|package-lock\.json|bun\.lock|tsconfig\.json|vite\.config\.ts|eslint\.config\.js|walkthrough\.md|metadata\.json)$/i;

let cachedProdIndexHtml: string | null = null;

function resolveProdIndexHtmlPath(distDir: string): string | null {
  const candidates = [
    path.join(distDir, 'index.html'),
    path.resolve(process.cwd(), 'dist', 'index.html'),
    path.resolve(__dirname, '..', 'dist', 'index.html'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function renderProductionHtmlWithConfig(distDir: string, req?: Request): string | null {
  const indexHtml = resolveProdIndexHtmlPath(distDir);
  if (!indexHtml) return null;
  if (!cachedProdIndexHtml) {
    cachedProdIndexHtml = fs.readFileSync(indexHtml, 'utf8');
  }
  const safeCfgScript = `<script>window.__OFFNOT_RUNTIME_CONFIG__=${safeJsonForHtmlScript(
    getBrowserSafePublicConfig(req)
  )};</script>`;
  if (cachedProdIndexHtml.includes('</head>')) {
    return cachedProdIndexHtml.replace('</head>', `${safeCfgScript}\n</head>`);
  }
  return `${safeCfgScript}\n${cachedProdIndexHtml}`;
}

function isSocialCatalogPreviewRequest(req?: Request): boolean {
  if (!req) return false;
  const routeParam = typeof req.query?.route === 'string' ? req.query.route.trim() : '';
  return routeParam === 'product-detail' || routeParam === 'package-detail';
}

async function applyDynamicSocialMetaIfRequested(html: string, req?: Request): Promise<string> {
  if (!req || !isSocialCatalogPreviewRequest(req)) {
    return html;
  }

  const routeParam = typeof req.query?.route === 'string' ? req.query.route.trim() : '';
  try {
    if (routeParam === 'product-detail') {
      const prodId = sanitizeCatalogIdParam(req.query?.prod);
      if (!prodId) {
        return injectSocialMetadataIntoHtml(html, buildPrivateOrMissingFallbackSocialMeta());
      }
      let res = await fetchSupabaseRest<SocialMetaProductRow[]>(
        `products?select=id,name,category,description,image_url,gallery_images,is_published,is_demo&id=eq.${encodeURIComponent(
          prodId
        )}&is_published=eq.true&is_demo=not.is.true&limit=1`,
        { useSecret: false, timeoutMs: 2500 }
      );
      if (!res.ok && isSchemaCacheMissingColumnError(res, 'gallery_images')) {
        res = await fetchSupabaseRest<SocialMetaProductRow[]>(
          `products?select=id,name,category,description,image_url,is_published,is_demo&id=eq.${encodeURIComponent(
            prodId
          )}&is_published=eq.true&is_demo=not.is.true&limit=1`,
          { useSecret: false, timeoutMs: 2500 }
        );
      }
      if (!res.ok) {
        return html;
      }
      const row = Array.isArray(res.data) ? res.data[0] : null;
      const meta = buildPublicProductSocialMeta(row);
      return injectSocialMetadataIntoHtml(
        html,
        meta || buildPrivateOrMissingFallbackSocialMeta()
      );
    }

    if (routeParam === 'package-detail') {
      const pkgId = sanitizeCatalogIdParam(req.query?.pkg);
      if (!pkgId) {
        return injectSocialMetadataIntoHtml(html, buildPrivateOrMissingFallbackSocialMeta());
      }
      let res = await fetchSupabaseRest<SocialMetaPackageRow[]>(
        `solar_packages?select=id,name,description,capacity_kva,image_url,gallery_images,is_published,is_demo,is_special_customer_package,assigned_user_id&id=eq.${encodeURIComponent(
          pkgId
        )}&is_published=eq.true&is_demo=not.is.true&is_special_customer_package=not.is.true&assigned_user_id=is.null&limit=1`,
        { useSecret: false, timeoutMs: 2500 }
      );
      if (!res.ok && isSchemaCacheMissingColumnError(res, 'gallery_images')) {
        res = await fetchSupabaseRest<SocialMetaPackageRow[]>(
          `solar_packages?select=id,name,description,capacity_kva,image_url,is_published,is_demo,is_special_customer_package,assigned_user_id&id=eq.${encodeURIComponent(
            pkgId
          )}&is_published=eq.true&is_demo=not.is.true&is_special_customer_package=not.is.true&assigned_user_id=is.null&limit=1`,
          { useSecret: false, timeoutMs: 2500 }
        );
      }
      if (!res.ok) {
        return html;
      }
      const row = Array.isArray(res.data) ? res.data[0] : null;
      const meta = buildPublicPackageSocialMeta(row);
      return injectSocialMetadataIntoHtml(
        html,
        meta || buildPrivateOrMissingFallbackSocialMeta()
      );
    }
  } catch {
    return html;
  }

  return html;
}

export function createApp(): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const cspDirectives = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    isVercelProduction
      ? "frame-ancestors 'self'"
      : "frame-ancestors 'self' https://aistudio.google.com https://*.aistudio.google.com",
    "script-src 'self' 'unsafe-inline'" +
      (isProduction ? '' : " 'unsafe-eval'") +
      ' https://maps.googleapis.com https://maps.gstatic.com https://*.gstatic.com https://js.paystack.co https://checkout.paystack.com',
    "style-src 'self' 'unsafe-inline' https://maps.gstatic.com",
    "font-src 'self' data:",
    "img-src 'self' data: blob: https:",
    "connect-src 'self' https://*.supabase.co https://*.supabase.in wss://*.supabase.co wss://*.supabase.in https://api.paystack.co https://checkout.paystack.com https://maps.googleapis.com https://*.googleapis.com https://*.gstatic.com",
    "frame-src 'self' https://*.supabase.co https://accounts.google.com https://checkout.paystack.com https://js.paystack.co",
    "worker-src 'self' blob:",
    "manifest-src 'self' blob:",
    "form-action 'self' https://*.supabase.co https://checkout.paystack.com",
  ].join('; ');

  // Global Security Headers
  app.use((_req, res, next) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-DNS-Pref-Control', 'off');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self), payment=()');
    res.setHeader('Content-Security-Policy', cspDirectives);
    if (isProduction) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // Production canonical host & HTTPS enforcement (offnotenergy.com / http -> https://www.offnotenergy.com; never redirect static assets or API routes)
  app.use((req, res, next) => {
    if (!isVercelProduction) {
      next();
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    if (
      req.path.startsWith('/api/') ||
      req.path.startsWith('/assets/') ||
      req.path.startsWith('/src/assets/') ||
      /\.(?:js|mjs|css|map|png|jpg|jpeg|webp|svg|ico|woff2?|ttf|json|webmanifest|txt|xml)$/i.test(
        req.path
      )
    ) {
      next();
      return;
    }
    const forwardedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const hostNoPort = forwardedHost.split(':')[0];
    const forwardedProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (
      hostNoPort === 'offnotenergy.com' ||
      (hostNoPort === 'www.offnotenergy.com' && forwardedProto === 'http')
    ) {
      res.redirect(308, `${CANONICAL_PRODUCTION_ORIGIN}${req.originalUrl || '/'}`);
      return;
    }
    next();
  });

  const ROBOTS_TXT_BODY = [
    'User-agent: *',
    'Allow: /',
    'Allow: /favicon.ico',
    'Allow: /favicon-48x48.png',
    'Allow: /favicon-96x96.png',
    'Allow: /apple-touch-icon.png',
    'Allow: /og-image.jpg',
    'Allow: /assets/',
    'Disallow: /api/',
    'Disallow: /admin',
    'Disallow: /checkout',
    'Disallow: /account',
    'Disallow: /auth',
    'Disallow: /wishlist',
    'Disallow: /*?route=admin',
    'Disallow: /*?route=checkout',
    'Disallow: /*?route=account',
    'Disallow: /*?route=auth',
    'Disallow: /*?route=wishlist',
    '',
    `Sitemap: ${CANONICAL_PRODUCTION_ORIGIN}/sitemap.xml`,
    '',
  ].join('\n');

  const escapeXmlValue = (raw: string): string =>
    raw
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');

  const formatSitemapLastMod = (rawDate?: string | null): string | null => {
    if (!rawDate) return null;
    const ms = Date.parse(rawDate);
    if (!Number.isFinite(ms)) return null;
    return new Date(ms).toISOString().split('T')[0];
  };

  app.get('/robots.txt', (_req: Request, res: Response) => {
    res
      .status(200)
      .type('text/plain; charset=utf-8')
      .setHeader('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400')
      .send(ROBOTS_TXT_BODY);
  });

  app.get('/sitemap.xml', async (_req: Request, res: Response) => {
    const entries: Array<{
      loc: string;
      changefreq: 'daily' | 'weekly' | 'monthly';
      priority: string;
      lastmod?: string | null;
    }> = [];
    const seenLocs = new Set<string>();
    const pushEntry = (
      loc: string,
      changefreq: 'daily' | 'weekly' | 'monthly',
      priority: string,
      lastmod?: string | null
    ) => {
      if (seenLocs.has(loc)) return;
      seenLocs.add(loc);
      entries.push({ loc, changefreq, priority, lastmod });
    };

    try {
      const settingsRes = await fetchSupabaseRest<Array<{ store_status?: string; updated_at?: string }>>(
        'store_settings?id=eq.storeConfig&select=store_status,updated_at&limit=1',
        { useSecret: false, timeoutMs: 4500 }
      );
      const settingsRow =
        settingsRes.ok && Array.isArray(settingsRes.data) ? settingsRes.data[0] : undefined;
      const storeStatus = String(settingsRow?.store_status || 'PRE-LAUNCH')
        .trim()
        .toUpperCase();
      const storeLastMod = formatSitemapLastMod(settingsRow?.updated_at);

      pushEntry(`${CANONICAL_PRODUCTION_ORIGIN}/`, 'daily', '1.0', storeLastMod);

      if (storeStatus === 'LIVE') {
        pushEntry(`${CANONICAL_PRODUCTION_ORIGIN}/?route=shop`, 'daily', '0.9', storeLastMod);
        pushEntry(`${CANONICAL_PRODUCTION_ORIGIN}/?route=packages`, 'daily', '0.9', storeLastMod);
        pushEntry(`${CANONICAL_PRODUCTION_ORIGIN}/?route=services`, 'weekly', '0.8', storeLastMod);
        pushEntry(`${CANONICAL_PRODUCTION_ORIGIN}/?route=how-it-works`, 'weekly', '0.8', storeLastMod);
        pushEntry(`${CANONICAL_PRODUCTION_ORIGIN}/?route=about`, 'monthly', '0.7', storeLastMod);
        pushEntry(`${CANONICAL_PRODUCTION_ORIGIN}/?route=contact`, 'monthly', '0.7', storeLastMod);
        pushEntry(`${CANONICAL_PRODUCTION_ORIGIN}/?route=policies`, 'monthly', '0.4', storeLastMod);

        const [catRes, prodRes, pkgRes] = await Promise.allSettled([
          fetchSupabaseRest<Array<{ name?: string; updated_at?: string }>>(
            'product_categories?is_active=eq.true&select=name,updated_at&order=sort_order.asc&limit=50',
            { useSecret: false, timeoutMs: 4500 }
          ),
          fetchSupabaseRest<Array<{ id?: string; updated_at?: string }>>(
            'products?is_published=eq.true&is_demo=not.is.true&select=id,updated_at&order=created_at.desc&limit=500',
            { useSecret: false, timeoutMs: 4500 }
          ),
          fetchSupabaseRest<Array<{ id?: string; updated_at?: string }>>(
            'solar_packages?is_published=eq.true&is_demo=not.is.true&is_special_customer_package=not.is.true&assigned_user_id=is.null&select=id,updated_at&order=created_at.desc&limit=200',
            { useSecret: false, timeoutMs: 4500 }
          ),
        ]);

        if (catRes.status === 'fulfilled' && catRes.value.ok && Array.isArray(catRes.value.data)) {
          for (const cat of catRes.value.data) {
            const catName = String(cat?.name || '').trim();
            if (!catName) continue;
            pushEntry(
              `${CANONICAL_PRODUCTION_ORIGIN}/?route=shop&cat=${encodeURIComponent(catName)}`,
              'daily',
              '0.8',
              formatSitemapLastMod(cat.updated_at)
            );
          }
        }

        if (prodRes.status === 'fulfilled' && prodRes.value.ok && Array.isArray(prodRes.value.data)) {
          for (const prod of prodRes.value.data) {
            const prodId = String(prod?.id || '').trim();
            if (!prodId) continue;
            pushEntry(
              `${CANONICAL_PRODUCTION_ORIGIN}/?route=product-detail&prod=${encodeURIComponent(prodId)}`,
              'weekly',
              '0.8',
              formatSitemapLastMod(prod.updated_at)
            );
          }
        }

        if (pkgRes.status === 'fulfilled' && pkgRes.value.ok && Array.isArray(pkgRes.value.data)) {
          for (const pkg of pkgRes.value.data) {
            const pkgId = String(pkg?.id || '').trim();
            if (!pkgId) continue;
            pushEntry(
              `${CANONICAL_PRODUCTION_ORIGIN}/?route=package-detail&pkg=${encodeURIComponent(pkgId)}`,
              'weekly',
              '0.8',
              formatSitemapLastMod(pkg.updated_at)
            );
          }
        }
      } else {
        pushEntry(`${CANONICAL_PRODUCTION_ORIGIN}/?route=policies`, 'monthly', '0.4', storeLastMod);
      }
    } catch {
      pushEntry(`${CANONICAL_PRODUCTION_ORIGIN}/`, 'daily', '1.0');
      pushEntry(`${CANONICAL_PRODUCTION_ORIGIN}/?route=policies`, 'monthly', '0.4');
    }

    const urlBlocks = entries
      .map((entry) => {
        const lastmodLine = entry.lastmod ? `\n    <lastmod>${escapeXmlValue(entry.lastmod)}</lastmod>` : '';
        return (
          `  <url>\n` +
          `    <loc>${escapeXmlValue(entry.loc)}</loc>${lastmodLine}\n` +
          `    <changefreq>${entry.changefreq}</changefreq>\n` +
          `    <priority>${entry.priority}</priority>\n` +
          `  </url>`
        );
      })
      .join('\n');

    const xml =
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      `${urlBlocks}\n` +
      `</urlset>\n`;

    res
      .status(200)
      .type('application/xml; charset=utf-8')
      .setHeader('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400')
      .send(xml);
  });

  // Block direct HTTP access to internal config, dotfiles, or server source files
  app.use((req, res, next) => {
    let decodedPath = req.path;
    try {
      decodedPath = decodeURIComponent(req.path);
    } catch {
      res.status(400).json({ error: 'INVALID_PATH' });
      return;
    }
    const isViteDevCache =
      !isProduction && decodedPath.startsWith('/node_modules/.vite/');
    const isHiddenDotfile =
      /\/\.[^/]+/.test(decodedPath) &&
      !decodedPath.startsWith('/.well-known/') &&
      !isViteDevCache;
    if (isHiddenDotfile || SENSITIVE_PATH_PATTERN.test(decodedPath)) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    next();
  });

  // Strict CORS Policy for /api/*
  app.use('/api', (req, res, next) => {
    res.setHeader('Vary', 'Origin');
    res.setHeader('Cache-Control', 'no-store');
    const origin = req.headers.origin;
    if (typeof origin === 'string' && origin.length > 0) {
      if (!isAllowedOrigin(origin, req)) {
        res.status(403).json({
          error: 'CORS_ORIGIN_FORBIDDEN',
          message: 'Cross-origin requests from this origin are not permitted.',
        });
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Max-Age', '600');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Rate limiting on /api/*
  app.use('/api/payments/paystack/webhook', createRateLimiter('paystack_webhook', 120, 60_000));
  app.use('/api/payments', createRateLimiter('payments', 20, 60_000));
  app.use('/api/orders', createRateLimiter('orders', 25, 60_000));
  app.use('/api/admin', createRateLimiter('admin', 35, 60_000));
  app.use('/api/waitlist', createRateLimiter('waitlist', 15, 60_000));
  app.use('/api/store', createRateLimiter('store_launch', 60, 60_000));
  app.use('/api/inquiries', createRateLimiter('inquiries', 10, 60_000));
  app.use('/api/notifications', createRateLimiter('notifications', 25, 60_000));
  app.use('/api/auth/supabase-context', createRateLimiter('supabase_context', 45, 60_000));
  app.use('/api', createRateLimiter('api', 120, 60_000));

  // Paystack Signed Webhook Handler (MUST run before express.json() to verify exact raw bytes)
  app.post(
    '/api/payments/paystack/webhook',
    express.raw({ type: 'application/json', limit: '1mb' }),
    async (req: Request, res: Response) => {
      try {
        const rawBody = Buffer.isBuffer(req.body) ? req.body : null;
        if (!rawBody || rawBody.length === 0) {
          res.status(400).json({ error: 'INVALID_BODY' });
          return;
        }
        const signatureHeader = String(req.headers['x-paystack-signature'] || '').trim().toLowerCase();
        if (!/^[0-9a-f]{128}$/.test(signatureHeader)) {
          res.status(401).json({ error: 'INVALID_SIGNATURE' });
          return;
        }
        const paystackSecret = process.env.PAYSTACK_SECRET_KEY?.trim();
        if (!paystackSecret) {
          res.status(503).json({ error: 'PAYSTACK_NOT_CONFIGURED' });
          return;
        }
        const expectedSig = crypto
          .createHmac('sha512', paystackSecret)
          .update(rawBody)
          .digest('hex');
        const sigBuf = Buffer.from(signatureHeader, 'hex');
        const expBuf = Buffer.from(expectedSig, 'hex');
        if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
          res.status(401).json({ error: 'INVALID_SIGNATURE' });
          return;
        }

        let event: {
          event?: string;
          data?: {
            id?: number | string;
            reference?: string;
            amount?: number;
            currency?: string;
            status?: string;
            channel?: string;
            gateway_response?: string;
            metadata?: {
              orderId?: string;
              instalmentNumber?: number;
            };
          };
        };
        try {
          event = JSON.parse(rawBody.toString('utf8'));
        } catch {
          res.status(400).json({ error: 'INVALID_JSON' });
          return;
        }

        const eventName = String(event.event || '');
        const reference = String(event.data?.reference || '').trim();
        const paystackEventId = event.data?.id ? `${eventName}:${event.data.id}` : '';
        const sb = getSupabaseServerConfig();

        if (eventName === 'charge.failed' && reference && sb.url && sb.secretKey) {
          const orderIdMeta =
            typeof event.data?.metadata?.orderId === 'string' &&
            /^[a-zA-Z0-9_-]{1,128}$/.test(event.data.metadata.orderId.trim())
              ? event.data.metadata.orderId.trim()
              : '';
          if (paystackEventId) {
            await fetchSupabaseRest('paystack_webhook_events', {
              method: 'POST',
              prefer: 'resolution=ignore-duplicates,return=minimal',
              body: {
                event_key: paystackEventId,
                paystack_event_id: paystackEventId,
                event_type: eventName,
                reference,
                signature_valid: true,
                payload: event,
              },
            });
          }
          const existingTx = await fetchSupabaseRest<Array<{ id: string }>>(
            `payment_transactions?select=id&reference=eq.${encodeURIComponent(reference)}&limit=1`
          );
          if (existingTx.ok && Array.isArray(existingTx.data) && existingTx.data[0]?.id) {
            await fetchSupabaseRest(
              `payment_transactions?id=eq.${encodeURIComponent(existingTx.data[0].id)}&status=neq.VERIFIED`,
              {
                method: 'PATCH',
                prefer: 'return=minimal',
                body: {
                  status: 'FAILED',
                  gateway_status: String(event.data?.status || 'failed'),
                  paystack_transaction_id: event.data?.id ? String(event.data.id) : null,
                  raw_gateway_payload: event.data || null,
                  notes: `Paystack charge failed: ${String(event.data?.gateway_response || 'Declined')}`,
                },
              }
            );
          } else if (orderIdMeta) {
            const ordLookup = await fetchSupabaseRest<
              Array<{ id: string; order_number?: string; user_id?: string; customer_name?: string; customer_email?: string }>
            >(
              `orders?select=id,order_number,user_id,customer_name,customer_email&id=eq.${encodeURIComponent(orderIdMeta)}&limit=1`
            );
            const ordRow = ordLookup.ok && Array.isArray(ordLookup.data) ? ordLookup.data[0] : null;
            if (ordRow?.id && ordRow.user_id) {
              const failNgn = Math.max(1, Math.round(Number(event.data?.amount || 100) / 100));
              await fetchSupabaseRest('payment_transactions', {
                method: 'POST',
                prefer: 'return=minimal',
                body: {
                  id: `pay_fail_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
                  receipt_number: `FAIL-${String(Date.now()).slice(-7)}`,
                  reference,
                  paystack_transaction_id: event.data?.id ? String(event.data.id) : null,
                  order_id: ordRow.id,
                  order_number: ordRow.order_number || ordRow.id,
                  user_id: ordRow.user_id,
                  customer_name: ordRow.customer_name || 'OFFNOT Customer',
                  customer_email: ordRow.customer_email || '',
                  amount_ngn: failNgn,
                  amount_kobo: failNgn * 100,
                  currency: 'NGN',
                  method: 'paystack',
                  channel: String(event.data?.channel || 'card'),
                  gateway_status: String(event.data?.status || 'failed'),
                  raw_gateway_payload: event.data || null,
                  status: 'FAILED',
                  instalment_number:
                    typeof event.data?.metadata?.instalmentNumber === 'number'
                      ? event.data.metadata.instalmentNumber
                      : 1,
                  notes: `Failed transaction preserved: ${String(event.data?.gateway_response || 'Gateway failure')}`,
                },
              });
            }
          }
          res.status(200).json({ received: true, recordedFailure: true });
          return;
        }

        if (eventName !== 'charge.success') {
          res.status(200).json({ received: true, ignored: true, event: eventName });
          return;
        }

        if (
          !reference ||
          typeof event.data?.amount !== 'number' ||
          !Number.isFinite(event.data.amount) ||
          event.data.amount <= 0 ||
          event.data.currency !== 'NGN' ||
          event.data.status !== 'success'
        ) {
          res.status(400).json({ error: 'INVALID_EVENT_PAYLOAD' });
          return;
        }

        if (sb.url && sb.secretKey && paystackEventId) {
          const existingLog = await fetchSupabaseRest<Array<{ id: string }>>(
            `paystack_webhook_events?select=id&or=(event_key.eq.${encodeURIComponent(
              paystackEventId
            )},paystack_event_id.eq.${encodeURIComponent(paystackEventId)})&limit=1`
          );
          if (existingLog.ok && Array.isArray(existingLog.data) && existingLog.data[0]?.id) {
            res.status(200).json({ received: true, duplicate: true });
            return;
          }
          await fetchSupabaseRest('paystack_webhook_events', {
            method: 'POST',
            prefer: 'return=minimal',
            body: {
              event_key: paystackEventId,
              paystack_event_id: paystackEventId,
              event_type: eventName,
              reference,
              signature_valid: true,
              payload: event,
            },
          });
        }

        let orderId =
          typeof event.data.metadata?.orderId === 'string' &&
          /^[a-zA-Z0-9_-]{1,128}$/.test(event.data.metadata.orderId.trim())
            ? event.data.metadata.orderId.trim()
            : '';

        let existingTxRow: { order_id?: string; amount_kobo?: number; status?: string } | null = null;
        if (sb.url && sb.secretKey) {
          const txLookup = await fetchSupabaseRest<
            Array<{ order_id?: string; amount_kobo?: number; status?: string }>
          >(
            `payment_transactions?select=order_id,amount_kobo,status&reference=eq.${encodeURIComponent(reference)}&limit=1`
          );
          if (txLookup.ok && Array.isArray(txLookup.data) && txLookup.data[0]) {
            existingTxRow = txLookup.data[0];
            if (!orderId && existingTxRow.order_id) {
              orderId = String(existingTxRow.order_id);
            }
          }
        }

        if (!orderId || !sb.url || !sb.secretKey) {
          res.status(200).json({ received: true, processed: false, reason: 'ORDER_OR_SECRET_UNAVAILABLE' });
          return;
        }

        if (
          existingTxRow &&
          typeof existingTxRow.amount_kobo === 'number' &&
          existingTxRow.amount_kobo > 0 &&
          Math.abs(Math.round(event.data.amount) - existingTxRow.amount_kobo) > 100
        ) {
          res.status(400).json({ error: 'AMOUNT_MISMATCH', message: 'Webhook amount does not match initialized transaction.' });
          return;
        }

        const orderRes = await fetchSupabaseRest<
          Array<{ id: string; order_status?: string; total_amount_ngn?: number; outstanding_balance_ngn?: number }>
        >(`orders?select=id,order_status,total_amount_ngn,outstanding_balance_ngn&id=eq.${encodeURIComponent(orderId)}&limit=1`);
        const orderRow = orderRes.ok && Array.isArray(orderRes.data) ? orderRes.data[0] : null;
        if (!orderRow) {
          res.status(200).json({ received: true, processed: false, reason: 'ORDER_NOT_FOUND' });
          return;
        }
        if (orderRow.order_status === 'CANCELLED' || orderRow.order_status === 'REFUNDED') {
          res.status(200).json({ received: true, processed: false, reason: 'ORDER_NOT_PAYABLE' });
          return;
        }

        const rpcRes = await fetchSupabaseRest<{ receiptNumber?: string; idempotent?: boolean }>(
          'rpc/process_verified_paystack_payment',
          {
            method: 'POST',
            body: {
              p_reference: reference,
              p_paystack_tx_id: String(event.data.id || reference),
              p_order_id: orderId,
              p_amount_kobo: Math.round(event.data.amount),
              p_channel: String(event.data.channel || 'card'),
              p_gateway_payload: event.data,
              p_instalment_number:
                typeof event.data.metadata?.instalmentNumber === 'number' &&
                Number.isFinite(event.data.metadata.instalmentNumber)
                  ? event.data.metadata.instalmentNumber
                  : 1,
            },
          }
        );

        recordProcessedReference(`psk:${reference}`);
        res.status(200).json({
          received: true,
          processed: rpcRes.ok,
          ...(rpcRes.data?.receiptNumber ? { receiptNumber: rpcRes.data.receiptNumber } : {}),
        });
      } catch (err) {
        console.error(
          'Paystack webhook error:',
          err instanceof Error ? err.message : 'Unexpected error'
        );
        res.status(500).json({ error: 'WEBHOOK_ERROR' });
      }
    }
  );

  // Authenticated Catalog & Branding Image Upload (runs before global 1MB parser with scoped 8MB JSON limit)
  const ALLOWED_STORAGE_BUCKETS = new Set(['product-images', 'package-images', 'brand-assets']);

  function inspectRasterImageMagicBytes(
    buf: Buffer
  ): { ext: 'jpg' | 'png' | 'webp' | 'gif'; mime: string } | null {
    if (buf.length < 12) return null;
    const headText = buf.subarray(0, 128).toString('utf8').trimStart().toLowerCase();
    if (
      headText.startsWith('<svg') ||
      headText.startsWith('<?xml') ||
      headText.includes('<script') ||
      headText.startsWith('<!doctype') ||
      headText.startsWith('<html')
    ) {
      return null;
    }
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return { ext: 'jpg', mime: 'image/jpeg' };
    }
    if (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    ) {
      return { ext: 'png', mime: 'image/png' };
    }
    if (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return { ext: 'webp', mime: 'image/webp' };
    }
    const gifHeader = buf.subarray(0, 6).toString('ascii');
    if (gifHeader === 'GIF87a' || gifHeader === 'GIF89a') {
      return { ext: 'gif', mime: 'image/gif' };
    }
    return null;
  }

  async function verifyStaffStorageAuthorization(
    req: Request,
    bucket: string
  ): Promise<
    | { ok: true; staffEmail: string; staffRole: string; sb: SupabaseServerConfig }
    | { ok: false; status: number; error: string; message: string }
  > {
    let caller: VerifiedAuthUser;
    try {
      caller = await verifyCallerFromRequest(req);
    } catch (authErr) {
      const msg = authErr instanceof Error ? authErr.message : 'Unauthorized';
      return {
        ok: false,
        status: 401,
        error: 'UNAUTHORIZED',
        message: msg.replace(/^UNAUTHORIZED:/, ''),
      };
    }

    const sb = getSupabaseServerConfig();
    if (!sb.url || !sb.secretKey) {
      return {
        ok: false,
        status: 503,
        error: 'SUPABASE_NOT_CONFIGURED',
        message: 'Supabase Storage secret configuration is required.',
      };
    }

    const idToken = (req.headers.authorization || '').slice(7).trim();
    const callerLookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken);
    const adminUser = callerLookup.adminUser;
    if (!adminUser?.active || callerLookup.profile?.disabled === true) {
      return {
        ok: false,
        status: 403,
        error: 'FORBIDDEN',
        message: 'Only active OFFNOT ENERGY staff can manage catalog or branding images.',
      };
    }

    const role = adminUser.role;
    let allowed =
      role === 'super_admin' ||
      role === 'ceo' ||
      role === 'managing_director' ||
      role === 'manager';

    if (!allowed) {
      const permRes = await fetchSupabaseRest<
        Array<{
          can_manage_products?: boolean;
          can_manage_packages?: boolean;
          can_edit_settings?: boolean;
        }>
      >(`role_permissions?select=can_manage_products,can_manage_packages,can_edit_settings&role=eq.${encodeURIComponent(role)}&limit=1`);
      const perm = permRes.ok && Array.isArray(permRes.data) ? permRes.data[0] : null;
      if (bucket === 'product-images' && perm?.can_manage_products) allowed = true;
      if (bucket === 'package-images' && perm?.can_manage_packages) allowed = true;
      if (bucket === 'brand-assets' && perm?.can_edit_settings) allowed = true;
    }

    if (!allowed) {
      return {
        ok: false,
        status: 403,
        error: 'FORBIDDEN',
        message: 'Your staff role does not have permission to upload into this media bucket.',
      };
    }

    return { ok: true, staffEmail: caller.email, staffRole: role, sb };
  }

  function extractOwnedStorageObjectPath(
    sbUrl: string,
    bucket: string,
    candidateUrl: unknown
  ): string | null {
    if (typeof candidateUrl !== 'string' || !candidateUrl.trim()) return null;
    try {
      const sbOrigin = new URL(sbUrl).origin;
      const parsed = new URL(candidateUrl.trim());
      if (parsed.origin !== sbOrigin) return null;
      const prefix = `/storage/v1/object/public/${bucket}/`;
      if (!parsed.pathname.startsWith(prefix)) return null;
      const rel = decodeURIComponent(parsed.pathname.slice(prefix.length)).replace(/^\/+/, '');
      if (!rel || rel.includes('..')) return null;
      return rel;
    } catch {
      return null;
    }
  }

  app.post(
    '/api/admin/storage/upload',
    express.json({ limit: '8mb' }),
    async (req: Request, res: Response) => {
      try {
        const body = (req.body ?? {}) as {
          bucket?: unknown;
          folder?: unknown;
          fileName?: unknown;
          dataUrl?: unknown;
          replaceUrl?: unknown;
        };
        const bucket = typeof body.bucket === 'string' ? body.bucket.trim() : '';
        if (!ALLOWED_STORAGE_BUCKETS.has(bucket)) {
          res.status(400).json({ error: 'INVALID_BUCKET', message: 'Unsupported storage bucket.' });
          return;
        }

        const authCheck = await verifyStaffStorageAuthorization(req, bucket);
        if (!authCheck.ok) {
          res.status(authCheck.status).json({ error: authCheck.error, message: authCheck.message });
          return;
        }

        const rawDataUrl = typeof body.dataUrl === 'string' ? body.dataUrl.trim() : '';
        const match = /^data:image\/(jpeg|jpg|png|webp|gif);base64,([A-Za-z0-9+/=]+)$/i.exec(
          rawDataUrl
        );
        if (!match) {
          res.status(400).json({
            error: 'UNSUPPORTED_IMAGE_FORMAT',
            message: 'Only base64 JPEG, PNG, WebP, or GIF image payloads are allowed.',
          });
          return;
        }

        const buf = Buffer.from(match[2], 'base64');
        if (buf.length <= 0 || buf.length > 5 * 1024 * 1024) {
          res.status(400).json({
            error: 'INVALID_IMAGE_SIZE',
            message: 'Optimized image must be between 1 byte and 5 MB.',
          });
          return;
        }

        const detected = inspectRasterImageMagicBytes(buf);
        if (!detected) {
          res.status(400).json({
            error: 'UNSUPPORTED_IMAGE_CONTENT',
            message: 'Uploaded file header does not match a valid JPG, PNG, WebP, or GIF image.',
          });
          return;
        }

        const cleanFolder =
          typeof body.folder === 'string'
            ? body.folder
                .toLowerCase()
                .replace(/[^a-z0-9_-]/g, '-')
                .replace(/-+/g, '-')
                .replace(/^-|-$/g, '')
                .slice(0, 48) || 'catalog'
            : 'catalog';
        const baseName =
          typeof body.fileName === 'string'
            ? body.fileName
                .replace(/\.[^.]+$/, '')
                .toLowerCase()
                .replace(/[^a-z0-9_-]/g, '-')
                .replace(/-+/g, '-')
                .replace(/^-|-$/g, '')
                .slice(0, 40) || 'image'
            : 'image';
        const objectPath = `${cleanFolder}/${Date.now()}-${crypto
          .randomBytes(4)
          .toString('hex')}-${baseName}.${detected.ext}`;

        const sb = authCheck.sb;
        const bucketSpec = {
          id: bucket,
          name: bucket,
          public: true,
          file_size_limit: 5242880,
          allowed_mime_types: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
        };
        const updateBucketResp = await fetch(`${sb.url}/storage/v1/bucket/${bucket}`, {
          method: 'PUT',
          headers: buildSupabaseAdminHeaders(sb.secretKey),
          body: JSON.stringify(bucketSpec),
        }).catch(() => null);
        if (!updateBucketResp || !updateBucketResp.ok) {
          await fetch(`${sb.url}/storage/v1/bucket`, {
            method: 'POST',
            headers: buildSupabaseAdminHeaders(sb.secretKey),
            body: JSON.stringify(bucketSpec),
          }).catch(() => undefined);
        }

        const uploadResp = await fetch(
          `${sb.url}/storage/v1/object/${bucket}/${objectPath}`,
          {
            method: 'POST',
            headers: {
              apikey: sb.secretKey,
              Authorization: `Bearer ${sb.secretKey}`,
              'Content-Type': detected.mime,
              'x-upsert': 'true',
              'cache-control': 'public, max-age=31536000, immutable',
            },
            body: buf,
          }
        );

        if (!uploadResp.ok) {
          const errText = await uploadResp.text().catch(() => '');
          res.status(502).json({
            error: 'STORAGE_UPLOAD_FAILED',
            message: `Storage upload rejected (${uploadResp.status}). ${errText.slice(0, 140)}`,
          });
          return;
        }

        const publicUrl = `${sb.url}/storage/v1/object/public/${bucket}/${objectPath}`;
        const replaceRelPath = extractOwnedStorageObjectPath(sb.url, bucket, body.replaceUrl);
        if (replaceRelPath && replaceRelPath !== objectPath) {
          await fetch(`${sb.url}/storage/v1/object/${bucket}/${replaceRelPath}`, {
            method: 'DELETE',
            headers: {
              apikey: sb.secretKey,
              Authorization: `Bearer ${sb.secretKey}`,
            },
          }).catch(() => undefined);
        }

        res.status(201).json({
          ok: true,
          bucket,
          path: objectPath,
          mimeType: detected.mime,
          sizeBytes: buf.length,
          publicUrl,
        });
      } catch (err) {
        console.error('Storage upload error:', err instanceof Error ? err.message : 'Unknown');
        res.status(500).json({ error: 'UPLOAD_ERROR', message: 'Unable to upload image.' });
      }
    }
  );

  // Strict 1MB JSON body limit
  app.use(express.json({ limit: '1mb' }));

  app.post('/api/admin/storage/delete', async (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as { bucket?: unknown; publicUrl?: unknown };
      const bucket = typeof body.bucket === 'string' ? body.bucket.trim() : '';
      if (!ALLOWED_STORAGE_BUCKETS.has(bucket)) {
        res.status(400).json({ error: 'INVALID_BUCKET', message: 'Unsupported storage bucket.' });
        return;
      }

      const authCheck = await verifyStaffStorageAuthorization(req, bucket);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error, message: authCheck.message });
        return;
      }

      const relPath = extractOwnedStorageObjectPath(authCheck.sb.url, bucket, body.publicUrl);
      if (!relPath) {
        res.json({ ok: true, skipped: true });
        return;
      }

      await fetch(`${authCheck.sb.url}/storage/v1/object/${bucket}/${relPath}`, {
        method: 'DELETE',
        headers: {
          apikey: authCheck.sb.secretKey,
          Authorization: `Bearer ${authCheck.sb.secretKey}`,
        },
      });
      res.json({ ok: true, deletedPath: relPath });
    } catch {
      res.status(500).json({ error: 'DELETE_ERROR', message: 'Unable to remove image from storage.' });
    }
  });

  // Health Check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'offnot-energy-platform', timestamp: new Date().toISOString() });
  });

  // Safe Runtime Public Config for Browser Hydration (NEVER emits secret keys)
  app.get('/api/public-config', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json(getBrowserSafePublicConfig(req));
  });

  // Public Contact Inquiry Endpoint (Rate-Limited, Input-Sanitized)
  app.post('/api/inquiries', async (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const cleanName = typeof body.name === 'string' ? body.name.replace(/[\r\n]+/g, ' ').trim().slice(0, 120) : '';
      const cleanEmail = typeof body.email === 'string' && isValidEmail(body.email) ? body.email.trim().slice(0, 160) : '';
      const cleanPhone = typeof body.phone === 'string' ? body.phone.replace(/[^\d+\-\s()]/g, '').trim().slice(0, 32) : '';
      const cleanBranch = typeof body.branch === 'string' ? body.branch.replace(/[\r\n]+/g, ' ').trim().slice(0, 80) : 'Customer Service';
      const cleanServiceType = typeof body.serviceType === 'string' ? body.serviceType.replace(/[\r\n]+/g, ' ').trim().slice(0, 100) : 'General Contact Inquiry';
      const cleanMessage = typeof body.message === 'string' ? body.message.trim().slice(0, 2000) : '';

      if (!cleanName || cleanName.length < 1) {
        res.status(400).json({ error: 'INVALID_NAME', message: 'Please enter your full name.' });
        return;
      }
      if (cleanPhone.replace(/\D/g, '').length < 5) {
        res.status(400).json({ error: 'INVALID_PHONE', message: 'Please enter a valid phone number.' });
        return;
      }
      if (cleanMessage.length < 5) {
        res.status(400).json({ error: 'INVALID_MESSAGE', message: 'Please write a message of at least 5 characters.' });
        return;
      }

      const id =
        typeof body.id === 'string' && /^inq_[a-zA-Z0-9_-]{4,64}$/.test(body.id)
          ? body.id
          : `inq_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

      const ins = await fetchSupabaseRest('inquiries', {
        method: 'POST',
        prefer: 'return=minimal',
        body: {
          id,
          name: cleanName,
          email: cleanEmail,
          phone: cleanPhone,
          branch: cleanBranch || 'Customer Service',
          service_type: cleanServiceType || 'General Contact Inquiry',
          message: cleanMessage,
          status: 'NEW',
        },
      });

      if (!ins.ok) {
        res.status(ins.status >= 400 && ins.status < 500 ? ins.status : 503).json({
          error: ins.code || 'INQUIRY_SUBMIT_FAILED',
          message: 'Unable to submit inquiry right now. Please try WhatsApp support.',
        });
        return;
      }

      res.status(201).json({ ok: true, id });
    } catch {
      res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Unable to process inquiry.' });
    }
  });

  async function readBankTransferEnabledServer(): Promise<boolean> {
    const sb = getSupabaseServerConfig();
    if (!sb.url || !sb.secretKey) return false;
    try {
      let res = await fetchSupabaseRest<
        Array<{ bank_transfer_enabled?: boolean | null; hero_config?: Record<string, unknown> | null }>
      >('store_settings?select=bank_transfer_enabled,hero_config&id=eq.storeConfig&limit=1');
      if (!res.ok && isSchemaCacheMissingColumnError(res, 'bank_transfer_enabled')) {
        res = await fetchSupabaseRest<Array<{ hero_config?: Record<string, unknown> | null }>>(
          'store_settings?select=hero_config&id=eq.storeConfig&limit=1'
        );
      }
      const row = res.ok && Array.isArray(res.data) ? res.data[0] : null;
      if (!row) return false;
      if (typeof row.bank_transfer_enabled === 'boolean') {
        return row.bank_transfer_enabled;
      }
      const hero = row.hero_config && typeof row.hero_config === 'object' ? row.hero_config : {};
      const paymentMeta =
        hero._paymentConfig && typeof hero._paymentConfig === 'object'
          ? (hero._paymentConfig as Record<string, unknown>)
          : {};
      return Boolean(paymentMeta.bankTransferEnabled);
    } catch {
      return false;
    }
  }

  async function readDeliveryZonesServer(): Promise<DeliveryZoneConfig[]> {
    const sb = getSupabaseServerConfig();
    if (!sb.url || !sb.secretKey) {
      return DEFAULT_DELIVERY_ZONES.map((z) => ({ ...z }));
    }
    try {
      let res = await fetchSupabaseRest<
        Array<{ delivery_zones?: unknown; hero_config?: Record<string, unknown> | null }>
      >('store_settings?select=delivery_zones,hero_config&id=eq.storeConfig&limit=1');
      if (!res.ok && isSchemaCacheMissingColumnError(res, 'delivery_zones')) {
        res = await fetchSupabaseRest<Array<{ hero_config?: Record<string, unknown> | null }>>(
          'store_settings?select=hero_config&id=eq.storeConfig&limit=1'
        );
      }
      const row = res.ok && Array.isArray(res.data) ? res.data[0] : null;
      if (!row) return DEFAULT_DELIVERY_ZONES.map((z) => ({ ...z }));
      const hero = row.hero_config && typeof row.hero_config === 'object' ? row.hero_config : {};
      const rawZones =
        (row as { delivery_zones?: unknown }).delivery_zones ?? hero._deliveryZones ?? null;
      return normalizeDeliveryZones(rawZones);
    } catch {
      return DEFAULT_DELIVERY_ZONES.map((z) => ({ ...z }));
    }
  }

  // Safe Public Gateway Configuration & Permanent Server Key Status (never exposes secret keys)
  app.get('/api/payments/config', async (_req: Request, res: Response) => {
    const paystackSecret = Boolean(process.env.PAYSTACK_SECRET_KEY?.trim());
    const safeCfg = getBrowserSafePublicConfig();
    const paystackPublic = safeCfg.paystackPublicKey;
    const sb = getSupabaseServerConfig();
    const [bankTransferEnabled, deliveryZones] = await Promise.all([
      readBankTransferEnabledServer(),
      readDeliveryZonesServer(),
    ]);
    const resendConfigured = Boolean(sanitizeResendApiKey(process.env.RESEND_API_KEY));
    const gmailSmtpConfigured = Boolean(sanitizeEmailEnvVar(process.env.GMAIL_APP_PASSWORD));
    const customSmtpConfigured = Boolean(
      sanitizeEmailEnvVar(process.env.SMTP_HOST) &&
        sanitizeEmailEnvVar(process.env.SMTP_USER) &&
        sanitizeEmailEnvVar(process.env.SMTP_PASS)
    );
    const smtpConfigured = gmailSmtpConfigured || customSmtpConfigured;
    const emailProvider = resendConfigured
      ? 'resend'
      : gmailSmtpConfigured
        ? 'gmail_smtp'
        : customSmtpConfigured
          ? 'smtp'
          : 'none';

    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json({
      paystackConfigured: paystackSecret && Boolean(paystackPublic),
      paystackSecretPresent: paystackSecret,
      paystackPublicKey: paystackPublic,
      bankTransferEnabled,
      deliveryZones,
      emailConfigured: isServerEmailConfigured(),
      emailProvider,
      resendConfigured,
      smtpConfigured,
      smsConfigured: Boolean(
        process.env.TERMII_API_KEY?.trim() ||
          process.env.SMS_WEBHOOK_URL?.trim() ||
          process.env.WHATSAPP_WEBHOOK_URL?.trim()
      ),
      whatsappConfigured: Boolean(
        process.env.WHATSAPP_PROVIDER_TOKEN?.trim() ||
          process.env.TERMII_API_KEY?.trim() ||
          process.env.WHATSAPP_WEBHOOK_URL?.trim()
      ),
      mapsConfigured: Boolean(safeCfg.googleMapsApiKey),
      supabaseConfigured: Boolean(safeCfg.supabaseUrl && safeCfg.supabasePublishableKey),
      supabaseSecretPresent: Boolean(sb.secretKey),
      mode: paystackSecret && paystackPublic.startsWith('pk_live_') ? 'live' : 'sandbox',
    });
  });

  // Super-Admin-Only Manual Bank Transfer Visibility Toggle (Paystack Titan remains sole online gateway)
  app.post('/api/admin/payment-settings', async (req: Request, res: Response) => {
    try {
      let caller: VerifiedAuthUser;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (authErr) {
        const msg = authErr instanceof Error ? authErr.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }

      const idToken = (req.headers.authorization || '').slice(7).trim();
      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({ error: 'SUPABASE_NOT_CONFIGURED', message: 'Database secret configuration is required.' });
        return;
      }

      const callerLookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken);
      const isSuperAdminCaller = Boolean(
        callerLookup.adminUser?.active &&
          callerLookup.adminUser.role === 'super_admin' &&
          callerLookup.profile?.disabled !== true
      );
      if (!isSuperAdminCaller) {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Only the Super Admin can enable or disable Manual Bank Transfer fallback.',
        });
        return;
      }

      const { bankTransferEnabled } = (req.body ?? {}) as { bankTransferEnabled?: unknown };
      if (typeof bankTransferEnabled !== 'boolean') {
        res.status(400).json({ error: 'INVALID_SETTING', message: 'bankTransferEnabled boolean is required.' });
        return;
      }

      const currentRes = await fetchSupabaseRest<Array<{ hero_config?: Record<string, unknown> | null }>>(
        'store_settings?select=hero_config&id=eq.storeConfig&limit=1'
      );
      const currentHero =
        currentRes.ok && Array.isArray(currentRes.data) && currentRes.data[0]?.hero_config && typeof currentRes.data[0].hero_config === 'object'
          ? currentRes.data[0].hero_config
          : {};
      const nowIso = new Date().toISOString();
      const nextHero = {
        ...currentHero,
        _paymentConfig: {
          bankTransferEnabled,
          updatedAt: nowIso,
          updatedBy: caller.email,
        },
      };

      let saveRes = await fetchSupabaseRest('store_settings?id=eq.storeConfig', {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: {
          bank_transfer_enabled: bankTransferEnabled,
          hero_config: nextHero,
          updated_at: nowIso,
        },
      });
      if (!saveRes.ok && isSchemaCacheMissingColumnError(saveRes, 'bank_transfer_enabled')) {
        saveRes = await fetchSupabaseRest('store_settings?id=eq.storeConfig', {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: {
            hero_config: nextHero,
            updated_at: nowIso,
          },
        });
      }
      if (!saveRes.ok) {
        res.status(500).json({
          error: 'SAVE_PAYMENT_SETTINGS_FAILED',
          message: saveRes.message || 'Unable to update payment gateway visibility setting.',
        });
        return;
      }

      await fetchSupabaseRest('audit_logs', {
        method: 'POST',
        prefer: 'return=minimal',
        body: {
          id: `aud_paytoggle_${Date.now()}`,
          action: 'UPDATE_PAYMENT_GATEWAY_TOGGLE',
          actor_uid: callerLookup.profile?.id || caller.uid,
          actor_email: caller.email,
          actor_role: 'super_admin',
          target_type: 'store_settings',
          target_id: 'storeConfig',
          details: `Super Admin set Manual Direct Bank Transfer fallback to ${bankTransferEnabled ? 'ENABLED' : 'DISABLED'} (Paystack Titan active).`,
        },
      }).catch(() => undefined);

      res.json({ ok: true, bankTransferEnabled });
    } catch (err) {
      res.status(500).json({
        error: 'PAYMENT_SETTINGS_ERROR',
        message: err instanceof Error ? err.message : 'Unable to save payment gateway setting.',
      });
    }
  });

  // Super-Admin-Only Editable Checkout Delivery Zone Fees (applied to NEW orders only)
  app.put('/api/admin/delivery-zones', async (req: Request, res: Response) => {
    try {
      let caller: VerifiedAuthUser;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (authErr) {
        const msg = authErr instanceof Error ? authErr.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }

      const idToken = (req.headers.authorization || '').slice(7).trim();
      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({
          error: 'SUPABASE_NOT_CONFIGURED',
          message: 'Database secret configuration is required.',
        });
        return;
      }

      const callerLookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken);
      const isSuperAdminCaller = Boolean(
        callerLookup.adminUser?.active &&
          callerLookup.adminUser.role === 'super_admin' &&
          callerLookup.profile?.disabled !== true
      );
      if (!isSuperAdminCaller) {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Only the verified Super Admin may modify checkout delivery zone fees.',
        });
        return;
      }

      const validation = validateDeliveryZonesInput(req.body?.deliveryZones);
      if (validation.valid === false) {
        res.status(400).json({ error: 'INVALID_DELIVERY_ZONES', message: validation.message });
        return;
      }
      const nextZones = validation.zones;

      let currentSettingsRes = await fetchSupabaseRest<
        Array<{ id: string; hero_config?: unknown; delivery_zones?: unknown }>
      >('store_settings?select=id,hero_config,delivery_zones&id=eq.storeConfig&limit=1');
      if (
        !currentSettingsRes.ok &&
        isSchemaCacheMissingColumnError(currentSettingsRes, 'delivery_zones')
      ) {
        currentSettingsRes = await fetchSupabaseRest<Array<{ id: string; hero_config?: unknown }>>(
          'store_settings?select=id,hero_config&id=eq.storeConfig&limit=1'
        );
      }

      const currentRow =
        currentSettingsRes.ok && Array.isArray(currentSettingsRes.data)
          ? currentSettingsRes.data[0]
          : null;
      const existingHeroConfig =
        currentRow?.hero_config && typeof currentRow.hero_config === 'object'
          ? (currentRow.hero_config as Record<string, unknown>)
          : {};
      const prevZones = normalizeDeliveryZones(
        (currentRow as { delivery_zones?: unknown } | null)?.delivery_zones ??
          existingHeroConfig._deliveryZones ??
          null
      );

      const nowIso = new Date().toISOString();
      const actorEmail = (caller.email || callerLookup.profile?.email || 'super_admin').slice(0, 160);
      const nextHeroConfig = {
        ...existingHeroConfig,
        _deliveryZones: nextZones,
      };
      const targetPath = currentRow
        ? 'store_settings?id=eq.storeConfig'
        : 'store_settings?on_conflict=id';
      const targetMethod = currentRow ? 'PATCH' : 'POST';
      const targetPrefer = currentRow
        ? 'return=minimal'
        : 'resolution=merge-duplicates,return=minimal';

      const baseBody: Record<string, unknown> = {
        ...(currentRow ? {} : { id: 'storeConfig' }),
        hero_config: nextHeroConfig,
        updated_at: nowIso,
      };

      let saveRes = await fetchSupabaseRest(targetPath, {
        method: targetMethod,
        prefer: targetPrefer,
        body: {
          ...baseBody,
          delivery_zones: nextZones,
          delivery_zones_updated_at: nowIso,
          delivery_zones_updated_by: actorEmail,
        },
      });

      let storedViaHeroConfigFallback = false;
      if (!saveRes.ok && isSchemaCacheMissingColumnError(saveRes)) {
        storedViaHeroConfigFallback = true;
        saveRes = await fetchSupabaseRest(targetPath, {
          method: targetMethod,
          prefer: targetPrefer,
          body: baseBody,
        });
      }

      if (!saveRes.ok) {
        res.status(saveRes.status >= 400 && saveRes.status < 500 ? saveRes.status : 500).json({
          error: saveRes.code || 'DELIVERY_ZONES_SAVE_FAILED',
          message: saveRes.message || 'Unable to save delivery zone fees.',
        });
        return;
      }

      const changeSummary = formatDeliveryZonesDiffSummary(prevZones, nextZones);
      await fetchSupabaseRest('audit_logs', {
        method: 'POST',
        prefer: 'return=minimal',
        body: {
          id: `aud_deliv_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          action: 'UPDATE_DELIVERY_ZONE_FEES',
          actor_uid: callerLookup.profile?.id || caller.uid,
          actor_email: actorEmail,
          actor_role: 'super_admin',
          target_type: 'store_settings',
          target_id: 'storeConfig',
          details: changeSummary,
          reason: 'Super Admin checkout delivery zone fee update (historical orders remain unchanged).',
        },
      }).catch(() => undefined);

      res.json({
        ok: true,
        deliveryZones: nextZones,
        updatedAt: nowIso,
        updatedBy: actorEmail,
        changeSummary,
        storedViaHeroConfigFallback,
      });
    } catch (err) {
      res.status(500).json({
        error: 'DELIVERY_ZONES_ERROR',
        message: err instanceof Error ? err.message : 'Unable to save delivery zone fees.',
      });
    }
  });

  // Safe Supabase Connection & Schema Diagnostic (never exposes secret or publishable keys)
  app.get('/api/supabase/health', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const sb = getSupabaseServerConfig();
    let host = '';
    try {
      host = sb.url ? new URL(sb.url).host : '';
    } catch {
      host = '';
    }

    if (!sb.url || (!sb.publishableKey && !sb.secretKey)) {
      res.json({
        connected: false,
        configured: false,
        host,
        urlProjectRef: sb.urlProjectRef || '',
        publishableRefMismatch: Boolean(sb.publishableRefMismatch),
        secretRefMismatch: Boolean(sb.secretRefMismatch),
        serverSecretConfigured: Boolean(sb.secretKey),
        secretFormat: sb.secretFormat,
        schemaReady: false,
        tablesMissing: [],
        authProviders: { email: false, phone: false, google: false, mailerAutoconfirm: false, disableSignup: false },
        message:
          sb.publishableRefMismatch || sb.secretRefMismatch
            ? 'Configured Supabase API key project reference does not match SUPABASE_URL.'
            : 'Supabase URL or publishable key is not configured.',
      });
      return;
    }

    let authConnected = false;
    let apiKeyError = '';
    let authProviders = {
      email: false,
      phone: false,
      google: false,
      mailerAutoconfirm: false,
      disableSignup: false,
    };

    const probeKeys = [sb.publishableKey, sb.secretKey].filter(
      (k, idx, arr) => Boolean(k) && arr.indexOf(k) === idx
    );
    for (const k of probeKeys) {
      try {
        const authSettingsRes = await fetch(`${sb.url}/auth/v1/settings`, {
          headers: { apikey: k },
        });
        if (authSettingsRes.ok) {
          authConnected = true;
          apiKeyError = '';
          const s = (await authSettingsRes.json()) as {
            external?: { email?: boolean; phone?: boolean; google?: boolean };
            mailer_autoconfirm?: boolean;
            disable_signup?: boolean;
          };
          authProviders = {
            email: Boolean(s.external?.email),
            phone: Boolean(s.external?.phone),
            google: Boolean(s.external?.google),
            mailerAutoconfirm: Boolean(s.mailer_autoconfirm),
            disableSignup: Boolean(s.disable_signup),
          };
          break;
        }
        const errBody = (await authSettingsRes.json().catch(() => ({}))) as {
          message?: string;
          msg?: string;
        };
        apiKeyError = errBody.message || errBody.msg || `Auth HTTP ${authSettingsRes.status}`;
      } catch (err) {
        authConnected = false;
        apiKeyError = err instanceof Error ? err.message : 'Unable to reach Supabase Auth';
      }
    }

    const coreTables = ['profiles', 'admin_users', 'products', 'solar_packages', 'orders'];
    const tablesMissing: string[] = [];
    for (const table of coreTables) {
      const probe = await fetchSupabaseRest<unknown[]>(`${table}?select=id&limit=1`);
      if (!probe.ok && (probe.code === 'PGRST205' || probe.status === 404)) {
        tablesMissing.push(table);
      }
    }

    res.json({
      connected: authConnected,
      configured: true,
      host,
      urlProjectRef: sb.urlProjectRef || '',
      publishableRefMismatch: Boolean(sb.publishableRefMismatch),
      secretRefMismatch: Boolean(sb.secretRefMismatch),
      ...(apiKeyError ? { apiKeyError } : {}),
      serverSecretConfigured: Boolean(sb.secretKey),
      secretFormat: sb.secretFormat,
      schemaReady: authConnected && tablesMissing.length === 0,
      tablesMissing,
      authProviders,
    });
  });

  // Trusted Server-Side Supabase User, Profile & Admin Role Context (verifies Supabase JWT on server)
  app.get('/api/auth/supabase-context', async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization || '';
      if (!authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'UNAUTHORIZED', message: 'Missing Bearer token.' });
        return;
      }
      const token = authHeader.slice(7).trim();
      const sbUser = await verifySupabaseAccessToken(token);
      const sb = getSupabaseServerConfig();

      const emailLocalPart = sbUser.email ? sbUser.email.split('@')[0] : '';
      const metaName = String(
        sbUser.userMetadata?.display_name ||
          sbUser.userMetadata?.full_name ||
          emailLocalPart ||
          sbUser.phone ||
          ''
      )
        .trim()
        .slice(0, 120);

      const [lookup, launchSettingsRes] = await Promise.all([
        lookupSupabaseStaffAndProfile(sbUser.uid, sbUser.email, token, {
          emailVerified: sbUser.emailVerified,
          displayName: metaName,
          phone: sbUser.phone,
        }),
        fetchSupabaseRest<
          Array<{
            store_status?: string;
            scheduled_launch_date?: string;
            hero_config?: Record<string, unknown> | null;
          }>
        >(
          'store_settings?select=store_status,scheduled_launch_date,hero_config&id=eq.storeConfig&limit=1',
          { timeoutMs: 3500 }
        ).then(async (r) => {
          if (!r.ok && isSchemaCacheMissingColumnError(r)) {
            return fetchSupabaseRest<
              Array<{
                store_status?: string;
                scheduled_launch_date?: string;
                hero_config?: Record<string, unknown> | null;
              }>
            >('store_settings?select=id,hero_config&id=eq.storeConfig&limit=1', {
              timeoutMs: 3500,
            });
          }
          return r;
        }),
      ]);
      let { schemaReady, profile, adminUser } = lookup;
      const launchRow =
        launchSettingsRes.ok && Array.isArray(launchSettingsRes.data)
          ? launchSettingsRes.data[0]
          : null;
      const heroCfg =
        launchRow?.hero_config && typeof launchRow.hero_config === 'object'
          ? (launchRow.hero_config as Record<string, unknown>)
          : {};
      const launchMeta =
        heroCfg._launchConfig && typeof heroCfg._launchConfig === 'object'
          ? (heroCfg._launchConfig as Record<string, unknown>)
          : {};
      const rawLaunchStatus = String(
        launchRow?.store_status || launchMeta.storeStatus || 'PRE-LAUNCH'
      );
      const currentStoreStatus: 'PRE-LAUNCH' | 'LIVE' | 'PAUSED' =
        rawLaunchStatus === 'LIVE' || rawLaunchStatus === 'PAUSED'
          ? rawLaunchStatus
          : 'PRE-LAUNCH';
      const scheduledLaunchDate = String(
        launchRow?.scheduled_launch_date || launchMeta.scheduledLaunchDate || '2026-12-20'
      );

      const isDomainStaff =
        (isSuperAdminEmail(sbUser.email) && sbUser.emailVerified) ||
        (isOfficialStaffEmail(sbUser.email) && (sbUser.emailVerified || Boolean(adminUser)));
      const cleanEmailOrNull = sbUser.email ? sbUser.email.trim().toLowerCase() : null;

      // If schema is ready and secretKey exists, auto-sync profile & bootstrap staff cleanly
      if (schemaReady && sb.secretKey && !profile) {
        const displayName = metaName || (isDomainStaff ? 'OFFNOT Staff' : 'OFFNOT Customer');
        const rawPhoneStr = String(sbUser.userMetadata?.phone || sbUser.phone || '').trim().slice(0, 32);
        const phoneNormStr = normalizeWhatsAppPhone(rawPhoneStr);
        const accountType =
          !isDomainStaff && sbUser.userMetadata?.account_type === 'installer'
            ? 'installer'
            : 'end_user';
        const isPreLaunchCustomer = !isDomainStaff && !adminUser?.active && currentStoreStatus !== 'LIVE';
        let ins = await fetchSupabaseRest<Array<SupabaseLookupProfile>>(
          `profiles?select=${PROFILE_LOOKUP_COLUMNS}`,
          {
            method: 'POST',
            prefer: 'return=representation',
            timeoutMs: 4500,
            body: {
              auth_user_id: sbUser.uid,
              email: cleanEmailOrNull,
              display_name: displayName,
              phone: rawPhoneStr,
              ...(phoneNormStr ? { phone_normalized: phoneNormStr } : {}),
              ...(sbUser.phoneVerified ? { phone_verified: true } : {}),
              account_type: accountType,
              ...(isDomainStaff
                ? { waitlist_status: 'ACTIVE', profile_completed: true }
                : isPreLaunchCustomer
                  ? { waitlist_status: 'WAITLIST', waitlist_joined_at: new Date().toISOString() }
                  : {}),
            },
          }
        );
        if (!ins.ok && isSchemaCacheMissingColumnError(ins)) {
          ins = await fetchSupabaseRest<Array<SupabaseLookupProfile>>(
            `profiles?select=${PROFILE_LOOKUP_BASE_COLUMNS}`,
            {
              method: 'POST',
              prefer: 'return=representation',
              timeoutMs: 4500,
              body: {
                auth_user_id: sbUser.uid,
                ...(cleanEmailOrNull ? { email: cleanEmailOrNull } : {}),
                display_name: displayName,
                phone: rawPhoneStr,
                account_type: accountType,
              },
            }
          );
        }
        if (ins.ok && Array.isArray(ins.data) && ins.data[0]) {
          profile = ins.data[0];
        }
      } else if (schemaReady && sb.secretKey && profile?.id && !profile.auth_user_id) {
        await fetchSupabaseRest(`profiles?id=eq.${encodeURIComponent(profile.id)}`, {
          method: 'PATCH',
          prefer: 'return=minimal',
          timeoutMs: 4000,
          body: {
            auth_user_id: sbUser.uid,
            ...(isDomainStaff ? { waitlist_status: 'ACTIVE', account_type: 'end_user' } : {}),
          },
        });
        profile.auth_user_id = sbUser.uid;
      }

      if (
        schemaReady &&
        ((isSuperAdminEmail(sbUser.email) && sbUser.emailVerified) ||
          (isOfficialStaffEmail(sbUser.email) && (sbUser.emailVerified || Boolean(adminUser))))
      ) {
        const displayName = (
          adminUser?.display_name ||
          profile?.display_name ||
          metaName ||
          sbUser.email.split('@')[0]
        ).trim();
        const inferred = inferOffnotStaffRoleAndBranch(
          sbUser.email,
          displayName,
          adminUser?.role,
          adminUser?.branch
        );
        if (!adminUser || !adminUser.active || adminUser.role !== inferred.role) {
          await upsertAdminStaffRowServer({
            profileId: profile?.id || null,
            email: sbUser.email,
            displayName,
            role: inferred.role,
            branch: inferred.branch,
          }).catch(() => undefined);
          adminUser = {
            role: inferred.role,
            active: true,
            branch: inferred.branch,
            display_name: displayName,
            email: sbUser.email.toLowerCase(),
            can_register_customers: Boolean(adminUser?.can_register_customers),
          };
        }
      }

      const resolvedAdminUser = adminUser ?? null;
      const resolvedRole = resolvedAdminUser?.active ? resolvedAdminUser.role : null;
      const resolvedIsStaff = Boolean(resolvedAdminUser?.active && resolvedRole);
      const waitlistBlocked =
        !resolvedIsStaff && !isDomainStaff && currentStoreStatus !== 'LIVE';

      // Parallelize saved addresses + role permissions so client finishes in 1 fast round-trip
      const [addrRes, permRes] = await Promise.all([
        schemaReady && profile?.id && !waitlistBlocked
          ? fetchSupabaseRest<Array<Record<string, unknown>>>(
              `saved_addresses?select=*&user_id=eq.${encodeURIComponent(profile.id)}`,
              { bearerToken: token, timeoutMs: 4000 }
            )
          : Promise.resolve({ ok: false, data: null }),
        schemaReady && resolvedRole
          ? fetchSupabaseRest<Array<Record<string, unknown>>>(
              `role_permissions?select=*&role=eq.${encodeURIComponent(resolvedRole)}&limit=1`,
              { bearerToken: token, timeoutMs: 4000 }
            )
          : Promise.resolve({ ok: false, data: null }),
      ]);

      res.json({
        schemaReady,
        launchStatus: currentStoreStatus,
        scheduledLaunchDate,
        waitlistGate: {
          blocked: waitlistBlocked,
          storeStatus: currentStoreStatus,
          scheduledLaunchDate,
          customerName: (profile?.display_name || metaName || 'Valued Customer').trim(),
        },
        user: {
          uid: sbUser.uid,
          email: sbUser.email,
          emailVerified: sbUser.emailVerified,
          phone: sbUser.phone || '',
          phoneVerified: Boolean(sbUser.phoneVerified),
        },
        profile,
        adminUser: resolvedAdminUser,
        savedAddresses: addrRes.ok && Array.isArray(addrRes.data) ? addrRes.data : undefined,
        permissions:
          permRes.ok && Array.isArray(permRes.data) && permRes.data[0] ? permRes.data[0] : null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to verify Supabase session.';
      if (msg.includes('SUPABASE_API_KEY_INVALID:')) {
        res.status(503).json({
          error: 'SUPABASE_API_KEY_INVALID',
          message: msg.replace(/^UNAUTHORIZED:SUPABASE_API_KEY_INVALID:/, '').replace(/^SUPABASE_API_KEY_INVALID:/, ''),
        });
        return;
      }
      res.status(401).json({
        error: 'UNAUTHORIZED',
        message: msg,
      });
    }
  });

  // Management Staff Account Provisioning via Supabase Admin Auth API (never exposes secret key)
  app.post('/api/admin/staff-provision', async (req: Request, res: Response) => {
    try {
      let caller: VerifiedAuthUser;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (authErr) {
        const msg = authErr instanceof Error ? authErr.message : 'Unauthorized';
        res.status(401).json({
          error: 'UNAUTHORIZED',
          message: msg.replace(/^UNAUTHORIZED:/, ''),
        });
        return;
      }

      const idToken = (req.headers.authorization || '').slice(7).trim();
      const sb = getSupabaseServerConfig();
      const callerLookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken, {
        emailVerified: caller.emailVerified,
      });
      const callerRole =
        callerLookup.adminUser?.active && callerLookup.profile?.disabled !== true
          ? callerLookup.adminUser.role
          : '';
      let callerCanManageStaff =
        callerRole === 'super_admin' ||
        callerRole === 'ceo' ||
        callerRole === 'managing_director';
      if (!callerCanManageStaff && callerRole === 'manager') {
        const permRes = await fetchSupabaseRest<Array<{ can_manage_staff?: boolean }>>(
          'role_permissions?select=can_manage_staff&role=eq.manager&limit=1'
        );
        callerCanManageStaff = Boolean(
          permRes.ok && Array.isArray(permRes.data) && permRes.data[0]?.can_manage_staff
        );
      }

      if (!callerCanManageStaff) {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Only authorized OFFNOT ENERGY management can create staff accounts.',
        });
        return;
      }

      if (!sb.url || !sb.secretKey) {
        res.status(503).json({
          error: 'SUPABASE_SECRET_MISSING',
          message: 'Server credentials are required to provision new staff logins.',
        });
        return;
      }

      const { displayName, email, password, role, branch, phone, canRegisterCustomers } = req.body ?? {};
      if (!isValidEmail(email)) {
        res.status(400).json({ error: 'INVALID_EMAIL', message: 'Valid staff email is required.' });
        return;
      }
      if (typeof password !== 'string' || password.length < 8) {
        res.status(400).json({
          error: 'INVALID_PASSWORD',
          message: 'Staff password must be at least 8 characters long.',
        });
        return;
      }
      if (typeof role !== 'string' || !VALID_STAFF_ROLES.has(role as Parameters<typeof VALID_STAFF_ROLES.has>[0])) {
        res.status(400).json({ error: 'INVALID_ROLE', message: 'Valid staff role is required.' });
        return;
      }
      if (role === 'super_admin' && callerRole !== 'super_admin') {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Only the Super Admin can create a Super Admin account.',
        });
        return;
      }

      const cleanEmail = email.trim().toLowerCase().slice(0, 160);
      const cleanName = (
        typeof displayName === 'string' && displayName.trim()
          ? displayName.trim()
          : cleanEmail.split('@')[0]
      ).slice(0, 120);
      const cleanBranch = (
        typeof branch === 'string' && branch.trim() ? branch.trim() : 'Head Office'
      ).slice(0, 60);
      const cleanPhone = (typeof phone === 'string' ? phone.trim() : '').slice(0, 32);

      const createRes = await fetch(`${sb.url}/auth/v1/admin/users`, {
        method: 'POST',
        headers: buildSupabaseAdminHeaders(sb.secretKey),
        body: JSON.stringify({
          email: cleanEmail,
          password,
          email_confirm: true,
          user_metadata: {
            display_name: cleanName,
            full_name: cleanName,
            phone: cleanPhone,
            account_type: 'end_user',
            profile_completed: true,
          },
        }),
      });

      const createdUser = (await createRes.json().catch(() => ({}))) as {
        id?: string;
        msg?: string;
        message?: string;
      };
      if (!createRes.ok || !createdUser.id) {
        res.status(createRes.status === 422 ? 409 : 400).json({
          error: 'STAFF_CREATE_FAILED',
          message: createdUser.msg || createdUser.message || 'Unable to create Supabase auth account.',
        });
        return;
      }

      let existingProfLookup = await fetchSupabaseRest<Array<{ id: string }>>(
        `profiles?select=id&or=(auth_user_id.eq.${encodeURIComponent(createdUser.id)},email.ilike.${encodeURIComponent(cleanEmail)})&limit=1`
      );
      if (!existingProfLookup.ok) {
        existingProfLookup = await fetchSupabaseRest<Array<{ id: string }>>(
          `profiles?select=id&email=ilike.${encodeURIComponent(cleanEmail)}&limit=1`
        );
      }

      const fullProfilePayload: Record<string, unknown> = {
        auth_user_id: createdUser.id,
        email: cleanEmail,
        display_name: cleanName,
        phone: cleanPhone,
        default_address: cleanBranch,
        account_type: 'end_user',
        profile_completed: true,
        waitlist_status: 'ACTIVE',
      };
      const baseProfilePayload: Record<string, unknown> = {
        auth_user_id: createdUser.id,
        email: cleanEmail,
        display_name: cleanName,
        phone: cleanPhone,
        default_address: cleanBranch,
        account_type: 'end_user',
      };

      let profileId: string | null =
        existingProfLookup.ok && Array.isArray(existingProfLookup.data) && existingProfLookup.data[0]?.id
          ? existingProfLookup.data[0].id
          : null;

      if (profileId) {
        let patchProfRes = await fetchSupabaseRest(`profiles?id=eq.${encodeURIComponent(profileId)}`, {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: fullProfilePayload,
        });
        if (!patchProfRes.ok && isSchemaCacheMissingColumnError(patchProfRes)) {
          await fetchSupabaseRest(`profiles?id=eq.${encodeURIComponent(profileId)}`, {
            method: 'PATCH',
            prefer: 'return=minimal',
            body: baseProfilePayload,
          });
        }
      } else {
        let profRes = await fetchSupabaseRest<Array<{ id: string }>>('profiles?select=id', {
          method: 'POST',
          prefer: 'return=representation',
          body: fullProfilePayload,
        });
        if (!profRes.ok && isSchemaCacheMissingColumnError(profRes)) {
          profRes = await fetchSupabaseRest<Array<{ id: string }>>('profiles?select=id', {
            method: 'POST',
            prefer: 'return=representation',
            body: baseProfilePayload,
          });
        }
        profileId = Array.isArray(profRes.data) && profRes.data[0]?.id ? profRes.data[0].id : null;
      }

      await upsertAdminStaffRowServer({
        profileId,
        email: cleanEmail,
        displayName: cleanName,
        role,
        branch: cleanBranch,
        addedBy: callerLookup.profile?.id || caller.uid,
        canRegisterCustomers:
          role === 'technician' ? Boolean(canRegisterCustomers) : undefined,
      });

      const phase4Helpers = createPhase4Helpers({
        getSupabaseServerConfig,
        fetchSupabaseRest,
        verifyCallerFromRequest,
        lookupSupabaseStaffAndProfile,
        isSchemaCacheMissingColumnError,
        normalizePhoneE164Digits: normalizeWhatsAppPhone,
        getCanonicalUrl: getCanonicalCustomerUrl,
      });
      await phase4Helpers
        .ensureStaffReferralCode({
          staffProfileId: profileId,
          staffEmail: cleanEmail,
          staffName: cleanName,
          staffRole: role,
          branch: cleanBranch,
          createdBy: callerLookup.profile?.id || null,
        })
        .catch(() => undefined);

      await fetchSupabaseRest('audit_logs', {
        method: 'POST',
        prefer: 'return=minimal',
        body: {
          id: `aud_staff_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          action: 'STAFF_PROVISIONED',
          actor_uid: callerLookup.profile?.id || caller.uid,
          actor_email: caller.email,
          actor_role: callerRole,
          target_type: 'admin_users',
          target_id: profileId || createdUser.id,
          details: `Provisioned staff account ${cleanEmail} with role ${role} (${cleanBranch})`,
        },
      }).catch(() => undefined);

      res.json({ uid: profileId || createdUser.id, authUserId: createdUser.id });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to provision staff account.';
      const statusCode = msg.includes('admin_users_role_check') ? 409 : 500;
      res.status(statusCode).json({
        error: statusCode === 409 ? 'ROLE_MIGRATION_REQUIRED' : 'STAFF_PROVISION_FAILED',
        message: msg,
      });
    }
  });

  // Super Admin Bulk Staff Domain Reconciliation (@offnotenergy.com -> Staff, CEO -> ceo, Simon -> managing_director)
  app.post('/api/admin/reconcile-staff', async (req: Request, res: Response) => {
    try {
      let caller: VerifiedAuthUser;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (authErr) {
        const msg = authErr instanceof Error ? authErr.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }

      const idToken = (req.headers.authorization || '').slice(7).trim();
      const sb = getSupabaseServerConfig();
      const callerLookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken, {
        emailVerified: caller.emailVerified,
      });
      const callerIsSuperAdmin = Boolean(
        callerLookup.adminUser?.active &&
          callerLookup.adminUser.role === 'super_admin' &&
          callerLookup.profile?.disabled !== true
      );

      if (!callerIsSuperAdmin) {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Only the Super Admin can reconcile migrated staff accounts.',
        });
        return;
      }

      if (!sb.url || !sb.secretKey) {
        res.status(503).json({
          error: 'SUPABASE_SECRET_MISSING',
          message: 'Server credentials are required to reconcile staff accounts.',
        });
        return;
      }

      const [profilesRes, adminRes] = await Promise.all([
        fetchSupabaseRest<Array<SupabaseLookupProfile>>(
          'profiles?select=id,auth_user_id,email,display_name,phone&limit=2000'
        ),
        fetchSupabaseRest<
          Array<{ id: string; profile_id?: string | null; email: string; display_name?: string; role: string; branch?: string; active: boolean }>
        >('admin_users?select=id,profile_id,email,display_name,role,branch,active&limit=1000'),
      ]);

      const profilesList = profilesRes.ok && Array.isArray(profilesRes.data) ? profilesRes.data : [];
      const adminsList = adminRes.ok && Array.isArray(adminRes.data) ? adminRes.data : [];

      const profileByEmail = new Map<string, SupabaseLookupProfile>();
      for (const p of profilesList) {
        if (p.email) profileByEmail.set(p.email.trim().toLowerCase(), p);
      }
      const adminByEmail = new Map<string, (typeof adminsList)[number]>();
      for (const a of adminsList) {
        if (a.email) adminByEmail.set(a.email.trim().toLowerCase(), a);
      }

      // Also scan Supabase Auth users so migrated auth users without profiles rows are captured
      for (let page = 1; page <= 10; page++) {
        const authResp = await fetch(`${sb.url}/auth/v1/admin/users?page=${page}&per_page=100`, {
          method: 'GET',
          headers: buildSupabaseAdminHeaders(sb.secretKey),
        }).catch(() => null);
        if (!authResp || !authResp.ok) break;
        const payload = (await authResp.json().catch(() => ({}))) as {
          users?: Array<{
            id: string;
            email?: string;
            user_metadata?: Record<string, unknown>;
          }>;
        };
        const authUsers = Array.isArray(payload.users) ? payload.users : [];
        for (const u of authUsers) {
          const email = (u.email || '').trim().toLowerCase();
          if (!isOfficialStaffEmail(email)) continue;
          if (!profileByEmail.has(email)) {
            const meta = u.user_metadata || {};
            const dName = String(
              meta.display_name || meta.full_name || meta.name || email.split('@')[0]
            )
              .trim()
              .slice(0, 120);
            const phone = String(meta.phone || '').trim().slice(0, 32);
            const createdProfRes = await fetchSupabaseRest<Array<SupabaseLookupProfile>>(
              'profiles?select=id,auth_user_id,email,display_name,phone',
              {
                method: 'POST',
                prefer: 'return=representation',
                body: {
                  auth_user_id: u.id,
                  email,
                  display_name: dName,
                  phone,
                  account_type: 'end_user',
                  waitlist_status: 'ACTIVE',
                },
              }
            );
            if (createdProfRes.ok && Array.isArray(createdProfRes.data) && createdProfRes.data[0]) {
              profileByEmail.set(email, createdProfRes.data[0]);
            }
          }
        }
        if (authUsers.length < 100) break;
      }

      let createdCount = 0;
      let updatedCount = 0;
      const converted: Array<{ email: string; displayName: string; role: string; branch: string }> = [];

      const candidateEmails = new Set<string>();
      for (const email of profileByEmail.keys()) {
        if (isOfficialStaffEmail(email)) candidateEmails.add(email);
      }
      for (const a of adminsList) {
        const email = (a.email || '').trim().toLowerCase();
        const name = (a.display_name || '').trim().toLowerCase();
        if (isOfficialStaffEmail(email) || email.includes('simon') || /\bsimon\b/.test(name) || /\bceo\b/.test(name)) {
          if (email) candidateEmails.add(email);
        }
      }

      let classifiedCustomers = 0;
      const nowReconcileIso = new Date().toISOString();
      for (const email of candidateEmails) {
        const prof = profileByEmail.get(email);
        const existingAdmin = adminByEmail.get(email);
        const displayName = (
          existingAdmin?.display_name ||
          prof?.display_name ||
          email.split('@')[0] ||
          'OFFNOT Staff'
        ).trim();
        const inferred = inferOffnotStaffRoleAndBranch(
          email,
          displayName,
          existingAdmin?.role,
          existingAdmin?.branch
        );

        const changed =
          !existingAdmin ||
          !existingAdmin.active ||
          existingAdmin.role !== inferred.role ||
          existingAdmin.branch !== inferred.branch ||
          (prof?.id && existingAdmin.profile_id !== prof.id);

        if (changed) {
          await upsertAdminStaffRowServer({
            profileId: prof?.id || existingAdmin?.profile_id || null,
            email,
            displayName,
            role: inferred.role,
            branch: inferred.branch,
            addedBy: callerLookup.profile?.id || caller.uid,
          });
          if (!existingAdmin) createdCount += 1;
          else updatedCount += 1;
          converted.push({ email, displayName, role: inferred.role, branch: inferred.branch });
        } else {
          // Ensure historical customer rows for already-active staff are marked non-destructively
          const patchRes = await fetchSupabaseRest(
            `customers?email=ilike.${encodeURIComponent(email)}&is_staff_account=eq.false`,
            {
              method: 'PATCH',
              prefer: 'return=minimal',
              body: { is_staff_account: true, staff_classified_at: nowReconcileIso, updated_at: nowReconcileIso },
            }
          ).catch(() => ({ ok: false }));
          if (patchRes.ok) classifiedCustomers += 1;
        }
        const phase4HelpersRec = createPhase4Helpers({
          getSupabaseServerConfig,
          fetchSupabaseRest,
          verifyCallerFromRequest,
          lookupSupabaseStaffAndProfile,
          isSchemaCacheMissingColumnError,
          normalizePhoneE164Digits: normalizeWhatsAppPhone,
          getCanonicalUrl: getCanonicalCustomerUrl,
        });
        await phase4HelpersRec
          .ensureStaffReferralCode({
            staffProfileId: prof?.id || existingAdmin?.profile_id || null,
            staffEmail: email,
            staffName: displayName,
            staffRole: inferred.role,
            branch: inferred.branch,
            createdBy: callerLookup.profile?.id || null,
          })
          .catch(() => undefined);
      }

      if (createdCount + updatedCount > 0) {
        await fetchSupabaseRest('audit_logs', {
          method: 'POST',
          prefer: 'return=minimal',
          body: {
            actor_uid: callerLookup.profile?.id || caller.uid,
            actor_email: caller.email,
            actor_role: 'super_admin',
            action: 'RECONCILE_OFFNOT_STAFF_DOMAIN',
            target_type: 'staff',
            target_id: 'offnotenergy.com',
            details: `Converted/updated ${createdCount + updatedCount} @offnotenergy.com & executive staff account(s) non-destructively: ${converted.map((c) => `${c.email} -> ${c.role}`).join(', ').slice(0, 900)}`,
          },
        }).catch(() => undefined);
      }

      res.json({
        ok: true,
        createdCount,
        updatedCount,
        convertedCount: createdCount,
        updatedRoleCount: updatedCount,
        classifiedCustomerCount: classifiedCustomers + createdCount + updatedCount,
        cleanedCustomerCount: classifiedCustomers + createdCount + updatedCount,
        totalReconciled: createdCount + updatedCount,
        converted,
      });
    } catch (err) {
      res.status(500).json({
        error: 'STAFF_RECONCILE_FAILED',
        message: err instanceof Error ? err.message : 'Unable to reconcile staff accounts.',
      });
    }
  });

  // Authoritative Admin Duration-Based Instalment Pricing Config Update + Immutable Audit Log
  app.post('/api/admin/pricing-config', async (req: Request, res: Response) => {
    try {
      let caller: VerifiedAuthUser;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (authErr) {
        const msg = authErr instanceof Error ? authErr.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }

      const idToken = (req.headers.authorization || '').slice(7).trim();
      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({
          error: 'SUPABASE_NOT_CONFIGURED',
          message: 'Server Supabase service credentials are required to update pricing configuration.',
        });
        return;
      }

      const callerLookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken);
      const role = callerLookup.adminUser?.role || '';
      const isActiveSuperAdmin = Boolean(
        callerLookup.adminUser?.active &&
          role === 'super_admin' &&
          callerLookup.profile?.disabled !== true
      );

      if (!isActiveSuperAdmin) {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Only the verified Super Admin may modify Pay Once or instalment service charge rates.',
        });
        return;
      }

      const validation = validatePricingConfigInput(req.body?.instalmentPricingConfig);
      if (validation.valid === false) {
        res.status(400).json({ error: 'INVALID_PRICING_CONFIG', message: validation.message });
        return;
      }
      const nextConfig = validation.config;

      let currentSettingsRes = await fetchSupabaseRest<
        Array<{ id: string; hero_config?: unknown; instalment_pricing_config?: unknown }>
      >('store_settings?select=id,hero_config,instalment_pricing_config&id=eq.storeConfig&limit=1');
      if (
        !currentSettingsRes.ok &&
        isSchemaCacheMissingColumnError(currentSettingsRes, 'instalment_pricing_config')
      ) {
        currentSettingsRes = await fetchSupabaseRest<
          Array<{ id: string; hero_config?: unknown }>
        >('store_settings?select=id,hero_config&id=eq.storeConfig&limit=1');
      }

      const currentRow =
        currentSettingsRes.ok && Array.isArray(currentSettingsRes.data)
          ? currentSettingsRes.data[0]
          : null;
      const existingHeroConfig =
        currentRow?.hero_config && typeof currentRow.hero_config === 'object'
          ? (currentRow.hero_config as Record<string, unknown>)
          : {};
      const prevConfig = normalizePricingConfig(
        (currentRow?.instalment_pricing_config ||
          existingHeroConfig._instalmentPricingConfig ||
          null) as Parameters<typeof normalizePricingConfig>[0]
      );

      const requestedMinProductInstalment = Number(req.body?.minProductInstalmentNgn);
      const hasMinProductInstalment =
        req.body?.minProductInstalmentNgn !== undefined &&
        Number.isFinite(requestedMinProductInstalment) &&
        requestedMinProductInstalment >= 0;
      const safeMinProductInstalmentNgn = hasMinProductInstalment
        ? Math.round(requestedMinProductInstalment)
        : undefined;

      const allowedDurations = APPROVED_MONTHLY_DURATIONS.filter(
        (m) => nextConfig.monthlyRates[String(m)]?.active
      );
      const nextHeroConfig = {
        ...existingHeroConfig,
        _instalmentPricingConfig: nextConfig,
      };
      const nowIso = new Date().toISOString();
      const basePatch: Record<string, unknown> = {
        hero_config: nextHeroConfig,
        allowed_durations: allowedDurations,
        ...(hasMinProductInstalment
          ? { min_product_instalment_ngn: safeMinProductInstalmentNgn }
          : {}),
        default_initial_deposit_percent: 0,
        default_admin_charge_percent: 0,
        monthly_markup_percent: 0,
        grace_period_days: 0,
        updated_at: nowIso,
      };

      const targetPath = currentRow ? 'store_settings?id=eq.storeConfig' : 'store_settings?on_conflict=id';
      const targetMethod = currentRow ? 'PATCH' : 'POST';
      const targetPrefer = currentRow
        ? 'return=minimal'
        : 'resolution=merge-duplicates,return=minimal';

      let updateRes = await fetchSupabaseRest(targetPath, {
        method: targetMethod,
        prefer: targetPrefer,
        body: {
          ...(currentRow ? {} : { id: 'storeConfig' }),
          instalment_pricing_config: nextConfig,
          ...basePatch,
        },
      });

      let usedHeroConfigFallback = false;
      if (!updateRes.ok && isSchemaCacheMissingColumnError(updateRes, 'instalment_pricing_config')) {
        usedHeroConfigFallback = true;
        updateRes = await fetchSupabaseRest(targetPath, {
          method: targetMethod,
          prefer: targetPrefer,
          body: {
            ...(currentRow ? {} : { id: 'storeConfig' }),
            ...basePatch,
          },
        });
      }

      if (!updateRes.ok) {
        res.status(updateRes.status >= 400 && updateRes.status < 500 ? updateRes.status : 500).json({
          error: updateRes.code || 'PRICING_SAVE_FAILED',
          message: updateRes.message || 'Unable to save instalment pricing configuration.',
        });
        return;
      }

      const changeSummary = formatPricingDiffSummary(prevConfig, nextConfig);

      await Promise.allSettled([
        fetchSupabaseRest('pricing_rate_audit_logs', {
          method: 'POST',
          prefer: 'return=minimal',
          body: {
            actor_profile_id: callerLookup.profile?.id || null,
            actor_email: caller.email || callerLookup.profile?.email || 'admin',
            actor_role: role || 'super_admin',
            previous_config: prevConfig,
            new_config: nextConfig,
            change_summary: changeSummary,
            created_at: nowIso,
          },
        }),
        fetchSupabaseRest('audit_logs', {
          method: 'POST',
          prefer: 'return=minimal',
          body: {
            id: `aud_price_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
            action: 'UPDATE_INSTALMENT_PRICING_CONFIG',
            actor_uid: callerLookup.profile?.id || caller.uid,
            actor_email: caller.email || '',
            actor_role: role || 'super_admin',
            target_type: 'store_settings',
            target_id: 'storeConfig',
            details: changeSummary,
            reason: 'Management pricing schedule update (existing orders retain locked snapshots).',
          },
        }),
      ]);

      res.json({
        ok: true,
        instalmentPricingConfig: nextConfig,
        ...(hasMinProductInstalment ? { minProductInstalmentNgn: safeMinProductInstalmentNgn } : {}),
        changeSummary,
        updatedAt: nowIso,
        storedViaHeroConfigFallback: usedHeroConfigFallback,
      });
    } catch (err) {
      res.status(500).json({
        error: 'PRICING_CONFIG_ERROR',
        message: err instanceof Error ? err.message : 'Unable to save pricing configuration.',
      });
    }
  });

  // Register Phase 2 routes: Launch Waitlist, One-Click Publish, Payment Verification & Refund Resolution
  registerPhase2Routes(app, {
    getSupabaseServerConfig,
    fetchSupabaseRest,
    verifyCallerFromRequest,
    lookupSupabaseStaffAndProfile,
    isSchemaCacheMissingColumnError,
    buildSupabaseAdminHeaders,
    findSupabaseAuthUserByEmail,
    escapeHtml,
    isValidEmail,
    normalizePhoneE164Digits: normalizeWhatsAppPhone,
  });

  // Register Phase 3 routes: Onboarding Persistence, Staff Directory/RBAC, Staff Customer Registration & Attribution, OTP Activation, Technician Jobs
  registerPhase3Routes(app, {
    getSupabaseServerConfig,
    fetchSupabaseRest,
    verifyCallerFromRequest,
    lookupSupabaseStaffAndProfile,
    isSchemaCacheMissingColumnError,
    buildSupabaseAdminHeaders,
    findSupabaseAuthUserByEmail,
    findSupabaseAuthUserByPhone,
    escapeHtml,
    isValidEmail,
    normalizePhoneE164Digits: normalizeWhatsAppPhone,
    upsertAdminStaffRowServer,
    createRateLimiter,
  });

  // Register Phase 4 routes: Staff Referral Codes, Attribution Tracking, Lagos Analytics & Sales Rep Product Approvals
  registerPhase4Routes(app, {
    getSupabaseServerConfig,
    fetchSupabaseRest,
    verifyCallerFromRequest,
    lookupSupabaseStaffAndProfile,
    isSchemaCacheMissingColumnError,
    normalizePhoneE164Digits: normalizeWhatsAppPhone,
    getCanonicalUrl: getCanonicalCustomerUrl,
  });

  // Register Super Admin-only read-only Database Migrations & Backups archive routes (with live schema checks)
  registerDatabaseMigrationRoutes(app, {
    verifyCallerFromRequest,
    lookupSupabaseStaffAndProfile,
    getSupabaseServerConfig,
    fetchSupabaseRest,
  });

  // Register Super Admin-only audited delete routes for duplicate user accounts & test orders
  registerAdminDeletionRoutes(app, {
    verifyCallerFromRequest,
    lookupSupabaseStaffAndProfile,
    getSupabaseServerConfig,
    fetchSupabaseRest,
    buildSupabaseAdminHeaders,
    isSchemaCacheMissingColumnError,
  });

  // Authoritative Server-Side Order Creation, Monetary Calculation, Idempotency & Rollback
  app.post('/api/orders/checkout', async (req: Request, res: Response) => {
    try {
      let caller: VerifiedAuthUser;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (authErr) {
        const msg = authErr instanceof Error ? authErr.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }

      const idToken = (req.headers.authorization || '').slice(7).trim();
      if (await isUserSuspendedFromToken(caller.uid, caller.email, caller.emailVerified, idToken)) {
        res.status(403).json({
          error: 'ACCOUNT_SUSPENDED',
          message: 'Your account is currently suspended. Please contact OFFNOT ENERGY Support.',
        });
        return;
      }

      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({
          error: 'SUPABASE_NOT_CONFIGURED',
          message: 'Server Supabase configuration is required for verified checkout.',
        });
        return;
      }

      const callerLookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken);
      const profile = callerLookup.profile;
      const isCallerActiveStaff = Boolean(callerLookup.adminUser?.active && profile?.disabled !== true);
      if (!profile?.id) {
        res.status(409).json({
          error: 'PROFILE_NOT_READY',
          message: 'Your customer profile is not ready yet. Please refresh and sign in again.',
        });
        return;
      }

      const body = (req.body ?? {}) as {
        idempotencyKey?: string;
        orderMode?: 'package' | 'cart';
        packageId?: string;
        items?: Array<{ productId?: string; quantity?: number }>;
        paymentFrequency?: InstalmentFrequency;
        durationCount?: number;
        deliveryZoneId?: string;
        deliveryZoneIndex?: number;
        includeInstallation?: boolean;
        fulfilmentType?: 'BRANCH_PICKUP' | 'DELIVERY' | 'INSTALLATION';
        collectionBranchId?: string;
        preferredFulfilmentDate?: string;
        siteSurveyNotes?: string;
        customerName?: string;
        customerPhone?: string;
        deliveryAddress?: string;
        deliveryBranch?: string;
        acceptedPolicy?: boolean;
        paymentMethod?: 'paystack' | 'bank_transfer';
        transferReference?: string;
        flashSaleId?: string;
      };

      const rawIdemKey =
        typeof body.idempotencyKey === 'string' &&
        /^[a-zA-Z0-9_-]{8,128}$/.test(body.idempotencyKey.trim())
          ? body.idempotencyKey.trim()
          : '';
      const idemCacheKey = rawIdemKey ? `${profile.id}:${rawIdemKey}` : '';

      if (idemCacheKey) {
        const cachedResp = checkoutIdempotencyCache.get(idemCacheKey);
        if (cachedResp) {
          res.status(200).json({ ...cachedResp, idempotent: true });
          return;
        }
        const existingInFlight = checkoutInFlightMap.get(idemCacheKey);
        if (existingInFlight) {
          const replay = await existingInFlight;
          res.status(replay.status === 201 ? 200 : replay.status).json(
            replay.status === 201 ? { ...replay.body, idempotent: true } : replay.body
          );
          return;
        }
        const existingOrderProbe = await fetchSupabaseRest<
          Array<{
            id: string;
            order_number: string;
            total_amount_ngn: number;
            initial_deposit_ngn: number;
            primary_receipt_number?: string;
          }>
        >(
          `orders?select=id,order_number,total_amount_ngn,initial_deposit_ngn&user_id=eq.${encodeURIComponent(
            profile.id
          )}&idempotency_key=eq.${encodeURIComponent(rawIdemKey)}&limit=1`
        );
        if (
          existingOrderProbe.ok &&
          Array.isArray(existingOrderProbe.data) &&
          existingOrderProbe.data[0]?.id
        ) {
          const hit = existingOrderProbe.data[0];
          const replayPayload = {
            ok: true,
            idempotent: true,
            orderId: hit.id,
            orderNumber: hit.order_number,
            chargeNowNgn: Number(hit.initial_deposit_ngn) || Number(hit.total_amount_ngn) || 0,
            totalAmountNgn: Number(hit.total_amount_ngn) || 0,
          };
          recordCheckoutIdempotency(idemCacheKey, replayPayload);
          res.status(200).json(replayPayload);
          return;
        }
      }

      const executeCheckout = async (): Promise<{ status: number; body: Record<string, unknown> }> => {
        const orderMode = body.orderMode === 'package' ? 'package' : 'cart';
        const cleanName =
          typeof body.customerName === 'string'
            ? body.customerName.replace(/[\r\n]+/g, ' ').trim().slice(0, 120)
            : '';
        const cleanPhone =
          typeof body.customerPhone === 'string'
            ? body.customerPhone.replace(/[^\d+\-\s()]/g, '').trim().slice(0, 32)
            : '';
        const requestedFulfilment: 'BRANCH_PICKUP' | 'DELIVERY' | 'INSTALLATION' =
          body.fulfilmentType === 'BRANCH_PICKUP' ||
          body.fulfilmentType === 'DELIVERY' ||
          body.fulfilmentType === 'INSTALLATION'
            ? body.fulfilmentType
            : orderMode === 'package'
              ? 'INSTALLATION'
              : body.deliveryZoneIndex === 0
                ? 'BRANCH_PICKUP'
                : 'DELIVERY';

        const resolvedBranchObj =
          resolveBranchByNameOrId(body.collectionBranchId || body.deliveryBranch) || OFFICIAL_BRANCHES[0];
        const cleanBranch = resolvedBranchObj.name;
        const rawCleanAddress =
          typeof body.deliveryAddress === 'string'
            ? body.deliveryAddress.replace(/[\r\n]+/g, ' ').trim().slice(0, 350)
            : '';
        const cleanAddress =
          requestedFulfilment === 'BRANCH_PICKUP' && rawCleanAddress.length < 3
            ? `${resolvedBranchObj.name} — ${resolvedBranchObj.address}`
            : rawCleanAddress;
        const cleanPreferredDate =
          typeof body.preferredFulfilmentDate === 'string' &&
          /^\d{4}-\d{2}-\d{2}$/.test(body.preferredFulfilmentDate.trim())
            ? body.preferredFulfilmentDate.trim()
            : null;
        const cleanSiteNotes =
          typeof body.siteSurveyNotes === 'string'
            ? body.siteSurveyNotes.replace(/[\r\n]+/g, ' ').trim().slice(0, 500)
            : '';

        const paymentMethod: 'paystack' | 'bank_transfer' =
          body.paymentMethod === 'bank_transfer' ? 'bank_transfer' : 'paystack';
        const cleanTransferRef =
          typeof body.transferReference === 'string'
            ? body.transferReference.replace(/[\r\n]+/g, ' ').trim().slice(0, 120)
            : '';

        if (!cleanName) {
          return { status: 400, body: { error: 'INVALID_NAME', message: 'Full name is required.' } };
        }
        if (cleanPhone.replace(/\D/g, '').length < 5) {
          return {
            status: 400,
            body: { error: 'INVALID_PHONE', message: 'Valid phone number is required.' },
          };
        }
        if (cleanAddress.length < 3) {
          return {
            status: 400,
            body: { error: 'INVALID_ADDRESS', message: 'Complete delivery address or pickup branch is required.' },
          };
        }
        if (body.acceptedPolicy !== true) {
          return {
            status: 400,
            body: {
              error: 'POLICY_REQUIRED',
              message: 'You must accept the Pay Fully Before Delivery and Installation policy terms.',
            },
          };
        }
        if (paymentMethod === 'bank_transfer' && cleanTransferRef.length < 4) {
          return {
            status: 400,
            body: {
              error: 'INVALID_TRANSFER_REF',
              message: 'Bank transfer reference (minimum 4 characters) is required.',
            },
          };
        }

        let settingsRes = await fetchSupabaseRest<
          Array<{
            store_status?: string;
            bank_transfer_enabled?: boolean | null;
            instalment_pricing_config?: unknown;
            delivery_zones?: unknown;
            hero_config?: unknown;
            min_product_instalment_ngn?: number;
          }>
        >(
          'store_settings?select=store_status,bank_transfer_enabled,instalment_pricing_config,delivery_zones,hero_config,min_product_instalment_ngn&id=eq.storeConfig&limit=1'
        );
        if (!settingsRes.ok && isSchemaCacheMissingColumnError(settingsRes)) {
          settingsRes = await fetchSupabaseRest<
            Array<{
              store_status?: string;
              bank_transfer_enabled?: boolean | null;
              instalment_pricing_config?: unknown;
              hero_config?: unknown;
              min_product_instalment_ngn?: number;
            }>
          >(
            'store_settings?select=store_status,bank_transfer_enabled,instalment_pricing_config,hero_config,min_product_instalment_ngn&id=eq.storeConfig&limit=1'
          );
        }
        if (!settingsRes.ok && isSchemaCacheMissingColumnError(settingsRes)) {
          settingsRes = await fetchSupabaseRest<
            Array<{
              hero_config?: unknown;
              min_product_instalment_ngn?: number;
            }>
          >('store_settings?select=hero_config,min_product_instalment_ngn&id=eq.storeConfig&limit=1');
        }
        const settingsRow = settingsRes.ok && Array.isArray(settingsRes.data) ? settingsRes.data[0] : null;
        const heroObj =
          settingsRow?.hero_config && typeof settingsRow.hero_config === 'object'
            ? (settingsRow.hero_config as Record<string, unknown>)
            : {};
        const launchMeta =
          heroObj._launchConfig && typeof heroObj._launchConfig === 'object'
            ? (heroObj._launchConfig as Record<string, unknown>)
            : {};
        const paymentMeta =
          heroObj._paymentConfig && typeof heroObj._paymentConfig === 'object'
            ? (heroObj._paymentConfig as Record<string, unknown>)
            : {};
        const bankTransferEnabled = Boolean(
          (settingsRow as { bank_transfer_enabled?: boolean | null } | null)?.bank_transfer_enabled ??
            paymentMeta.bankTransferEnabled ??
            false
        );

        if (paymentMethod === 'bank_transfer' && !bankTransferEnabled) {
          return {
            status: 403,
            body: {
              error: 'BANK_TRANSFER_DISABLED',
              message:
                'Direct Bank Transfer is currently disabled by OFFNOT ENERGY management. Please complete payment online via Paystack Titan.',
            },
          };
        }

        const currentStoreStatus = String(
          (settingsRow as { store_status?: string } | null)?.store_status || launchMeta.storeStatus || 'PRE-LAUNCH'
        );

        if (currentStoreStatus !== 'LIVE' && !isCallerActiveStaff) {
          return {
            status: 403,
            body: {
              error: 'STORE_NOT_LIVE',
              message:
                currentStoreStatus === 'PAUSED'
                  ? 'OFFNOT ENERGY online checkout is temporarily paused by management.'
                  : 'OFFNOT ENERGY online store is currently in pre-launch mode. Please join the waitlist to be notified at launch.',
            },
          };
        }

        const pricingConfig = normalizePricingConfig(
          (settingsRow?.instalment_pricing_config ||
            heroObj._instalmentPricingConfig ||
            null) as Parameters<typeof normalizePricingConfig>[0]
        );
        const minProductInstalmentNgn = Math.max(
          0,
          Number(settingsRow?.min_product_instalment_ngn ?? 100000) || 100000
        );

        const rawFreq: InstalmentFrequency =
          body.paymentFrequency === 'monthly' || body.paymentFrequency === 'weekly'
            ? body.paymentFrequency
            : 'full';
        const rawDurationCount =
          rawFreq === 'full' ? 1 : Math.round(Number(body.durationCount) || 1);

        const isInstaller = profile.account_type === 'installer';
        const serverDeliveryZones = buildAllCheckoutDeliveryZones(
          (settingsRow as { delivery_zones?: unknown } | null)?.delivery_zones ??
            heroObj._deliveryZones ??
            null
        );
        const { zone: deliveryZone } = resolveDeliveryZoneForCheckout(serverDeliveryZones, {
          fulfilmentType: requestedFulfilment,
          deliveryZoneId: body.deliveryZoneId,
          deliveryZoneIndex: body.deliveryZoneIndex,
        });

        let baseCatalogPriceNgn = 0;
        let originalCatalogSubtotalNgn = 0;
        let flashSaleDiscountNgn = 0;
        let appliedFlashSaleId: string | null = null;
        let deliveryFeeNgn = 0;
        let installationFeeNgn = 0;
        let orderRequiresInstallation = false;
        let effectiveItemPricingConfig = pricingConfig;

        type ServerPackageRow = {
          id: string;
          name: string;
          price_ngn: number;
          is_published?: boolean;
          assigned_user_id?: string | null;
          allowed_durations?: number[] | null;
          requires_installation?: boolean | null;
          instalment_config?: ItemInstalmentConfig | null;
        };
        let packageRow: ServerPackageRow | null = null;
        const resolvedOrderItems: Array<{
          productId: string;
          name: string;
          model: string;
          category: string;
          quantity: number;
          unitPriceNgn: number;
          lineTotalNgn: number;
        }> = [];

        if (orderMode === 'package') {
          const pkgId = typeof body.packageId === 'string' ? body.packageId.trim() : '';
          if (!pkgId) {
            return {
              status: 400,
              body: { error: 'INVALID_PACKAGE', message: 'Valid solar package ID is required.' },
            };
          }
          let pkgRes = await fetchSupabaseRest<ServerPackageRow[]>(
            `solar_packages?select=id,name,price_ngn,is_published,assigned_user_id,allowed_durations,requires_installation,instalment_config&id=eq.${encodeURIComponent(pkgId)}&limit=1`
          );
          if (!pkgRes.ok && isSchemaCacheMissingColumnError(pkgRes)) {
            pkgRes = await fetchSupabaseRest<ServerPackageRow[]>(
              `solar_packages?select=id,name,price_ngn,is_published,assigned_user_id,allowed_durations&id=eq.${encodeURIComponent(pkgId)}&limit=1`
            );
          }
          packageRow = pkgRes.ok && Array.isArray(pkgRes.data) && pkgRes.data[0] ? pkgRes.data[0] : null;
          if (!packageRow) {
            return {
              status: 404,
              body: { error: 'PACKAGE_NOT_FOUND', message: 'Selected solar package was not found.' },
            };
          }
          const canAccessSpecial =
            packageRow.assigned_user_id && packageRow.assigned_user_id === profile.id;
          if (packageRow.is_published === false && !canAccessSpecial) {
            return {
              status: 403,
              body: { error: 'PACKAGE_UNAVAILABLE', message: 'Selected solar package is not available.' },
            };
          }
          orderRequiresInstallation = packageRow.requires_installation !== false;
          effectiveItemPricingConfig = resolveEffectiveItemPricingConfig(
            pricingConfig,
            packageRow.instalment_config || null,
            packageRow.allowed_durations || null
          );
          if (packageRow.instalment_config?.allowInstalment === false && rawFreq !== 'full') {
            return {
              status: 400,
              body: {
                error: 'INSTALMENT_NOT_ELIGIBLE',
                message: 'This solar package is configured for full payment only.',
              },
            };
          }
          originalCatalogSubtotalNgn = Math.max(1, Math.round(Number(packageRow.price_ngn) || 0));

          if (typeof body.flashSaleId === 'string' && body.flashSaleId.trim()) {
            const fsRes = await fetchSupabaseRest<
              Array<{
                id: string;
                is_active?: boolean;
                status?: string;
                target_type?: string;
                target_id?: string;
                flash_price_ngn?: number;
                max_buyers?: number;
                claimed_count?: number;
                ends_at?: string | null;
              }>
            >(`flash_sales?select=*&id=eq.${encodeURIComponent(body.flashSaleId.trim())}&limit=1`);
            const fsRow = fsRes.ok && Array.isArray(fsRes.data) ? fsRes.data[0] : null;
            if (
              fsRow &&
              fsRow.is_active &&
              fsRow.status === 'ACTIVE' &&
              fsRow.target_type === 'package' &&
              fsRow.target_id === packageRow.id &&
              (fsRow.claimed_count || 0) < (fsRow.max_buyers || 1) &&
              (!fsRow.ends_at || new Date(fsRow.ends_at).getTime() > Date.now())
            ) {
              flashSaleDiscountNgn = Math.max(
                0,
                originalCatalogSubtotalNgn - Math.round(Number(fsRow.flash_price_ngn) || originalCatalogSubtotalNgn)
              );
              appliedFlashSaleId = fsRow.id;
            }
          }
          baseCatalogPriceNgn = Math.max(1, originalCatalogSubtotalNgn - flashSaleDiscountNgn);
        } else {
          const rawItems = Array.isArray(body.items) ? body.items : [];
          if (rawItems.length === 0 || rawItems.length > 50) {
            return {
              status: 400,
              body: { error: 'INVALID_CART', message: 'Cart must contain between 1 and 50 items.' },
            };
          }
          const MAX_ORDER_ITEM_QUANTITY = 100;
          const qtyMap = new Map<string, number>();
          for (const it of rawItems) {
            const pid = typeof it?.productId === 'string' ? it.productId.trim() : '';
            const qty = Math.round(Number(it?.quantity) || 0);
            if (
              !pid ||
              !/^[a-zA-Z0-9_.-]{1,128}$/.test(pid) ||
              qty < 1 ||
              qty > MAX_ORDER_ITEM_QUANTITY
            ) {
              return {
                status: 400,
                body: {
                  error: 'INVALID_ITEM',
                  message: `Invalid product ID or quantity in cart (allowed range: 1 to ${MAX_ORDER_ITEM_QUANTITY} per product).`,
                },
              };
            }
            const nextQty = (qtyMap.get(pid) || 0) + qty;
            if (nextQty > MAX_ORDER_ITEM_QUANTITY) {
              return {
                status: 400,
                body: {
                  error: 'INVALID_ITEM',
                  message: `Maximum quantity per product is ${MAX_ORDER_ITEM_QUANTITY} units per order.`,
                },
              };
            }
            qtyMap.set(pid, nextQty);
          }
          const idsCsv = Array.from(qtyMap.keys())
            .map((id) => `"${id.replace(/"/g, '')}"`)
            .join(',');

          type CartProdRow = {
            id: string;
            name: string;
            model?: string;
            category?: string;
            price_ngn: number;
            installer_price_ngn?: number | null;
            allow_instalment?: boolean;
            is_published?: boolean;
            requires_installation?: boolean | null;
            instalment_config?: ItemInstalmentConfig | null;
            inventory?: Array<{ stock_quantity?: number }> | { stock_quantity?: number } | null;
          };

          let prodRes = await fetchSupabaseRest<CartProdRow[]>(
            `products?select=id,name,model,category,price_ngn,installer_price_ngn,allow_instalment,is_published,requires_installation,instalment_config,inventory(stock_quantity)&id=in.(${encodeURIComponent(
              idsCsv
            )})`
          );
          if (!prodRes.ok && isSchemaCacheMissingColumnError(prodRes)) {
            prodRes = await fetchSupabaseRest<CartProdRow[]>(
              `products?select=id,name,model,category,price_ngn,installer_price_ngn,allow_instalment,is_published,inventory(stock_quantity)&id=in.(${encodeURIComponent(
                idsCsv
              )})`
            );
          }
          const rows = prodRes.ok && Array.isArray(prodRes.data) ? prodRes.data : [];
          const byId = new Map(rows.map((r) => [r.id, r]));

          let allAllowInstalment = true;
          const singleProductItemConfig: ItemInstalmentConfig | null =
            qtyMap.size === 1 ? rows[0]?.instalment_config || null : null;

          for (const [pid, qty] of qtyMap.entries()) {
            const prod = byId.get(pid);
            if (!prod || prod.is_published === false) {
              return {
                status: 400,
                body: { error: 'PRODUCT_UNAVAILABLE', message: `Product "${pid}" is no longer available.` },
              };
            }
            const invObj = Array.isArray(prod.inventory) ? prod.inventory[0] : prod.inventory;
            const stockQty = invObj ? Math.max(0, Number(invObj.stock_quantity) || 0) : 99;
            if (stockQty < qty) {
              return {
                status: 409,
                body: {
                  error: 'INSUFFICIENT_STOCK',
                  message: `Only ${stockQty} unit(s) of ${prod.name} remaining in stock.`,
                },
              };
            }
            if (prod.allow_instalment === false || prod.instalment_config?.allowInstalment === false) {
              allAllowInstalment = false;
            }
            if (prod.requires_installation === true) {
              orderRequiresInstallation = true;
            }
            const unitPriceNgn =
              isInstaller && typeof prod.installer_price_ngn === 'number' && prod.installer_price_ngn > 0
                ? Math.round(prod.installer_price_ngn)
                : Math.round(Number(prod.price_ngn) || 0);
            const lineTotalNgn = unitPriceNgn * qty;
            originalCatalogSubtotalNgn += lineTotalNgn;
            resolvedOrderItems.push({
              productId: prod.id,
              name: prod.name,
              model: prod.model || '',
              category: prod.category || 'Solar Accessories',
              quantity: qty,
              unitPriceNgn,
              lineTotalNgn,
            });
          }

          effectiveItemPricingConfig = resolveEffectiveItemPricingConfig(
            pricingConfig,
            singleProductItemConfig
          );

          if (typeof body.flashSaleId === 'string' && body.flashSaleId.trim()) {
            const fsRes = await fetchSupabaseRest<
              Array<{
                id: string;
                is_active?: boolean;
                status?: string;
                target_type?: string;
                target_id?: string;
                flash_price_ngn?: number;
                max_buyers?: number;
                claimed_count?: number;
                ends_at?: string | null;
              }>
            >(`flash_sales?select=*&id=eq.${encodeURIComponent(body.flashSaleId.trim())}&limit=1`);
            const fsRow = fsRes.ok && Array.isArray(fsRes.data) ? fsRes.data[0] : null;
            if (
              fsRow &&
              fsRow.is_active &&
              fsRow.status === 'ACTIVE' &&
              fsRow.target_type === 'product' &&
              (!fsRow.ends_at || new Date(fsRow.ends_at).getTime() > Date.now()) &&
              (fsRow.claimed_count || 0) < (fsRow.max_buyers || 1)
            ) {
              const matched = resolvedOrderItems.find((it) => it.productId === fsRow.target_id);
              if (matched) {
                flashSaleDiscountNgn = Math.max(
                  0,
                  matched.unitPriceNgn - Math.round(Number(fsRow.flash_price_ngn) || matched.unitPriceNgn)
                );
                appliedFlashSaleId = fsRow.id;
              }
            }
          }

          baseCatalogPriceNgn = Math.max(1, originalCatalogSubtotalNgn - flashSaleDiscountNgn);
          if (rawFreq !== 'full') {
            if (!allAllowInstalment || originalCatalogSubtotalNgn < minProductInstalmentNgn) {
              return {
                status: 400,
                body: {
                  error: 'INSTALMENT_NOT_ELIGIBLE',
                  message: `Instalment plans require eligible items totaling at least ₦${minProductInstalmentNgn.toLocaleString('en-NG')}.`,
                },
              };
            }
          }
          deliveryFeeNgn = requestedFulfilment === 'BRANCH_PICKUP' ? 0 : deliveryZone.fee;
          installationFeeNgn = orderRequiresInstallation && body.includeInstallation ? 50000 : 0;
        }

        const rateCheck = resolveApprovedServiceChargePercent(
          effectiveItemPricingConfig,
          rawFreq,
          rawDurationCount
        );
        if (!rateCheck.active) {
          return {
            status: 400,
            body: {
              error: 'DURATION_NOT_APPROVED',
              message:
                rawFreq === 'weekly'
                  ? `${rawDurationCount}-week instalment plan is not currently active for this item. Please choose an active duration (1–52 weeks).`
                  : `${rawDurationCount}-month instalment plan is not currently active for this item. Please choose an active duration (1–12 months).`,
            },
          };
        }

        const finalFulfilmentType: 'BRANCH_PICKUP' | 'DELIVERY' | 'INSTALLATION' =
          requestedFulfilment === 'BRANCH_PICKUP'
            ? 'BRANCH_PICKUP'
            : orderRequiresInstallation && (requestedFulfilment === 'INSTALLATION' || body.includeInstallation)
              ? 'INSTALLATION'
              : 'DELIVERY';

        const calc = computeAuthoritativeInstalmentPricing({
          originalPriceNgn: baseCatalogPriceNgn,
          paymentFrequency: rawFreq,
          durationCount: rawDurationCount,
          pricingConfig: effectiveItemPricingConfig,
          explicitPercentOverride: rateCheck.percent,
          feesNgn: deliveryFeeNgn + installationFeeNgn,
        });

        const orderId = `ord_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
        const orderNumber = `OFF-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`;
        const primaryReceiptNumber = `RCP-${String(Date.now()).slice(-7)}-${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
        const nowIso = new Date().toISOString();
        const isInstalmentOrder = rawFreq !== 'full';

        const baseOrderRow: Record<string, unknown> = {
          id: orderId,
          order_number: orderNumber,
          user_id: profile.id,
          customer_name: cleanName,
          customer_email: (caller.email || profile.email || '').slice(0, 160).toLowerCase(),
          customer_phone: cleanPhone,
          order_type: orderMode === 'package' ? 'package_order' : 'product_order',
          package_id: packageRow ? packageRow.id : null,
          package_name: packageRow ? packageRow.name.slice(0, 160) : null,
          package_original_price_ngn: packageRow ? originalCatalogSubtotalNgn : null,
          subtotal_ngn: originalCatalogSubtotalNgn,
          instalment_surcharge_ngn: calc.serviceChargeNgn,
          delivery_fee_ngn: deliveryFeeNgn,
          installation_fee_ngn: installationFeeNgn,
          admin_charge_ngn: 0,
          total_amount_ngn: calc.totalPayableNgn,
          amount_paid_ngn: 0,
          outstanding_balance_ngn: calc.totalPayableNgn,
          payment_plan: isInstalmentOrder ? 'instalment' : 'full',
          payment_frequency: calc.paymentFrequency,
          duration_months: calc.durationMonths,
          initial_deposit_ngn: calc.firstInstalmentNgn,
          monthly_instalment_ngn: calc.perInstalmentNgn,
          approval_status: isInstalmentOrder ? 'APPROVED' : 'NOT_REQUIRED',
          approval_notes: isInstalmentOrder
            ? `Auto-activated (${calc.approvedServiceChargePercent}% service charge); full payment completion required before delivery/installation.`
            : '',
          approved_by: isInstalmentOrder ? 'Instant Gateway Checkout' : null,
          payment_status: paymentMethod === 'bank_transfer' ? 'AWAITING_VERIFICATION' : 'UNPAID',
          order_status: 'AWAITING_PAYMENT',
          delivery_authorized: false,
          delivery_address: cleanAddress,
          delivery_state: deliveryZone.state,
          delivery_branch: cleanBranch,
          accepted_policy_at: nowIso,
          override_applied: false,
          flash_sale_id: appliedFlashSaleId,
          flash_sale_discount_ngn: flashSaleDiscountNgn,
        };

        const fullOrderRow: Record<string, unknown> = {
          ...baseOrderRow,
          original_product_price_ngn: calc.originalProductPriceNgn,
          approved_service_charge_percent: calc.approvedServiceChargePercent,
          service_charge_ngn: calc.serviceChargeNgn,
          pricing_snapshot: calc.snapshot,
          duration_count: calc.durationCount,
          fulfilment_type: finalFulfilmentType,
          requires_installation: orderRequiresInstallation,
          collection_branch_id: finalFulfilmentType === 'BRANCH_PICKUP' ? resolvedBranchObj.id : null,
          collection_branch_name: finalFulfilmentType === 'BRANCH_PICKUP' ? resolvedBranchObj.name : null,
          collection_branch_address: finalFulfilmentType === 'BRANCH_PICKUP' ? resolvedBranchObj.address : null,
          collection_branch_phone: finalFulfilmentType === 'BRANCH_PICKUP' ? resolvedBranchObj.phone : null,
          preferred_fulfilment_date: cleanPreferredDate,
          site_survey_notes: orderRequiresInstallation ? cleanSiteNotes : null,
          primary_receipt_number: primaryReceiptNumber,
          payment_verification_status:
            paymentMethod === 'bank_transfer' ? 'PENDING_VERIFICATION' : 'PENDING',
          ...(rawIdemKey ? { idempotency_key: rawIdemKey } : {}),
        };

        let insertOrderRes = await fetchSupabaseRest('orders', {
          method: 'POST',
          prefer: 'return=minimal',
          body: fullOrderRow,
        });
        if (!insertOrderRes.ok && isSchemaCacheMissingColumnError(insertOrderRes)) {
          insertOrderRes = await fetchSupabaseRest('orders', {
            method: 'POST',
            prefer: 'return=minimal',
            body: baseOrderRow,
          });
        }

        if (!insertOrderRes.ok) {
          return {
            status: insertOrderRes.status >= 400 && insertOrderRes.status < 500 ? insertOrderRes.status : 500,
            body: {
              error: insertOrderRes.code || 'ORDER_CREATE_FAILED',
              message: insertOrderRes.message || 'Unable to create order record.',
            },
          };
        }

        const reservedItems: Array<{ productId: string; quantity: number; name: string }> = [];

        const rollbackOrder = async () => {
          if (reservedItems.length > 0) {
            await Promise.allSettled(
              reservedItems.map((resItem) =>
                fetchSupabaseRest<boolean>('rpc/release_product_inventory', {
                  method: 'POST',
                  body: {
                    p_product_id: resItem.productId,
                    p_quantity: resItem.quantity,
                  },
                })
              )
            );
          }
          await Promise.allSettled([
            fetchSupabaseRest(`payment_transactions?order_id=eq.${encodeURIComponent(orderId)}`, {
              method: 'DELETE',
              prefer: 'return=minimal',
            }),
            fetchSupabaseRest(`instalment_payments?order_id=eq.${encodeURIComponent(orderId)}`, {
              method: 'DELETE',
              prefer: 'return=minimal',
            }),
            fetchSupabaseRest(`instalment_plans?order_id=eq.${encodeURIComponent(orderId)}`, {
              method: 'DELETE',
              prefer: 'return=minimal',
            }),
            fetchSupabaseRest(`delivery_records?order_id=eq.${encodeURIComponent(orderId)}`, {
              method: 'DELETE',
              prefer: 'return=minimal',
            }),
            fetchSupabaseRest(`installation_bookings?order_id=eq.${encodeURIComponent(orderId)}`, {
              method: 'DELETE',
              prefer: 'return=minimal',
            }),
            fetchSupabaseRest(`order_items?order_id=eq.${encodeURIComponent(orderId)}`, {
              method: 'DELETE',
              prefer: 'return=minimal',
            }),
          ]);
          await fetchSupabaseRest(`orders?id=eq.${encodeURIComponent(orderId)}`, {
            method: 'DELETE',
            prefer: 'return=minimal',
          }).catch(() => undefined);
        };

        if (resolvedOrderItems.length > 0) {
          const itemsRes = await fetchSupabaseRest('order_items', {
            method: 'POST',
            prefer: 'return=minimal',
            body: resolvedOrderItems.map((it) => ({
              order_id: orderId,
              product_id: it.productId,
              product_name: it.name,
              model: it.model,
              category: it.category,
              quantity: it.quantity,
              unit_price_ngn: it.unitPriceNgn,
              line_total_ngn: it.lineTotalNgn,
            })),
          });
          if (!itemsRes.ok) {
            await rollbackOrder();
            return {
              status: 500,
              body: {
                error: itemsRes.code || 'ORDER_ITEMS_FAILED',
                message: itemsRes.message || 'Unable to save order line items.',
              },
            };
          }
        }

        if (isInstalmentOrder) {
          const planId = `plan_${orderId}`;
          const basePlanRow = {
            id: planId,
            order_id: orderId,
            user_id: profile.id,
            original_principal_ngn: calc.originalProductPriceNgn,
            markup_percent: calc.approvedServiceChargePercent,
            markup_amount_ngn: calc.serviceChargeNgn,
            total_payable_ngn: calc.totalPayableNgn,
            duration_months: calc.durationMonths,
            initial_deposit_ngn: calc.firstInstalmentNgn,
            monthly_amount_ngn: calc.perInstalmentNgn,
            amount_paid_ngn: 0,
            remaining_balance_ngn: calc.totalPayableNgn,
            status: 'ACTIVE',
            next_due_date: calc.nextPaymentDueDate,
          };
          let planRes = await fetchSupabaseRest('instalment_plans', {
            method: 'POST',
            prefer: 'return=minimal',
            body: {
              ...basePlanRow,
              payment_frequency: calc.paymentFrequency,
              duration_count: calc.durationCount,
              pricing_snapshot: calc.snapshot,
            },
          });
          if (!planRes.ok && isSchemaCacheMissingColumnError(planRes)) {
            planRes = await fetchSupabaseRest('instalment_plans', {
              method: 'POST',
              prefer: 'return=minimal',
              body: basePlanRow,
            });
          }
          if (!planRes.ok) {
            await rollbackOrder();
            return {
              status: 500,
              body: {
                error: planRes.code || 'INSTALMENT_PLAN_FAILED',
                message: planRes.message || 'Unable to create instalment plan record.',
              },
            };
          }

          const msRes = await fetchSupabaseRest('instalment_payments', {
            method: 'POST',
            prefer: 'return=minimal',
            body: calc.schedule.map((m) => ({
              id: `inst_${orderId}_${m.instalmentNumber}`,
              plan_id: planId,
              order_id: orderId,
              user_id: profile.id,
              instalment_number: m.instalmentNumber,
              label: m.label,
              due_date: m.dueDate,
              amount_due_ngn: m.amountNgn,
              amount_paid_ngn: 0,
              status: 'PENDING',
            })),
          });
          if (!msRes.ok) {
            await rollbackOrder();
            return {
              status: 500,
              body: {
                error: msRes.code || 'INSTALMENT_SCHEDULE_FAILED',
                message: msRes.message || 'Unable to save instalment payment schedule.',
              },
            };
          }
        }

        const delivRes = await fetchSupabaseRest('delivery_records', {
          method: 'POST',
          prefer: 'return=minimal',
          body: {
            order_id: orderId,
            user_id: profile.id,
            recipient_name: cleanName,
            recipient_phone: cleanPhone,
            delivery_address: cleanAddress,
            delivery_state: deliveryZone.state,
            branch: cleanBranch,
            ...(cleanPreferredDate ? { scheduled_date: cleanPreferredDate } : {}),
            status: 'LOCKED_UNPAID',
          },
        });
        if (!delivRes.ok) {
          await rollbackOrder();
          return {
            status: 500,
            body: {
              error: delivRes.code || 'DELIVERY_RECORD_FAILED',
              message: delivRes.message || 'Unable to initialize delivery lock record.',
            },
          };
        }

        // Only initialize an installation booking when the purchased package/item genuinely requires installation
        if (orderRequiresInstallation) {
          const instBookRes = await fetchSupabaseRest('installation_bookings', {
            method: 'POST',
            prefer: 'return=minimal',
            body: {
              order_id: orderId,
              user_id: profile.id,
              package_id: packageRow ? packageRow.id : resolvedOrderItems[0]?.productId || 'system',
              ...(cleanPreferredDate ? { scheduled_date: cleanPreferredDate } : {}),
              notes: cleanSiteNotes || null,
              status: 'LOCKED_UNPAID',
            },
          });
          if (!instBookRes.ok) {
            await rollbackOrder();
            return {
              status: 500,
              body: {
                error: instBookRes.code || 'INSTALLATION_BOOKING_FAILED',
                message: instBookRes.message || 'Unable to initialize installation booking.',
              },
            };
          }
        }

        const chargeNowNgn = calc.firstInstalmentNgn;
        let createdBankTxId: string | null = null;
        if (paymentMethod === 'bank_transfer') {
          const paymentId = `pay_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
          createdBankTxId = paymentId;
          const bankTxRes = await fetchSupabaseRest('payment_transactions', {
            method: 'POST',
            prefer: 'return=minimal',
            body: {
              id: paymentId,
              receipt_number: primaryReceiptNumber,
              reference: cleanTransferRef,
              order_id: orderId,
              order_number: orderNumber,
              user_id: profile.id,
              customer_name: cleanName,
              customer_email: (caller.email || profile.email || '').toLowerCase(),
              amount_ngn: chargeNowNgn,
              amount_kobo: chargeNowNgn * 100,
              currency: 'NGN',
              method: 'bank_transfer',
              channel: 'Direct Bank Transfer',
              gateway_status: 'pending',
              status: 'PENDING_VERIFICATION',
              instalment_number: 1,
              notes: isInstalmentOrder
                ? `1st instalment bank transfer submitted at checkout for ${orderNumber}`
                : `Bank transfer submitted at checkout for ${orderNumber}`,
            },
          });
          if (!bankTxRes.ok) {
            await rollbackOrder();
            return {
              status: 500,
              body: {
                error: bankTxRes.code || 'PAYMENT_RECORD_FAILED',
                message: bankTxRes.message || 'Unable to record bank transfer payment.',
              },
            };
          }
        }

        for (const it of resolvedOrderItems) {
          const reserveRes = await fetchSupabaseRest<boolean>('rpc/reserve_product_inventory', {
            method: 'POST',
            body: { p_product_id: it.productId, p_quantity: it.quantity },
          });
          if (!reserveRes.ok) {
            await rollbackOrder();
            return {
              status: 503,
              body: {
                error: 'INVENTORY_RESERVATION_FAILED',
                message: `Unable to verify and reserve stock for ${it.name}. Please try again in a moment.`,
              },
            };
          }
          if (reserveRes.data !== true) {
            await rollbackOrder();
            return {
              status: 409,
              body: {
                error: 'INSUFFICIENT_STOCK',
                message: `Insufficient remaining inventory for ${it.name}. Please adjust quantity and try again.`,
              },
            };
          }
          reservedItems.push({ productId: it.productId, quantity: it.quantity, name: it.name });
        }

        if (reservedItems.length > 0) {
          const invStateRes = await fetchSupabaseRest(
            `orders?id=eq.${encodeURIComponent(orderId)}`,
            {
              method: 'PATCH',
              prefer: 'return=minimal',
              body: {
                inventory_state: 'RESERVED',
                inventory_state_updated_at: nowIso,
              },
            }
          );
          if (!invStateRes.ok && !isSchemaCacheMissingColumnError(invStateRes)) {
            console.warn(
              '[orders/create] Unable to record inventory_state=RESERVED:',
              invStateRes.message
            );
          }
        }

        return {
          status: 201,
          body: {
            ok: true,
            orderId,
            orderNumber,
            primaryReceiptNumber,
            createdBankPaymentId: createdBankTxId,
            fulfilmentType: finalFulfilmentType,
            requiresInstallation: orderRequiresInstallation,
            collectionBranchId: finalFulfilmentType === 'BRANCH_PICKUP' ? resolvedBranchObj.id : null,
            collectionBranchName: finalFulfilmentType === 'BRANCH_PICKUP' ? resolvedBranchObj.name : null,
            collectionBranchAddress: finalFulfilmentType === 'BRANCH_PICKUP' ? resolvedBranchObj.address : null,
            collectionBranchPhone: finalFulfilmentType === 'BRANCH_PICKUP' ? resolvedBranchObj.phone : null,
            paymentVerificationStatus:
              paymentMethod === 'bank_transfer' ? 'PENDING_VERIFICATION' : 'PENDING',
            chargeNowNgn,
            totalAmountNgn: calc.totalPayableNgn,
            originalProductPriceNgn: calc.originalProductPriceNgn,
            approvedServiceChargePercent: calc.approvedServiceChargePercent,
            serviceChargeNgn: calc.serviceChargeNgn,
            paymentFrequency: calc.paymentFrequency,
            durationCount: calc.durationCount,
            durationMonths: calc.durationMonths,
            schedule: calc.schedule,
            pricingSnapshot: calc.snapshot,
          },
        };
      };

      const checkoutPromise = executeCheckout();
      if (idemCacheKey) {
        checkoutInFlightMap.set(idemCacheKey, checkoutPromise);
      }
      try {
        const result = await checkoutPromise;
        if (idemCacheKey && result.status === 201) {
          recordCheckoutIdempotency(idemCacheKey, result.body);
        }
        res.status(result.status).json(result.body);
      } finally {
        if (idemCacheKey) {
          checkoutInFlightMap.delete(idemCacheKey);
        }
      }
    } catch (err) {
      res.status(500).json({
        error: 'CHECKOUT_ERROR',
        message: err instanceof Error ? err.message : 'Unable to process checkout.',
      });
    }
  });

  // Paystack Payment Initialization (Authenticated)
  app.post('/api/payments/paystack/initialize', async (req: Request, res: Response) => {
    try {
      let caller: VerifiedAuthUser;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (authErr) {
        const msg = authErr instanceof Error ? authErr.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }
      const pskInitToken = (req.headers.authorization || '').slice(7).trim();
      if (await isUserSuspendedFromToken(caller.uid, caller.email, caller.emailVerified, pskInitToken)) {
        res.status(403).json({
          error: 'ACCOUNT_SUSPENDED',
          message: 'Your account is currently suspended. Please contact OFFNOT ENERGY Support.',
        });
        return;
      }

      const { email, amountNgn, orderId, orderNumber, instalmentNumber, callbackUrl } = req.body ?? {};
      const resolvedEmail = isValidEmail(email)
        ? email.trim()
        : isValidEmail(caller.email)
          ? caller.email
          : '';
      if (!resolvedEmail) {
        res.status(400).json({ error: 'INVALID_EMAIL', message: 'Valid customer email is required.' });
        return;
      }
      if (typeof amountNgn !== 'number' || !Number.isFinite(amountNgn) || amountNgn <= 0) {
        res.status(400).json({ error: 'INVALID_AMOUNT', message: 'Payment amount must be greater than zero.' });
        return;
      }
      if (typeof orderId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(orderId.trim())) {
        res.status(400).json({ error: 'INVALID_ORDER', message: 'Valid Order ID is required.' });
        return;
      }

      const secretKey = process.env.PAYSTACK_SECRET_KEY?.trim();
      if (!secretKey) {
        res.status(503).json({
          error: 'PAYSTACK_NOT_CONFIGURED',
          message:
            'Paystack Titan credentials are not configured on the server yet. Please set PAYSTACK_SECRET_KEY and VITE_PAYSTACK_PUBLIC_KEY in deployment environment variables.',
        });
        return;
      }

      // Server-side order ownership, payable status & exact amount bounds enforcement
      const sbPskInit = getSupabaseServerConfig();
      const trimmedOrderId = orderId.trim();
      let authoritativeOrderRow: {
        id: string;
        order_number?: string;
        user_id?: string;
        customer_name?: string;
        order_status?: string;
        payment_plan?: string;
        outstanding_balance_ngn?: number;
      } | null = null;
      const roundedRequestedNgn = Math.round(amountNgn);
      if (sbPskInit.url && sbPskInit.secretKey) {
        const orderCheck = await fetchSupabaseRest<
          Array<{
            id: string;
            order_number?: string;
            user_id?: string;
            customer_name?: string;
            order_status?: string;
            payment_plan?: string;
            outstanding_balance_ngn?: number;
          }>
        >(
          `orders?select=id,order_number,user_id,customer_name,order_status,payment_plan,outstanding_balance_ngn&id=eq.${encodeURIComponent(
            trimmedOrderId
          )}&limit=1`
        );
        const existingOrder = orderCheck.ok && Array.isArray(orderCheck.data) ? orderCheck.data[0] : null;
        if (existingOrder) {
          authoritativeOrderRow = existingOrder;
          const callerLookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, pskInitToken);
          const callerStaff = Boolean(callerLookup.adminUser?.active && callerLookup.profile?.disabled !== true);
          if (!callerStaff && existingOrder.user_id && callerLookup.profile?.id !== existingOrder.user_id) {
            res.status(403).json({ error: 'FORBIDDEN', message: 'You can only pay for your own orders.' });
            return;
          }
          if (existingOrder.order_status === 'CANCELLED' || existingOrder.order_status === 'REFUNDED') {
            res.status(409).json({ error: 'ORDER_NOT_PAYABLE', message: 'Cancelled or refunded orders cannot accept payments.' });
            return;
          }
          const outstanding = Math.max(0, Math.round(Number(existingOrder.outstanding_balance_ngn) || 0));
          if (outstanding <= 0) {
            res.status(409).json({ error: 'ORDER_ALREADY_PAID', message: 'This order has already been paid in full.' });
            return;
          }
          if (roundedRequestedNgn > outstanding) {
            res.status(400).json({
              error: 'AMOUNT_EXCEEDS_BALANCE',
              message: `Payment amount (₦${roundedRequestedNgn.toLocaleString('en-NG')}) cannot exceed your remaining balance (₦${outstanding.toLocaleString('en-NG')}).`,
            });
            return;
          }
          if (existingOrder.payment_plan === 'full' && roundedRequestedNgn !== outstanding) {
            res.status(400).json({
              error: 'EXACT_FULL_AMOUNT_REQUIRED',
              message: `Full-payment orders require paying the exact balance of ₦${outstanding.toLocaleString('en-NG')}.`,
            });
            return;
          }
        }
      }

      const reference = `OFFNOT-PSK-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const amountKobo = roundedRequestedNgn * 100;
      const safeCallbackUrl = resolveSafeSameOriginCallback(callbackUrl, req);
      const resolvedInstalmentNo =
        typeof instalmentNumber === 'number' && Number.isFinite(instalmentNumber)
          ? Math.min(52, Math.max(1, Math.round(instalmentNumber)))
          : 1;

      const response = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secretKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: resolvedEmail,
          amount: amountKobo,
          currency: 'NGN',
          reference,
          callback_url: safeCallbackUrl,
          channels: ['card', 'bank', 'ussd', 'bank_transfer'],
          metadata: {
            orderId: trimmedOrderId,
            uid: caller.uid,
            orderNumber: typeof orderNumber === 'string' ? orderNumber.slice(0, 40) : '',
            instalmentNumber: resolvedInstalmentNo,
            merchant: 'OFFNOT ENERGY',
          },
        }),
      });

      const payload = (await response.json()) as {
        status?: boolean;
        message?: string;
        data?: { authorization_url: string; access_code: string; reference: string };
      };

      if (!response.ok || !payload.status || !payload.data) {
        res.status(502).json({
          error: 'PAYSTACK_INIT_FAILED',
          message: payload.message || 'Unable to initialize Paystack transaction.',
        });
        return;
      }

      if (sbPskInit.url && sbPskInit.secretKey && authoritativeOrderRow?.user_id) {
        await fetchSupabaseRest('payment_transactions', {
          method: 'POST',
          prefer: 'return=minimal',
          body: {
            id: `pay_init_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
            receipt_number: `INIT-${String(Date.now()).slice(-7)}`,
            reference: payload.data.reference,
            order_id: authoritativeOrderRow.id,
            order_number:
              authoritativeOrderRow.order_number ||
              (typeof orderNumber === 'string' ? orderNumber.slice(0, 40) : authoritativeOrderRow.id),
            user_id: authoritativeOrderRow.user_id,
            customer_name: authoritativeOrderRow.customer_name || 'OFFNOT Customer',
            customer_email: resolvedEmail.toLowerCase(),
            amount_ngn: roundedRequestedNgn,
            amount_kobo: amountKobo,
            currency: 'NGN',
            method: 'paystack',
            channel: 'paystack',
            gateway_status: 'initiated',
            status: 'INITIATED',
            instalment_number: resolvedInstalmentNo,
            notes: `Paystack checkout initialized for ₦${roundedRequestedNgn.toLocaleString('en-NG')}`,
          },
        });
      }

      res.json({
        reference: payload.data.reference,
        authorizationUrl: payload.data.authorization_url,
        accessCode: payload.data.access_code,
      });
    } catch (error) {
      console.error('Paystack initialize error:', error instanceof Error ? error.message : 'Unexpected error');
      res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to initialize payment.' });
    }
  });

  // Manual Bank Transfer Proof Submission (Authenticated, ONLY allowed when Super Admin enables bank_transfer_enabled)
  app.post('/api/payments/bank-transfer/submit', async (req: Request, res: Response) => {
    try {
      let caller: VerifiedAuthUser;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (authErr) {
        const msg = authErr instanceof Error ? authErr.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }
      const token = (req.headers.authorization || '').slice(7).trim();
      if (await isUserSuspendedFromToken(caller.uid, caller.email, caller.emailVerified, token)) {
        res.status(403).json({
          error: 'ACCOUNT_SUSPENDED',
          message: 'Your account is currently suspended. Please contact OFFNOT ENERGY Support.',
        });
        return;
      }

      const bankTransferEnabled = await readBankTransferEnabledServer();
      if (!bankTransferEnabled) {
        res.status(403).json({
          error: 'BANK_TRANSFER_DISABLED',
          message:
            'Direct Bank Transfer is currently disabled by OFFNOT ENERGY management. Please pay online via Paystack Titan.',
        });
        return;
      }

      const { orderId, amountNgn, reference, instalmentNumber } = (req.body ?? {}) as {
        orderId?: string;
        amountNgn?: number;
        reference?: string;
        instalmentNumber?: number;
      };
      const cleanOrderId = typeof orderId === 'string' ? orderId.trim() : '';
      const cleanRef =
        typeof reference === 'string'
          ? reference.replace(/[\r\n]+/g, ' ').trim().slice(0, 120)
          : '';
      const roundedAmount = Math.round(Number(amountNgn) || 0);

      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanOrderId)) {
        res.status(400).json({ error: 'INVALID_ORDER', message: 'Valid Order ID is required.' });
        return;
      }
      if (!Number.isFinite(roundedAmount) || roundedAmount <= 0) {
        res.status(400).json({ error: 'INVALID_AMOUNT', message: 'Transfer amount must be greater than zero.' });
        return;
      }
      if (cleanRef.length < 4) {
        res.status(400).json({
          error: 'INVALID_REFERENCE',
          message: 'Please enter your bank transfer reference (at least 4 characters).',
        });
        return;
      }

      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({ error: 'SUPABASE_NOT_CONFIGURED', message: 'Server database configuration is missing.' });
        return;
      }

      const orderRes = await fetchSupabaseRest<
        Array<{
          id: string;
          order_number?: string;
          user_id?: string;
          customer_name?: string;
          customer_email?: string;
          order_status?: string;
          payment_plan?: string;
          outstanding_balance_ngn?: number;
        }>
      >(
        `orders?select=id,order_number,user_id,customer_name,customer_email,order_status,payment_plan,outstanding_balance_ngn&id=eq.${encodeURIComponent(
          cleanOrderId
        )}&limit=1`
      );
      const orderRow = orderRes.ok && Array.isArray(orderRes.data) ? orderRes.data[0] : null;
      if (!orderRow?.id) {
        res.status(404).json({ error: 'ORDER_NOT_FOUND', message: 'Order record could not be found.' });
        return;
      }

      const callerLookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, token);
      const isStaffCaller = Boolean(callerLookup.adminUser?.active && callerLookup.profile?.disabled !== true);
      if (!isStaffCaller && orderRow.user_id && callerLookup.profile?.id !== orderRow.user_id) {
        res.status(403).json({ error: 'FORBIDDEN', message: 'You can only submit payment proof for your own orders.' });
        return;
      }
      if (
        orderRow.order_status === 'CANCELLED' ||
        orderRow.order_status === 'REFUNDED' ||
        orderRow.order_status === 'REJECTED'
      ) {
        res.status(409).json({ error: 'ORDER_NOT_PAYABLE', message: 'This order can no longer accept payments.' });
        return;
      }

      const outstanding = Math.max(0, Math.round(Number(orderRow.outstanding_balance_ngn) || 0));
      if (outstanding <= 0) {
        res.status(409).json({ error: 'ORDER_ALREADY_PAID', message: 'This order is already paid in full.' });
        return;
      }
      if (roundedAmount > outstanding) {
        res.status(400).json({
          error: 'AMOUNT_EXCEEDS_BALANCE',
          message: `Payment amount (₦${roundedAmount.toLocaleString('en-NG')}) cannot exceed your remaining balance (₦${outstanding.toLocaleString('en-NG')}).`,
        });
        return;
      }
      if (orderRow.payment_plan === 'full' && roundedAmount !== outstanding) {
        res.status(400).json({
          error: 'EXACT_FULL_AMOUNT_REQUIRED',
          message: `Full-payment orders require transferring the exact remaining balance of ₦${outstanding.toLocaleString('en-NG')}.`,
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const txId = `pay_btr_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
      const receiptNumber = `BTR-${String(Date.now()).slice(-7)}-${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
      const ordNum = orderRow.order_number || orderRow.id;

      const insRes = await fetchSupabaseRest('payment_transactions', {
        method: 'POST',
        prefer: 'return=minimal',
        body: {
          id: txId,
          receipt_number: receiptNumber,
          reference: cleanRef,
          order_id: orderRow.id,
          order_number: ordNum,
          user_id: orderRow.user_id,
          customer_name: orderRow.customer_name || 'OFFNOT Customer',
          customer_email: (orderRow.customer_email || caller.email || '').toLowerCase(),
          amount_ngn: roundedAmount,
          amount_kobo: roundedAmount * 100,
          currency: 'NGN',
          method: 'bank_transfer',
          channel: 'Direct Bank Transfer',
          status: 'PENDING_VERIFICATION',
          instalment_number:
            typeof instalmentNumber === 'number' && Number.isFinite(instalmentNumber)
              ? Math.max(1, Math.min(52, Math.round(instalmentNumber)))
              : 1,
          notes: `Customer submitted manual bank transfer proof (Ref: ${cleanRef})`,
        },
      });
      if (!insRes.ok) {
        res.status(500).json({
          error: 'TRANSFER_SUBMIT_FAILED',
          message: insRes.message || 'Unable to record transfer proof.',
        });
        return;
      }

      let ordPatch = await fetchSupabaseRest(`orders?id=eq.${encodeURIComponent(orderRow.id)}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: {
          payment_status: 'AWAITING_VERIFICATION',
          payment_verification_status: 'PENDING_VERIFICATION',
          updated_at: nowIso,
        },
      });
      if (!ordPatch.ok && isSchemaCacheMissingColumnError(ordPatch, 'payment_verification_status')) {
        await fetchSupabaseRest(`orders?id=eq.${encodeURIComponent(orderRow.id)}`, {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: {
            payment_status: 'AWAITING_VERIFICATION',
            updated_at: nowIso,
          },
        });
      }

      if (orderRow.user_id) {
        await fetchSupabaseRest('notifications', {
          method: 'POST',
          prefer: 'return=minimal',
          body: {
            id: `notif_btr_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
            user_id: orderRow.user_id,
            recipient_email: (orderRow.customer_email || caller.email || '').toLowerCase(),
            type: 'PAYMENT_PENDING_VERIFICATION',
            title: 'Bank Transfer Proof Received — Pending Verification',
            message: `We received your manual transfer reference (${cleanRef}) of NGN ${roundedAmount.toLocaleString('en-NG')} for order ${ordNum}. Receipt No: ${receiptNumber}. Accounts staff will verify shortly.`,
            channel: 'in_app',
            status: 'LOGGED',
            order_id: orderRow.id,
            is_read: false,
          },
        }).catch(() => undefined);
      }

      res.status(201).json({
        ok: true,
        id: txId,
        receiptNumber,
        reference: cleanRef,
        status: 'PENDING_VERIFICATION',
      });
    } catch (err) {
      res.status(500).json({
        error: 'TRANSFER_SUBMIT_ERROR',
        message: err instanceof Error ? err.message : 'Unable to submit transfer reference.',
      });
    }
  });

  // Paystack Server-Side Verification (Authenticated)
  app.post('/api/payments/paystack/verify', async (req: Request, res: Response) => {
    try {
      let caller: VerifiedAuthUser;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (authErr) {
        const msg = authErr instanceof Error ? authErr.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }
      const pskVerifyToken = (req.headers.authorization || '').slice(7).trim();
      if (await isUserSuspendedFromToken(caller.uid, caller.email, caller.emailVerified, pskVerifyToken)) {
        res.status(403).json({
          error: 'ACCOUNT_SUSPENDED',
          message: 'Your account is currently suspended. Please contact OFFNOT ENERGY Support.',
        });
        return;
      }

      const { reference, expectedAmountNgn, orderId, instalmentNumber } = req.body ?? {};
      if (typeof reference !== 'string' || !/^[a-zA-Z0-9_-]{6,120}$/.test(reference)) {
        res.status(400).json({ error: 'INVALID_REFERENCE', message: 'Invalid transaction reference format.' });
        return;
      }
      if (typeof expectedAmountNgn !== 'number' || !Number.isFinite(expectedAmountNgn) || expectedAmountNgn <= 0) {
        res.status(400).json({ error: 'INVALID_AMOUNT', message: 'Expected NGN amount is required.' });
        return;
      }
      if (processedReferences.has(`psk:${reference}`)) {
        res.status(409).json({ error: 'DUPLICATE_TRANSACTION', message: 'This transaction reference has already been verified.' });
        return;
      }

      const secretKey = process.env.PAYSTACK_SECRET_KEY?.trim();
      if (!secretKey) {
        res.status(503).json({
          error: 'PAYSTACK_NOT_CONFIGURED',
          message: 'PAYSTACK_SECRET_KEY is not configured on the server.',
        });
        return;
      }

      const response = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${secretKey}`,
        },
      });

      const payload = (await response.json()) as {
        status?: boolean;
        message?: string;
        data?: {
          id?: number | string;
          status: string;
          amount: number;
          currency: string;
          reference: string;
          channel?: string;
          paid_at?: string;
          gateway_response?: string;
        };
      };

      if (!response.ok || !payload.status || !payload.data) {
        res.status(502).json({
          error: 'PAYSTACK_VERIFY_FAILED',
          message: payload.message || 'Paystack verification failed.',
        });
        return;
      }

      const expectedKobo = Math.round(expectedAmountNgn * 100);
      const sb = getSupabaseServerConfig();
      const safeOrderId =
        typeof orderId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(orderId.trim())
          ? orderId.trim()
          : '';

      // Cross-check initialized transaction record in Supabase if present so tampered amounts are caught
      let initiatedAmountKobo: number | null = null;
      if (sb.url && sb.secretKey) {
        const initTxProbe = await fetchSupabaseRest<Array<{ id: string; amount_kobo?: number; status?: string }>>(
          `payment_transactions?select=id,amount_kobo,status&reference=eq.${encodeURIComponent(reference)}&limit=1`
        );
        const initTx = initTxProbe.ok && Array.isArray(initTxProbe.data) ? initTxProbe.data[0] : null;
        if (initTx?.status === 'VERIFIED') {
          recordProcessedReference(`psk:${reference}`);
          res.status(409).json({
            error: 'DUPLICATE_TRANSACTION',
            message: 'This transaction reference has already been verified.',
          });
          return;
        }
        if (initTx && typeof initTx.amount_kobo === 'number' && initTx.amount_kobo > 0) {
          initiatedAmountKobo = initTx.amount_kobo;
        }
      }

      if (
        payload.data.status !== 'success' ||
        payload.data.currency !== 'NGN' ||
        payload.data.amount < expectedKobo ||
        (initiatedAmountKobo !== null && Math.abs(payload.data.amount - initiatedAmountKobo) > 100)
      ) {
        if (sb.url && sb.secretKey) {
          await fetchSupabaseRest(
            `payment_transactions?reference=eq.${encodeURIComponent(reference)}&status=neq.VERIFIED`,
            {
              method: 'PATCH',
              prefer: 'return=minimal',
              body: {
                status: 'FAILED',
                gateway_status: String(payload.data.status || 'failed'),
                paystack_transaction_id: payload.data.id ? String(payload.data.id) : null,
                raw_gateway_payload: payload.data,
                notes: `Verification rejected: status=${payload.data.status}, amountKobo=${payload.data.amount}, expectedKobo=${initiatedAmountKobo ?? expectedKobo}`,
              },
            }
          );
        }
        res.status(402).json({
          error: 'PAYMENT_NOT_CONFIRMED',
          message: `Gateway returned status "${payload.data.status}" for ${payload.data.currency} ${(payload.data.amount / 100).toLocaleString()}.`,
        });
        return;
      }

      recordProcessedReference(`psk:${reference}`);

      let supabaseProcessed = false;
      let receiptNumber: string | undefined;
      if (safeOrderId && sb.url && sb.secretKey) {
        const orderProbe = await fetchSupabaseRest<
          Array<{ id: string; user_id?: string; order_status?: string; outstanding_balance_ngn?: number }>
        >(
          `orders?select=id,user_id,order_status,outstanding_balance_ngn&id=eq.${encodeURIComponent(safeOrderId)}&limit=1`
        );
        const targetOrder = orderProbe.ok && Array.isArray(orderProbe.data) ? orderProbe.data[0] : null;
        if (targetOrder?.id) {
          const callerLookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, pskVerifyToken);
          const callerIsStaff = Boolean(callerLookup.adminUser?.active && callerLookup.profile?.disabled !== true);
          if (!callerIsStaff && targetOrder.user_id && callerLookup.profile?.id !== targetOrder.user_id) {
            res.status(403).json({ error: 'FORBIDDEN', message: 'You cannot verify payments against another customer order.' });
            return;
          }
          if (targetOrder.order_status !== 'CANCELLED' && targetOrder.order_status !== 'REFUNDED') {
            const rpcRes = await fetchSupabaseRest<{ receiptNumber?: string; idempotent?: boolean }>(
              'rpc/process_verified_paystack_payment',
              {
                method: 'POST',
                body: {
                  p_reference: payload.data.reference,
                  p_paystack_tx_id: String(payload.data.id || payload.data.reference),
                  p_order_id: safeOrderId,
                  p_amount_kobo: payload.data.amount,
                  p_channel: payload.data.channel || 'card',
                  p_gateway_payload: payload.data,
                  p_instalment_number:
                    typeof instalmentNumber === 'number' && Number.isFinite(instalmentNumber)
                      ? instalmentNumber
                      : 1,
                },
              }
            );
            if (rpcRes.ok && rpcRes.data) {
              supabaseProcessed = true;
              receiptNumber = rpcRes.data.receiptNumber;
              await Promise.allSettled([
                fetchSupabaseRest(`payment_transactions?reference=eq.${encodeURIComponent(payload.data.reference)}`, {
                  method: 'PATCH',
                  prefer: 'return=minimal',
                  body: { verified_by: 'OFFNOT ENERGY (Paystack Verified)' },
                }),
                fetchSupabaseRest(`orders?id=eq.${encodeURIComponent(safeOrderId)}`, {
                  method: 'PATCH',
                  prefer: 'return=minimal',
                  body: {
                    payment_verification_status: 'VERIFIED',
                    ...(receiptNumber ? { primary_receipt_number: receiptNumber } : {}),
                  },
                }),
              ]);
            }
          }
        }
      }

      res.json({
        verified: true,
        reference: payload.data.reference,
        amountNgn: payload.data.amount / 100,
        channel: payload.data.channel || 'card',
        paidAt: payload.data.paid_at || new Date().toISOString(),
        gatewayResponse: payload.data.gateway_response || 'Approved',
        supabaseProcessed,
        ...(receiptNumber ? { receiptNumber } : {}),
      });
    } catch (error) {
      console.error('Paystack verify error:', error instanceof Error ? error.message : 'Unexpected error');
      res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to verify Paystack transaction.' });
    }
  });



  // Automated Email & Notification Dispatch (Authenticated: own email or verified active staff)
  app.post('/api/notifications/send', async (req: Request, res: Response) => {
    try {
      let caller: VerifiedAuthUser;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (authErr) {
        const msg = authErr instanceof Error ? authErr.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }

      const { recipientEmail, subject, message } = req.body ?? {};
      if (!isValidEmail(recipientEmail) || typeof subject !== 'string' || typeof message !== 'string') {
        res.status(400).json({ error: 'INVALID_PAYLOAD', message: 'Valid recipientEmail, subject, and message are required.' });
        return;
      }

      const cleanRecipient = recipientEmail.trim();
      const idToken = (req.headers.authorization || '').slice(7).trim();
      if (await isUserSuspendedFromToken(caller.uid, caller.email, caller.emailVerified, idToken)) {
        res.status(403).json({
          error: 'ACCOUNT_SUSPENDED',
          message: 'Your account is currently suspended. Please contact OFFNOT ENERGY Support.',
        });
        return;
      }
      const callerOwnsRecipient =
        Boolean(caller.email) && caller.email.trim().toLowerCase() === cleanRecipient.toLowerCase();
      if (!callerOwnsRecipient) {
        const staffAllowed = await isAnyActiveStaffFromToken(
          caller.uid,
          caller.email,
          caller.emailVerified,
          idToken
        );
        if (!staffAllowed) {
          res.status(403).json({
            error: 'FORBIDDEN',
            message: 'Customers may only send notifications to their own account email.',
          });
          return;
        }
      }

      const safeSubject = subject.replace(/[\r\n]+/g, ' ').trim().slice(0, 160);
      const safeMessage = message.trim().slice(0, 2000);
      if (!safeSubject || !safeMessage) {
        res.status(400).json({ error: 'INVALID_PAYLOAD', message: 'Subject and message cannot be empty.' });
        return;
      }

      const htmlBody = `<div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:8px;">
        <h2 style="color:#15803d;margin-top:0;">OFFNOT ENERGY</h2>
        <p style="color:#334155;font-size:15px;line-height:1.6;">${escapeHtml(safeMessage).replace(/\n/g, '<br/>')}</p>
        <hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;"/>
        <p style="color:#64748b;font-size:12px;">Clean Energy, Stronger Tomorrow · Ibadan, Oyo State, Nigeria<br/>Customer Service: 07047053453 · offnotenergy@gmail.com</p>
      </div>`;

      const sendOutcome = await dispatchServerEmail({
        to: cleanRecipient,
        subject: safeSubject,
        html: htmlBody,
      });

      if (sendOutcome.delivered) {
        res.json({ delivered: true, status: 'SENT', provider: sendOutcome.provider });
        return;
      }

      res.json({
        delivered: false,
        status: 'LOGGED',
        note: `${sendOutcome.error || 'Email delivery unavailable.'} Notification recorded in activity log.`,
      });
    } catch (error) {
      console.error('Notification dispatch error:', error instanceof Error ? error.message : 'Unexpected error');
      res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Notification dispatch failed.' });
    }
  });

  // Mark Authenticated Customer's Notifications Read (persists to Supabase with read_at fallback)
  app.post('/api/notifications/mark-read', async (req: Request, res: Response) => {
    try {
      let caller: VerifiedAuthUser;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (authErr) {
        const msg = authErr instanceof Error ? authErr.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }

      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({
          error: 'SUPABASE_NOT_CONFIGURED',
          message: 'Database configuration is required to update notification status.',
        });
        return;
      }

      const idToken = (req.headers.authorization || '').slice(7).trim();
      const lookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken, {
        emailVerified: caller.emailVerified,
        displayName: caller.displayName,
      });
      const profileId = lookup.profile?.id;
      if (!profileId) {
        res.status(404).json({
          error: 'PROFILE_NOT_FOUND',
          message: 'Customer profile was not found.',
        });
        return;
      }

      const rawIds = Array.isArray((req.body as { ids?: unknown })?.ids)
        ? ((req.body as { ids: unknown[] }).ids)
        : [];
      const cleanIds = rawIds
        .filter((v): v is string => typeof v === 'string')
        .map((v) => v.trim())
        .filter((v) => v.length > 0 && v.length <= 128 && !/[(),]/.test(v))
        .slice(0, 200);

      const nowIso = new Date().toISOString();
      const encUserId = encodeURIComponent(profileId);
      const queryPath =
        cleanIds.length > 0
          ? `notifications?user_id=eq.${encUserId}&id=in.(${cleanIds.map((id) => encodeURIComponent(id)).join(',')})`
          : `notifications?user_id=eq.${encUserId}&is_read=eq.false`;

      let patchRes = await fetchSupabaseRest(queryPath, {
        method: 'PATCH',
        prefer: 'return=minimal',
        useSecret: true,
        body: { is_read: true, read_at: nowIso },
      });

      if (!patchRes.ok && isSchemaCacheMissingColumnError(patchRes, 'read_at')) {
        patchRes = await fetchSupabaseRest(queryPath, {
          method: 'PATCH',
          prefer: 'return=minimal',
          useSecret: true,
          body: { is_read: true },
        });
      }

      if (!patchRes.ok) {
        console.error('[notifications/mark-read] Update failed:', patchRes.code, patchRes.message);
        res.status(500).json({
          error: 'MARK_READ_FAILED',
          message: 'Unable to save notification read status right now.',
        });
        return;
      }

      res.json({
        ok: true,
        updatedIds: cleanIds,
        readAt: nowIso,
      });
    } catch (error) {
      console.error(
        'Notification mark-read error:',
        error instanceof Error ? error.message : 'Unexpected error'
      );
      res.status(500).json({
        error: 'INTERNAL_ERROR',
        message: 'Unable to update notification status right now.',
      });
    }
  });

  // Automated Customer WhatsApp Welcome Dispatch (Customer Onboarding + Super Admin Test)
  app.post('/api/notifications/whatsapp-welcome', async (req: Request, res: Response) => {
    try {
      let verifiedUser: VerifiedAuthUser;
      let idToken = '';
      try {
        verifiedUser = await verifyCallerFromRequest(req);
        idToken = (req.headers.authorization || '').slice(7).trim();
      } catch (err) {
        res.status(401).json({
          error: 'UNAUTHORIZED',
          message: err instanceof Error ? err.message.replace(/^UNAUTHORIZED:/, '') : 'Invalid authentication token.',
        });
        return;
      }

      const { phone, customerName, displayName, isTest, overrideConfig } = req.body ?? {};
      const isSuperAdminTest = Boolean(isTest || overrideConfig);
      if (isSuperAdminTest) {
        try {
          const staff = await verifyAuthorizedStaffFromRequest(req);
          if (staff.role !== 'super_admin') {
            res.status(403).json({
              error: 'FORBIDDEN',
              message: 'Only the Super Admin can run WhatsApp automation test sends.',
            });
            return;
          }
        } catch (staffErr) {
          const msg = staffErr instanceof Error ? staffErr.message : 'Forbidden';
          res.status(msg.startsWith('UNAUTHORIZED:') ? 401 : 403).json({
            error: 'FORBIDDEN',
            message: msg.replace(/^(UNAUTHORIZED|FORBIDDEN):/, ''),
          });
          return;
        }
      } else if (await isUserSuspendedFromToken(verifiedUser.uid, verifiedUser.email, verifiedUser.emailVerified, idToken)) {
        res.status(403).json({
          error: 'ACCOUNT_SUSPENDED',
          message: 'Your account is currently suspended. Please contact OFFNOT ENERGY Support.',
        });
        return;
      }

      const rawPhone = typeof phone === 'string' ? phone.trim() : '';
      const normalizedPhone = normalizeWhatsAppPhone(rawPhone);
      if (normalizedPhone.length < 10 || normalizedPhone.length > 15) {
        res.status(400).json({
          error: 'INVALID_PHONE',
          message: 'A valid WhatsApp phone number (10–15 digits) is required.',
        });
        return;
      }

      const recipientNameRaw =
        typeof customerName === 'string' && customerName.trim()
          ? customerName.trim()
          : typeof displayName === 'string' && displayName.trim()
            ? displayName.trim()
            : verifiedUser.email.split('@')[0] || 'OFFNOT Customer';
      const recipientName = recipientNameRaw.slice(0, 120);

      const storedConfig = await readStoreWhatsAppSettings(idToken);
      const ov =
        isSuperAdminTest && overrideConfig && typeof overrideConfig === 'object'
          ? (overrideConfig as Partial<WhatsAppStoreConfig>)
          : {};

      const envWaProvider = process.env.WHATSAPP_PROVIDER?.trim();
      const provider: WhatsAppStoreConfig['whatsAppProvider'] =
        ov.whatsAppProvider === 'termii' || ov.whatsAppProvider === 'webhook'
          ? ov.whatsAppProvider
          : ov.whatsAppProvider === 'meta_cloud'
            ? 'meta_cloud'
            : envWaProvider === 'termii' || envWaProvider === 'webhook' || envWaProvider === 'meta_cloud'
              ? envWaProvider
              : storedConfig.whatsAppProvider;
      const autoEnabled =
        typeof ov.autoWhatsAppWelcome === 'boolean'
          ? ov.autoWhatsAppWelcome
          : storedConfig.autoWhatsAppWelcome;
      const phoneNumberId =
        typeof ov.whatsAppPhoneNumberId === 'string' && ov.whatsAppPhoneNumberId.trim()
          ? ov.whatsAppPhoneNumberId.trim()
          : storedConfig.whatsAppPhoneNumberId ||
            process.env.WHATSAPP_PHONE?.trim() ||
            process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() ||
            '';
      const senderId =
        typeof ov.whatsAppSenderId === 'string' && ov.whatsAppSenderId.trim()
          ? ov.whatsAppSenderId.trim()
          : storedConfig.whatsAppSenderId || 'OFFNOT ENERGY';
      const template =
        typeof ov.whatsAppWelcomeTemplate === 'string' && ov.whatsAppWelcomeTemplate.trim()
          ? ov.whatsAppWelcomeTemplate.trim()
          : storedConfig.whatsAppWelcomeTemplate;

      const renderedMessage = template
        .replace(/\{\{\s*name\s*\}\}/gi, recipientName)
        .replace(/\{\{\s*phone\s*\}\}/gi, rawPhone || normalizedPhone)
        .slice(0, 1500);

      if (!isTest && !autoEnabled) {
        res.json({
          delivered: false,
          status: 'LOGGED',
          message: renderedMessage,
          note: 'Automated WhatsApp welcome is turned off in Super Admin settings.',
        });
        return;
      }

      if (provider === 'meta_cloud') {
        const metaToken = process.env.WHATSAPP_PROVIDER_TOKEN?.trim();
        if (!metaToken || !phoneNumberId) {
          res.json({
            delivered: false,
            status: 'LOGGED',
            message: renderedMessage,
            note: 'Meta Cloud credentials (WHATSAPP_PROVIDER_TOKEN and Phone Number ID) are not configured yet; welcome recorded in activity log.',
          });
          return;
        }
        const metaRes = await fetch(
          `https://graph.facebook.com/v19.0/${encodeURIComponent(phoneNumberId)}/messages`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${metaToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              messaging_product: 'whatsapp',
              to: normalizedPhone,
              type: 'text',
              text: { body: renderedMessage },
            }),
          }
        );
        if (!metaRes.ok) {
          res.json({
            delivered: false,
            status: 'LOGGED',
            message: renderedMessage,
            note: `Meta Cloud API returned HTTP ${metaRes.status}.`,
          });
          return;
        }
        res.json({ delivered: true, status: 'SENT', message: renderedMessage });
        return;
      }

      if (provider === 'termii') {
        const termiiKey = process.env.TERMII_API_KEY?.trim();
        if (!termiiKey) {
          res.json({
            delivered: false,
            status: 'LOGGED',
            message: renderedMessage,
            note: 'TERMII_API_KEY is not configured in environment secrets; welcome recorded in activity log.',
          });
          return;
        }
        const termiiRes = await fetch('https://api.ng.termii.com/api/sms/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            to: normalizedPhone,
            from: senderId.slice(0, 20) || 'OFFNOT',
            sms: renderedMessage,
            type: 'plain',
            channel: 'whatsapp',
            api_key: termiiKey,
          }),
        });
        if (!termiiRes.ok) {
          res.json({
            delivered: false,
            status: 'LOGGED',
            message: renderedMessage,
            note: `Termii API returned HTTP ${termiiRes.status}.`,
          });
          return;
        }
        res.json({ delivered: true, status: 'SENT', message: renderedMessage });
        return;
      }

      // Webhook provider
      const webhookUrl = process.env.WHATSAPP_WEBHOOK_URL?.trim();
      if (!webhookUrl) {
        res.json({
          delivered: false,
          status: 'LOGGED',
          message: renderedMessage,
          note: 'WHATSAPP_WEBHOOK_URL is not configured in environment secrets; welcome recorded in activity log.',
        });
        return;
      }
      if (!isSafePublicHttpsUrl(webhookUrl)) {
        res.status(400).json({
          error: 'UNSAFE_WEBHOOK_URL',
          message: 'WHATSAPP_WEBHOOK_URL must be a public HTTPS endpoint.',
        });
        return;
      }
      const webhookSecret = process.env.WHATSAPP_WEBHOOK_SECRET?.trim();
      const hookRes = await fetch(webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(webhookSecret ? { 'X-Offnot-Webhook-Secret': webhookSecret } : {}),
        },
        body: JSON.stringify({
          event: 'customer_whatsapp_welcome',
          phone: normalizedPhone,
          customerName: recipientName,
          senderId,
          message: renderedMessage,
          isTest: Boolean(isTest),
        }),
      });
      if (!hookRes.ok) {
        res.json({
          delivered: false,
          status: 'LOGGED',
          message: renderedMessage,
          note: `WhatsApp webhook returned HTTP ${hookRes.status}.`,
        });
        return;
      }
      res.json({ delivered: true, status: 'SENT', message: renderedMessage });
    } catch (error) {
      console.error('WhatsApp welcome error:', error instanceof Error ? error.message : 'Unexpected error');
      res.status(500).json({
        error: 'INTERNAL_ERROR',
        message: 'WhatsApp welcome dispatch encountered an unexpected error.',
      });
    }
  });

  // Authenticated Bulk Customer Broadcast (Happy New Month & New Product Announcements)
  app.post('/api/notifications/broadcast', async (req: Request, res: Response) => {
    try {
      try {
        await verifyAuthorizedStaffFromRequest(req);
      } catch (authErr) {
        const msg = authErr instanceof Error ? authErr.message : 'Unauthorized';
        if (msg.startsWith('FORBIDDEN:')) {
          res.status(403).json({ error: 'FORBIDDEN', message: msg.replace(/^FORBIDDEN:/, '') });
          return;
        }
        res.status(401).json({
          error: 'UNAUTHORIZED',
          message: msg.replace(/^UNAUTHORIZED:/, ''),
        });
        return;
      }

      const { subject, message, campaignType, recipients } = req.body ?? {};
      if (typeof subject !== 'string' || !subject.trim() || subject.trim().length > 160) {
        res.status(400).json({ error: 'INVALID_SUBJECT', message: 'Subject (1–160 chars) is required.' });
        return;
      }
      if (typeof message !== 'string' || !message.trim() || message.trim().length > 4000) {
        res.status(400).json({ error: 'INVALID_MESSAGE', message: 'Message body (1–4000 chars) is required.' });
        return;
      }
      const allowedTypes = ['happy_new_month', 'new_product', 'announcement'];
      const safeType =
        typeof campaignType === 'string' && allowedTypes.includes(campaignType)
          ? campaignType
          : 'announcement';

      if (!Array.isArray(recipients) || recipients.length === 0) {
        res.status(400).json({ error: 'NO_RECIPIENTS', message: 'At least one customer email recipient is required.' });
        return;
      }

      const seenEmails = new Set<string>();
      const validRecipients: { email: string; name: string }[] = [];
      for (const item of recipients.slice(0, 2000)) {
        if (!item || typeof item !== 'object') continue;
        const rawEmail = (item as { email?: unknown }).email;
        const rawName = (item as { name?: unknown }).name;
        if (isValidEmail(rawEmail)) {
          const normalized = rawEmail.trim().toLowerCase();
          if (isOfficialStaffEmail(normalized)) continue;
          if (!seenEmails.has(normalized)) {
            seenEmails.add(normalized);
            validRecipients.push({
              email: rawEmail.trim(),
              name: typeof rawName === 'string' && rawName.trim() ? rawName.trim().slice(0, 120) : 'Valued Customer',
            });
          }
        }
      }

      if (validRecipients.length === 0) {
        res.status(400).json({ error: 'NO_VALID_EMAILS', message: 'No valid customer email addresses were provided.' });
        return;
      }

      // Strictly filter promotional broadcasts to opted-in customers only
      const optedInEmails = new Set<string>();
      let profileSchemaSupportsOptIn = true;
      for (let i = 0; i < validRecipients.length; i += 50) {
        const chunk = validRecipients.slice(i, i + 50);
        const inList = chunk.map((r) => `"${r.email.toLowerCase().replace(/"/g, '')}"`).join(',');
        const optRes = await fetchSupabaseRest<
          Array<{ email?: string; marketing_opt_in?: boolean; marketing_unsubscribed_at?: string | null }>
        >(
          `profiles?select=email,marketing_opt_in,marketing_unsubscribed_at&email=in.(${encodeURIComponent(inList)})`
        );
        if (!optRes.ok) {
          if (String(optRes.message || '').toLowerCase().includes('marketing_opt_in')) {
            profileSchemaSupportsOptIn = false;
            break;
          }
          continue;
        }
        for (const row of Array.isArray(optRes.data) ? optRes.data : []) {
          const e = String(row.email || '').trim().toLowerCase();
          if (e && row.marketing_opt_in === true && !row.marketing_unsubscribed_at) {
            optedInEmails.add(e);
          }
        }
      }

      const eligibleRecipients = profileSchemaSupportsOptIn
        ? validRecipients.filter((r) => optedInEmails.has(r.email.toLowerCase()))
        : [];
      const skippedNotOptedInCount = validRecipients.length - eligibleRecipients.length;

      if (eligibleRecipients.length === 0) {
        res.json({
          ok: true,
          emailConfigured: isServerEmailConfigured(),
          sentCount: 0,
          failedCount: 0,
          skippedNotOptedInCount,
          totalRecipients: 0,
          note: profileSchemaSupportsOptIn
            ? 'No recipients in this list have opted in to promotional emails.'
            : 'Marketing opt-in column is not yet present on profiles; run migration 202612220001_marketing_opt_in_and_age_confirmation.sql before sending promotional broadcasts.',
        });
        return;
      }

      if (!isServerEmailConfigured()) {
        res.json({
          ok: true,
          emailConfigured: false,
          sentCount: 0,
          failedCount: 0,
          skippedNotOptedInCount,
          totalRecipients: eligibleRecipients.length,
          note: 'Outbound email is not configured yet (set RESEND_API_KEY or GMAIL_USER + GMAIL_APP_PASSWORD); in-app notifications have been logged for customers.',
        });
        return;
      }

      const safeSubject = subject.replace(/[\r\n]+/g, ' ').trim().slice(0, 160);
      const badgeLabel =
        safeType === 'happy_new_month'
          ? 'HAPPY NEW MONTH'
          : safeType === 'new_product'
            ? 'NEW SOLAR ARRIVAL'
            : 'CUSTOMER ANNOUNCEMENT';

      const buildEmailHtml = (recipient: { email: string; name: string }, unsubscribeUrl: string) =>
        `<div style="font-family:sans-serif;max-width:620px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;background:#ffffff;">
          <div style="display:inline-block;padding:4px 10px;border-radius:6px;background:#ecfdf5;color:#15803d;font-size:11px;font-weight:700;letter-spacing:0.06em;margin-bottom:12px;">${badgeLabel}</div>
          <h2 style="color:#0f172a;margin:0 0 12px 0;">OFFNOT ENERGY</h2>
          <p style="color:#334155;font-size:14px;margin:0 0 12px 0;">Dear ${escapeHtml(recipient.name)},</p>
          <p style="color:#334155;font-size:15px;line-height:1.65;margin:0 0 16px 0;">${escapeHtml(message.trim()).replace(/\n/g, '<br/>')}</p>
          <hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;"/>
          <p style="color:#64748b;font-size:12px;margin:0;">Clean Energy, Stronger Tomorrow · Dugbe &amp; Dalute Branches, Ibadan, Oyo State<br/>Customer Service: 07047053453 · offnotenergy@gmail.com</p>
          <p style="color:#64748b;font-size:11px;margin:10px 0 0 0;">You received this message because you opted in to OFFNOT ENERGY promotional updates. <a href="${escapeHtml(unsubscribeUrl)}" style="color:#047857;text-decoration:underline;">Unsubscribe</a>.</p>
        </div>`;

      let sentCount = 0;
      let failedCount = 0;
      let lastProviderError = '';

      for (let j = 0; j < eligibleRecipients.length; j += 5) {
        const mini = eligibleRecipients.slice(j, j + 5);
        const results = await Promise.all(
          mini.map((recipient) => {
            const unsubUrl = buildMarketingUnsubscribeUrl(recipient.email, req);
            return dispatchServerEmail({
              to: recipient.email,
              subject: safeSubject,
              listUnsubscribeUrl: unsubUrl,
              html: buildEmailHtml(recipient, unsubUrl),
            });
          })
        );
        for (const r of results) {
          if (r.delivered) {
            sentCount += 1;
          } else {
            failedCount += 1;
            if (r.error) lastProviderError = r.error;
          }
        }
      }

      res.json({
        ok: true,
        emailConfigured: true,
        sentCount,
        failedCount,
        skippedNotOptedInCount,
        totalRecipients: eligibleRecipients.length,
        ...(lastProviderError ? { note: lastProviderError } : {}),
      });
    } catch (error) {
      console.error('Broadcast dispatch error:', error instanceof Error ? error.message : 'Unexpected error');
      res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Bulk broadcast failed.' });
    }
  });

  app.get('/manifest.webmanifest', (_req: Request, res: Response) => {
    res
      .type('application/manifest+json; charset=utf-8')
      .setHeader('Cache-Control', 'no-cache, no-store, must-revalidate')
      .json({
        name: 'OFFNOT ENERGY — Solar & Inverter Solutions',
        short_name: 'OFFNOT ENERGY',
        description: 'Solar inverters, lithium batteries, solar panels & flexible instalment plans across Nigeria.',
        start_url: '/',
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#065f46',
        icons: [
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: '/pwa-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      });
  });

  if (isProduction) {
    const distDir = path.resolve(__dirname, 'dist');
    app.get('/', async (req: Request, res: Response) => {
      const baseHtml = renderProductionHtmlWithConfig(distDir, req);
      if (!baseHtml) {
        res.status(404).send('Build output not found.');
        return;
      }
      const html = await applyDynamicSocialMetaIfRequested(baseHtml, req);
      res.type('html').setHeader('Cache-Control', 'no-store').send(html);
    });
    if (fs.existsSync(distDir)) {
      app.use(
        express.static(distDir, {
          dotfiles: 'deny',
          etag: true,
          index: false,
          setHeaders: (res, filePath) => {
            if (filePath.includes(`${path.sep}assets${path.sep}`)) {
              res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            }
          },
        })
      );
    }
    app.get('*', async (req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API_NOT_FOUND' });
        return;
      }
      if (
        req.path.startsWith('/assets/') ||
        /\.(?:js|mjs|css|map|png|jpg|jpeg|webp|svg|ico|woff2?|ttf|json|webmanifest|txt|xml)$/i.test(
          req.path
        )
      ) {
        res.status(404).end();
        return;
      }
      const baseHtml = renderProductionHtmlWithConfig(distDir, req);
      if (!baseHtml) {
        res.status(404).send('Build output not found.');
        return;
      }
      const html = await applyDynamicSocialMetaIfRequested(baseHtml, req);
      res.type('html').setHeader('Cache-Control', 'no-store').send(html);
    });
  }

  return app;
}

async function startStandaloneServer() {
  const app = createApp();

  if (!isProduction) {
    const vitePkg = 'vite';
    const { createServer: createViteServer } = await import(/* @vite-ignore */ vitePkg);
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.get('/@vite-plugin-pwa/pwa-entry-point-loaded', (_req: Request, res: Response) => {
      res
        .type('application/javascript')
        .setHeader('Cache-Control', 'no-store')
        .send('export default function registerDevSW() {}\n');
    });
    app.get('/dev-sw.js', (_req: Request, res: Response) => {
      res
        .type('application/javascript')
        .setHeader('Cache-Control', 'no-store')
        .send(
          `self.addEventListener('install', () => self.skipWaiting());\n` +
            `self.addEventListener('activate', (event) => {\n` +
            `  event.waitUntil(\n` +
            `    caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))))\n` +
            `      .then(() => self.registration.unregister())\n` +
            `  );\n` +
            `});\n`
        );
    });
    app.get('/@vite/client', async (_req: Request, res: Response, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (result?.code) {
          const safeClientCode = result.code.replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* Vite HMR WebSocket disabled in hosted preview */'
          );
          res.type('application/javascript').send(safeClientCode);
          return;
        }
      } catch {
        // Fallback to Vite middleware if transform fails
      }
      next();
    });
    app.get('/', async (req: Request, res: Response, next) => {
      if (!isSocialCatalogPreviewRequest(req)) {
        next();
        return;
      }
      try {
        const indexPath = path.resolve(__dirname, 'index.html');
        const rawHtml = fs.readFileSync(indexPath, 'utf8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawHtml);
        const withSocialMeta = await applyDynamicSocialMetaIfRequested(transformed, req);
        res.type('html').setHeader('Cache-Control', 'no-store').send(withSocialMeta);
      } catch {
        next();
      }
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`OFFNOT ENERGY server listening on http://0.0.0.0:${PORT}`);
  });
}

if (!process.env.VERCEL) {
  startStandaloneServer().catch((err) => {
    console.error(
      'Failed to start OFFNOT ENERGY server:',
      err instanceof Error ? err.message : 'Unexpected error'
    );
    process.exit(1);
  });
}
