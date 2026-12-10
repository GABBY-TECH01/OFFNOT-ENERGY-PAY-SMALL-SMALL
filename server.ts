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
  validatePricingConfigInput,
  type InstalmentFrequency,
} from './src/shared/instalmentPricing';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);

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

interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

let firebaseConfig: FirebaseAppletConfig = {};
try {
  const rawCfg = fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8');
  firebaseConfig = JSON.parse(rawCfg) as FirebaseAppletConfig;
} catch {
  firebaseConfig = {};
}

const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID?.trim() || firebaseConfig.projectId || '';
const FIRESTORE_DATABASE_ID =
  process.env.FIRESTORE_DATABASE_ID?.trim() || firebaseConfig.firestoreDatabaseId || '(default)';

let cachedCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  if (cachedCerts && Date.now() < cachedCerts.expiresAt) {
    return cachedCerts.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error('Failed to fetch Firebase public certificates.');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  const certs = (await resp.json()) as Record<string, string>;
  cachedCerts = { certs, expiresAt: Date.now() + maxAgeSec * 1000 };
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as T;
}

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName?: string;
  provider?: 'supabase' | 'firebase';
  userMetadata?: Record<string, unknown>;
}

interface SupabaseServerConfig {
  url: string;
  publishableKey: string;
  secretKey: string;
  secretFormat: 'sb_secret' | 'service_role' | 'missing';
}

function isSafeBrowserSupabaseKeyServer(rawKey: string): boolean {
  const key = rawKey.trim();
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

function getSupabaseServerConfig(): SupabaseServerConfig {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const rawPub = (
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    ''
  ).trim();
  const publishableKey = isSafeBrowserSupabaseKeyServer(rawPub) ? rawPub : '';
  const modernSecret = (process.env.SUPABASE_SECRET_KEY || '').trim();
  const legacySecret = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const secretKey = modernSecret || legacySecret;
  const secretFormat: SupabaseServerConfig['secretFormat'] = modernSecret
    ? 'sb_secret'
    : legacySecret
      ? 'service_role'
      : 'missing';

  return { url, publishableKey, secretKey, secretFormat };
}

function getCanonicalSiteUrl(req?: Request): string {
  const candidates = [
    process.env.PUBLIC_SITE_URL,
    process.env.VITE_PUBLIC_SITE_URL,
    process.env.APP_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
    process.env.VERCEL_URL,
  ];
  for (const raw of candidates) {
    const val = (raw || '').trim();
    if (!val) continue;
    const normalized = /^https?:\/\//i.test(val) ? val : `https://${val}`;
    try {
      const parsed = new URL(normalized);
      const host = parsed.hostname.toLowerCase();
      if (isProduction && (host === 'localhost' || host === '127.0.0.1')) continue;
      if (parsed.protocol === 'https:' || (!isProduction && parsed.protocol === 'http:')) {
        return parsed.origin;
      }
    } catch {
      // skip invalid URL
    }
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
      if (!isProduction || (hostName !== 'localhost' && hostName !== '127.0.0.1')) {
        return `${forwardedProto}://${forwardedHost}`;
      }
    }
  }
  return '';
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
  const rawPaystackPublic = (process.env.VITE_PAYSTACK_PUBLIC_KEY || '').trim();
  const paystackPublicKey =
    rawPaystackPublic && !rawPaystackPublic.startsWith('sk_') ? rawPaystackPublic : '';
  const rawFlutterwavePublic = (process.env.VITE_FLUTTERWAVE_PUBLIC_KEY || '').trim();
  const flutterwavePublicKey =
    rawFlutterwavePublic && !rawFlutterwavePublic.includes('FLWSECK')
      ? rawFlutterwavePublic
      : '';
  const googleMapsApiKey = (process.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
  const publicSiteUrl = getCanonicalSiteUrl(req);

  return {
    supabaseUrl: safeUrl,
    supabasePublishableKey: sb.publishableKey,
    paystackPublicKey,
    flutterwavePublicKey,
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

async function verifySupabaseAccessToken(accessToken: string): Promise<VerifiedFirebaseUser> {
  const sb = getSupabaseServerConfig();
  const apiKey = sb.publishableKey || sb.secretKey;
  if (!sb.url || !apiKey) {
    throw new Error('Supabase server environment variables are not configured.');
  }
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
  if (!resp.ok) {
    throw new Error('Invalid or expired Supabase session token.');
  }
  const userJson = (await resp.json()) as {
    id?: string;
    email?: string;
    email_confirmed_at?: string | null;
    confirmed_at?: string | null;
    user_metadata?: Record<string, unknown>;
  };
  if (!userJson.id) {
    throw new Error('Supabase token did not return a user ID.');
  }
  return {
    uid: userJson.id,
    email: typeof userJson.email === 'string' ? userJson.email : '',
    emailVerified: Boolean(userJson.email_confirmed_at || userJson.confirmed_at),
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

async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser> {
  if (!FIREBASE_PROJECT_ID) {
    throw new Error('Firebase projectId is not configured on the server.');
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed Firebase ID token.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new Error('Invalid Firebase ID token algorithm or key ID.');
  }

  const certs = await getFirebasePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error('Signing certificate not found for token.');
  }

  const normalizedSig = sigB64.replace(/-/g, '+').replace(/_/g, '/');
  const sigPad = (4 - (normalizedSig.length % 4)) % 4;
  const signature = Buffer.from(normalizedSig + '='.repeat(sigPad), 'base64');

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  if (!verifier.verify(certPem, signature)) {
    throw new Error('Invalid Firebase ID token signature.');
  }

  const payload = decodeBase64UrlJson<{
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
  }>(payloadB64);

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== FIREBASE_PROJECT_ID) {
    throw new Error('Token audience mismatch.');
  }
  if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
    throw new Error('Token issuer mismatch.');
  }
  if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128) {
    throw new Error('Invalid token subject.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Firebase ID token has expired.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Token issued-at timestamp is invalid.');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : '',
    emailVerified: Boolean(payload.email_verified),
    displayName: typeof payload.name === 'string' ? payload.name.trim().slice(0, 120) : undefined,
    provider: 'firebase',
  };
}

async function verifyCallerFromRequest(req: Request): Promise<VerifiedFirebaseUser> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    throw new Error('UNAUTHORIZED:Missing Bearer authentication token.');
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    throw new Error('UNAUTHORIZED:Empty authentication token.');
  }

  // Detect Supabase JWT vs Firebase RS256 ID token cleanly
  const sb = getSupabaseServerConfig();
  let isLikelySupabase = false;
  try {
    const firstPart = idToken.split('.')[0];
    const header = firstPart ? decodeBase64UrlJson<{ alg?: string }>(firstPart) : {};
    const payloadPart = idToken.split('.')[1];
    const payload = payloadPart ? decodeBase64UrlJson<{ iss?: string }>(payloadPart) : {};
    if (
      (payload.iss && sb.url && payload.iss.startsWith(sb.url)) ||
      (header.alg && header.alg !== 'RS256')
    ) {
      isLikelySupabase = true;
    }
  } catch {
    // ignore decode hint
  }

  if (isLikelySupabase && sb.url) {
    try {
      return await verifySupabaseAccessToken(idToken);
    } catch (sbErr) {
      throw new Error(
        `UNAUTHORIZED:${sbErr instanceof Error ? sbErr.message : 'Invalid Supabase authentication token.'}`
      );
    }
  }

  try {
    return await verifyFirebaseIdToken(idToken);
  } catch (fbErr) {
    if (sb.url) {
      try {
        return await verifySupabaseAccessToken(idToken);
      } catch {
        // throw original message below
      }
    }
    throw new Error(
      `UNAUTHORIZED:${fbErr instanceof Error ? fbErr.message : 'Invalid authentication token.'}`
    );
  }
}

interface SupabaseLookupProfile {
  id: string;
  auth_user_id?: string | null;
  email?: string;
  disabled?: boolean;
  display_name?: string;
  phone?: string;
  account_type?: string;
  installer_network_joined?: boolean;
  default_address?: string;
  default_city?: string;
  default_state?: string;
  suspended_at?: string | null;
  suspended_reason?: string | null;
}

const PROFILE_LOOKUP_COLUMNS =
  'id,auth_user_id,email,disabled,display_name,phone,account_type,installer_network_joined,default_address,default_city,default_state,suspended_at,suspended_reason';

async function lookupSupabaseStaffAndProfile(
  authUserId: string,
  email: string,
  idToken: string
): Promise<{
  schemaReady: boolean;
  profile: SupabaseLookupProfile | null;
  adminUser: { role: string; active: boolean; branch?: string; display_name?: string; email?: string } | null;
}> {
  const [profileRes, adminByEmailRes] = await Promise.all([
    fetchSupabaseRest<Array<SupabaseLookupProfile>>(
      `profiles?select=${PROFILE_LOOKUP_COLUMNS}&auth_user_id=eq.${encodeURIComponent(authUserId)}&limit=1`,
      { bearerToken: idToken, timeoutMs: 4500 }
    ),
    email
      ? fetchSupabaseRest<Array<{ role: string; active: boolean; branch?: string; display_name?: string; email?: string }>>(
          `admin_users?select=role,active,branch,display_name,email&email=ilike.${encodeURIComponent(email)}&limit=1`,
          { bearerToken: idToken, timeoutMs: 4500 }
        )
      : Promise.resolve({ ok: true, status: 200, data: null }),
  ]);

  if (!profileRes.ok && (profileRes.code === 'PGRST205' || profileRes.status === 404)) {
    return { schemaReady: false, profile: null, adminUser: null };
  }

  let profile = Array.isArray(profileRes.data) && profileRes.data[0] ? profileRes.data[0] : null;
  if (!profile && email) {
    const byEmail = await fetchSupabaseRest<Array<SupabaseLookupProfile>>(
      `profiles?select=${PROFILE_LOOKUP_COLUMNS}&email=ilike.${encodeURIComponent(email)}&limit=1`,
      {
        bearerToken: idToken,
        timeoutMs: 4500,
      }
    );
    if (byEmail.ok && Array.isArray(byEmail.data) && byEmail.data[0]) {
      profile = byEmail.data[0];
    }
  }

  let adminUser =
    adminByEmailRes.ok && Array.isArray(adminByEmailRes.data) && adminByEmailRes.data[0]
      ? adminByEmailRes.data[0]
      : null;

  if (!adminUser && profile?.id) {
    const adminRes = await fetchSupabaseRest<
      Array<{ role: string; active: boolean; branch?: string; display_name?: string; email?: string }>
    >(
      `admin_users?select=role,active,branch,display_name,email&profile_id=eq.${encodeURIComponent(profile.id)}&limit=1`,
      { bearerToken: idToken, timeoutMs: 4500 }
    );
    if (adminRes.ok && Array.isArray(adminRes.data) && adminRes.data[0]) {
      adminUser = adminRes.data[0];
    }
  }

  return { schemaReady: true, profile, adminUser };
}

async function verifyAuthorizedStaffFromRequest(
  req: Request
): Promise<{ uid: string; email: string; role: string }> {
  const verifiedUser = await verifyCallerFromRequest(req);
  const idToken = (req.headers.authorization || '').slice(7).trim();

  if (
    verifiedUser.email.toLowerCase() === 'francisgabriel932@gmail.com' &&
    verifiedUser.emailVerified
  ) {
    return { uid: verifiedUser.uid, email: verifiedUser.email, role: 'super_admin' };
  }

  if (verifiedUser.provider === 'supabase') {
    const { adminUser, profile } = await lookupSupabaseStaffAndProfile(
      verifiedUser.uid,
      verifiedUser.email,
      idToken
    );
    const isActive = Boolean(adminUser?.active && profile?.disabled !== true);
    const role = adminUser?.role || '';
    if (!isActive || !['super_admin', 'ceo', 'managing_director', 'manager'].includes(role)) {
      throw new Error('FORBIDDEN:Insufficient role permissions for bulk customer broadcasts.');
    }
    return { uid: verifiedUser.uid, email: verifiedUser.email, role };
  }

  // Verify active management/super_admin role directly from Firestore REST API using caller's token
  const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    FIREBASE_PROJECT_ID
  )}/databases/${encodeURIComponent(FIRESTORE_DATABASE_ID)}/documents/staff/${encodeURIComponent(
    verifiedUser.uid
  )}`;
  const staffRes = await fetch(docUrl, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!staffRes.ok) {
    throw new Error('FORBIDDEN:Authorized management or Super Admin account required.');
  }
  const staffDoc = (await staffRes.json()) as {
    fields?: {
      active?: { booleanValue?: boolean };
      role?: { stringValue?: string };
    };
  };
  const isActive = staffDoc.fields?.active?.booleanValue === true;
  const role = staffDoc.fields?.role?.stringValue || '';
  if (!isActive || !['super_admin', 'ceo', 'managing_director', 'manager'].includes(role)) {
    throw new Error('FORBIDDEN:Insufficient role permissions for bulk customer broadcasts.');
  }

  return { uid: verifiedUser.uid, email: verifiedUser.email, role };
}

async function isAnyActiveStaffFromToken(
  uid: string,
  email: string,
  emailVerified: boolean,
  idToken: string,
  provider?: 'supabase' | 'firebase'
): Promise<boolean> {
  if (email.toLowerCase() === 'francisgabriel932@gmail.com' && emailVerified) {
    return true;
  }
  if (provider === 'supabase') {
    try {
      const { adminUser, profile } = await lookupSupabaseStaffAndProfile(uid, email, idToken);
      return Boolean(adminUser?.active && profile?.disabled !== true);
    } catch {
      return false;
    }
  }
  if (!FIREBASE_PROJECT_ID) return false;
  try {
    const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FIREBASE_PROJECT_ID
    )}/databases/${encodeURIComponent(FIRESTORE_DATABASE_ID)}/documents/staff/${encodeURIComponent(uid)}`;
    const staffRes = await fetch(docUrl, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!staffRes.ok) return false;
    const staffDoc = (await staffRes.json()) as {
      fields?: { active?: { booleanValue?: boolean } };
    };
    return staffDoc.fields?.active?.booleanValue === true;
  } catch {
    return false;
  }
}

async function isUserSuspendedFromToken(
  uid: string,
  email: string,
  emailVerified: boolean,
  idToken: string,
  provider?: 'supabase' | 'firebase'
): Promise<boolean> {
  if (email.toLowerCase() === 'francisgabriel932@gmail.com' && emailVerified) {
    return false;
  }
  if (provider === 'supabase') {
    try {
      const { profile } = await lookupSupabaseStaffAndProfile(uid, email, idToken);
      return profile?.disabled === true;
    } catch {
      return false;
    }
  }
  if (!FIREBASE_PROJECT_ID || !idToken) return false;
  try {
    const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FIREBASE_PROJECT_ID
    )}/databases/${encodeURIComponent(FIRESTORE_DATABASE_ID)}/documents/users/${encodeURIComponent(uid)}`;
    const userRes = await fetch(docUrl, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!userRes.ok) return false;
    const userDoc = (await userRes.json()) as {
      fields?: { disabled?: { booleanValue?: boolean } };
    };
    return userDoc.fields?.disabled?.booleanValue === true;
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
  if (!FIREBASE_PROJECT_ID) return defaults;
  try {
    const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FIREBASE_PROJECT_ID
    )}/databases/${encodeURIComponent(
      FIRESTORE_DATABASE_ID
    )}/documents/settings/storeConfig`;
    const res = await fetch(docUrl, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!res.ok) return defaults;
    const docJson = (await res.json()) as {
      fields?: Record<string, { booleanValue?: boolean; stringValue?: string }>;
    };
    const f = docJson.fields || {};
    const providerRaw = f.whatsAppProvider?.stringValue;
    const whatsAppProvider =
      providerRaw === 'termii' || providerRaw === 'webhook' ? providerRaw : 'meta_cloud';
    return {
      autoWhatsAppWelcome: f.autoWhatsAppWelcome?.booleanValue !== false,
      whatsAppProvider,
      whatsAppPhoneNumberId: (f.whatsAppPhoneNumberId?.stringValue || '').trim(),
      whatsAppSenderId: (f.whatsAppSenderId?.stringValue || 'OFFNOT ENERGY').trim(),
      whatsAppWelcomeTemplate:
        (f.whatsAppWelcomeTemplate?.stringValue || '').trim() || DEFAULT_WA_WELCOME_TEMPLATE,
    };
  } catch {
    return defaults;
  }
}

function isAllowedOrigin(origin: string, req: Request): boolean {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    const reqHostHeader = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().split(',')[0].trim().toLowerCase();
    const reqHostName = reqHostHeader.split(':')[0];
    if (reqHostName && host === reqHostName) return true;
    const appUrl = process.env.APP_URL?.trim();
    if (appUrl && /^https?:\/\//i.test(appUrl)) {
      try {
        if (new URL(appUrl).origin === parsed.origin) return true;
      } catch {
        // ignore invalid APP_URL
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
    if (host === 'localhost' || host === '127.0.0.1') return true;
    if (host.endsWith('.run.app') || host.endsWith('.aistudio.google.com') || host.endsWith('.googleusercontent.com')) {
      return true;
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
  /^\/(?:\.env.*|\.git(?:\/|$).*|\.aistudio(?:\/|$).*|\.gmp_cache(?:\/|$).*|api\/index\.ts|supabase(?:\/|$).*|scripts(?:\/|$).*|server\.ts|vercel\.json|package\.json|package-lock\.json|bun\.lock|tsconfig\.json|vite\.config\.ts|eslint\.config\.js|firestore\.rules(?:\.test\.ts)?|DRAFT_firestore\.rules|firebase-blueprint\.json|firebase-applet-config\.json|security_spec\.md|walkthrough\.md|metadata\.json)$/i;

let cachedProdIndexHtml: string | null = null;

function renderProductionHtmlWithConfig(distDir: string, req?: Request): string | null {
  const indexHtml = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexHtml)) return null;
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

export function createApp(): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const cspDirectives = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'self' https://aistudio.google.com https://*.aistudio.google.com",
    "script-src 'self' 'unsafe-inline'" +
      (isProduction ? '' : " 'unsafe-eval'") +
      ' https://apis.google.com https://*.googleapis.com https://*.gstatic.com https://js.paystack.co https://checkout.flutterwave.com',
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https:",
    "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.googleapis.com https://*.firebaseio.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com https://www.googleapis.com https://api.paystack.co https://api.flutterwave.com https://api.resend.com https://maps.googleapis.com https://*.gstatic.com wss://*.firebaseio.com",
    "frame-src 'self' https://*.supabase.co https://*.firebaseapp.com https://accounts.google.com https://checkout.paystack.com https://checkout.flutterwave.com",
    "worker-src 'self' blob:",
    "form-action 'self' https://*.supabase.co https://checkout.paystack.com https://checkout.flutterwave.com",
  ].join('; ');

  // Global Security Headers
  app.use((_req, res, next) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self), payment=()');
    res.setHeader('Content-Security-Policy', cspDirectives);
    if (isProduction) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // Block direct HTTP access to internal config, rules, dotfiles, or server source files
  // Allow Vite dev ES module transformation requests (`?import`) on firebase-applet-config.json in !isProduction
  app.use((req, res, next) => {
    let decodedPath = req.path;
    try {
      decodedPath = decodeURIComponent(req.path);
    } catch {
      res.status(400).json({ error: 'INVALID_PATH' });
      return;
    }
    const isViteConfigModuleImport =
      !isProduction &&
      decodedPath === '/firebase-applet-config.json' &&
      Object.prototype.hasOwnProperty.call(req.query, 'import');
    if (isViteConfigModuleImport) {
      next();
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
  app.use('/api/admin', createRateLimiter('admin', 30, 60_000));
  app.use('/api/inquiries', createRateLimiter('inquiries', 10, 60_000));
  app.use('/api/notifications', createRateLimiter('notifications', 25, 60_000));
  app.use('/api/auth/super-admin-bootstrap', createRateLimiter('super_admin_auth', 10, 60_000));
  app.use('/api/auth/google-bridge', createRateLimiter('google_bridge', 20, 60_000));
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
                  paystack_tx_id: event.data?.id ? String(event.data.id) : null,
                  gateway_payload: event.data || null,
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
                  paystack_tx_id: event.data?.id ? String(event.data.id) : null,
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
                  gateway_payload: event.data || null,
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

  // Selective JSON parser: 15MB strictly for Super Admin Firebase JSON migration, 1MB everywhere else
  const jsonParserDefault = express.json({ limit: '1mb' });
  const jsonParserMigration = express.json({ limit: '15mb' });
  app.use((req, res, next) => {
    if (req.path === '/api/admin/migrate-firebase-json') {
      jsonParserMigration(req, res, next);
      return;
    }
    jsonParserDefault(req, res, next);
  });

  // Health Check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'offnot-energy-platform', timestamp: new Date().toISOString() });
  });

  // Safe Runtime Public Config for Browser Hydration (NEVER emits secret keys)
  app.get('/api/public-config', (req: Request, res: Response) => {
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

  // Safe Public Gateway Configuration Status (never exposes secret keys)
  app.get('/api/payments/config', (_req: Request, res: Response) => {
    const paystackSecret = Boolean(process.env.PAYSTACK_SECRET_KEY?.trim());
    const safeCfg = getBrowserSafePublicConfig();
    const paystackPublic = safeCfg.paystackPublicKey;
    const flutterwaveSecret = Boolean(process.env.FLUTTERWAVE_SECRET_KEY?.trim());
    const flutterwavePublic = safeCfg.flutterwavePublicKey;
    const sb = getSupabaseServerConfig();

    res.json({
      paystackConfigured: paystackSecret && Boolean(paystackPublic),
      paystackSecretPresent: paystackSecret,
      paystackPublicKey: paystackPublic,
      flutterwaveConfigured: flutterwaveSecret && Boolean(flutterwavePublic),
      flutterwaveSecretPresent: flutterwaveSecret,
      flutterwavePublicKey: flutterwavePublic,
      emailConfigured: Boolean(process.env.RESEND_API_KEY?.trim()),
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

  // Safe Supabase Connection & Schema Diagnostic (never exposes secret or publishable keys)
  app.get('/api/supabase/health', async (_req: Request, res: Response) => {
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
        serverSecretConfigured: Boolean(sb.secretKey),
        secretFormat: sb.secretFormat,
        schemaReady: false,
        tablesMissing: [],
        authProviders: { email: false, google: false, mailerAutoconfirm: false, disableSignup: false },
        message: 'Supabase URL or publishable key is not configured.',
      });
      return;
    }

    let authConnected = false;
    let authProviders = {
      email: false,
      google: false,
      mailerAutoconfirm: false,
      disableSignup: false,
    };

    try {
      const authSettingsRes = await fetch(`${sb.url}/auth/v1/settings`, {
        headers: { apikey: sb.publishableKey || sb.secretKey },
      });
      if (authSettingsRes.ok) {
        authConnected = true;
        const s = (await authSettingsRes.json()) as {
          external?: { email?: boolean; google?: boolean };
          mailer_autoconfirm?: boolean;
          disable_signup?: boolean;
        };
        authProviders = {
          email: Boolean(s.external?.email),
          google: Boolean(s.external?.google),
          mailerAutoconfirm: Boolean(s.mailer_autoconfirm),
          disableSignup: Boolean(s.disable_signup),
        };
      }
    } catch {
      authConnected = false;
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

      const lookup = await lookupSupabaseStaffAndProfile(sbUser.uid, sbUser.email, token);
      let { schemaReady, profile, adminUser } = lookup;

      // If schema is ready and secretKey exists, auto-sync profile & bootstrap super_admin cleanly
      if (schemaReady && sb.secretKey && !profile) {
        const displayName = String(
          sbUser.userMetadata?.display_name ||
            sbUser.userMetadata?.full_name ||
            sbUser.email.split('@')[0] ||
            'OFFNOT Customer'
        )
          .trim()
          .slice(0, 120);
        const phone = String(sbUser.userMetadata?.phone || '').trim().slice(0, 32);
        const accountType = sbUser.userMetadata?.account_type === 'installer' ? 'installer' : 'end_user';
        const ins = await fetchSupabaseRest<Array<SupabaseLookupProfile>>(
          `profiles?select=${PROFILE_LOOKUP_COLUMNS}`,
          {
            method: 'POST',
            prefer: 'return=representation',
            timeoutMs: 4500,
            body: {
              auth_user_id: sbUser.uid,
              email: sbUser.email.toLowerCase(),
              display_name: displayName || 'OFFNOT Customer',
              phone,
              account_type: accountType,
            },
          }
        );
        if (ins.ok && Array.isArray(ins.data) && ins.data[0]) {
          profile = ins.data[0];
        }
      } else if (schemaReady && sb.secretKey && profile?.id && !profile.auth_user_id) {
        await fetchSupabaseRest(`profiles?id=eq.${encodeURIComponent(profile.id)}`, {
          method: 'PATCH',
          prefer: 'return=minimal',
          timeoutMs: 4000,
          body: { auth_user_id: sbUser.uid },
        });
        profile.auth_user_id = sbUser.uid;
      }

      const isVerifiedOwner =
        sbUser.email.toLowerCase() === 'francisgabriel932@gmail.com' && sbUser.emailVerified;

      if (schemaReady && sb.secretKey && isVerifiedOwner && profile?.id && !adminUser) {
        const adm = await fetchSupabaseRest<
          Array<{ role: string; active: boolean; branch?: string; display_name?: string; email?: string }>
        >('admin_users', {
          method: 'POST',
          prefer: 'return=representation',
          timeoutMs: 4000,
          body: {
            profile_id: profile.id,
            email: sbUser.email.toLowerCase(),
            display_name: profile.display_name || 'Super Admin',
            role: 'super_admin',
            branch: 'Head Office',
            active: true,
          },
        });
        if (adm.ok && Array.isArray(adm.data) && adm.data[0]) {
          adminUser = adm.data[0];
        }
      }

      const resolvedAdminUser = adminUser
        ? adminUser
        : isVerifiedOwner
          ? { role: 'super_admin', active: true, branch: 'Head Office' }
          : null;
      const resolvedRole = resolvedAdminUser?.active ? resolvedAdminUser.role : null;

      // Parallelize saved addresses + role permissions so client finishes in 1 fast round-trip
      const [addrRes, permRes] = await Promise.all([
        schemaReady && profile?.id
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
        user: {
          uid: sbUser.uid,
          email: sbUser.email,
          emailVerified: sbUser.emailVerified,
        },
        profile,
        adminUser: resolvedAdminUser,
        savedAddresses: addrRes.ok && Array.isArray(addrRes.data) ? addrRes.data : undefined,
        permissions:
          permRes.ok && Array.isArray(permRes.data) && permRes.data[0] ? permRes.data[0] : null,
      });
    } catch (err) {
      res.status(401).json({
        error: 'UNAUTHORIZED',
        message: err instanceof Error ? err.message : 'Unable to verify Supabase session.',
      });
    }
  });

  // Super Admin Staff Account Provisioning via Supabase Admin Auth API (never exposes secret key)
  app.post('/api/admin/staff-provision', async (req: Request, res: Response) => {
    try {
      const caller = await verifyCallerFromRequest(req);
      const idToken = (req.headers.authorization || '').slice(7).trim();
      const sb = getSupabaseServerConfig();

      let callerIsSuperAdmin =
        caller.email.toLowerCase() === 'francisgabriel932@gmail.com' && caller.emailVerified;
      if (!callerIsSuperAdmin && caller.provider === 'supabase') {
        const lookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken);
        callerIsSuperAdmin = Boolean(
          lookup.adminUser?.active &&
            lookup.adminUser.role === 'super_admin' &&
            lookup.profile?.disabled !== true
        );
      }
      if (!callerIsSuperAdmin) {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Only the Super Admin can create staff accounts.',
        });
        return;
      }

      if (!sb.url || !sb.secretKey) {
        res.status(503).json({
          error: 'SUPABASE_SECRET_MISSING',
          message:
            'SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) is required on the server to provision new staff auth logins.',
        });
        return;
      }

      const { displayName, email, password, role, branch, phone } = req.body ?? {};
      if (!isValidEmail(email)) {
        res.status(400).json({ error: 'INVALID_EMAIL', message: 'Valid staff email is required.' });
        return;
      }
      if (typeof password !== 'string' || password.length < 6) {
        res.status(400).json({
          error: 'INVALID_PASSWORD',
          message: 'Staff password must be at least 6 characters long.',
        });
        return;
      }
      const allowedRoles = [
        'super_admin',
        'ceo',
        'managing_director',
        'manager',
        'sales_rep',
        'sales_staff',
        'accounts_staff',
      ];
      if (typeof role !== 'string' || !allowedRoles.includes(role)) {
        res.status(400).json({ error: 'INVALID_ROLE', message: 'Valid staff role is required.' });
        return;
      }

      const cleanEmail = email.trim().toLowerCase().slice(0, 160);
      const cleanName =
        (typeof displayName === 'string' && displayName.trim() ? displayName.trim() : cleanEmail.split('@')[0])
          .slice(0, 120);
      const cleanBranch = (typeof branch === 'string' && branch.trim() ? branch.trim() : 'Head Office').slice(0, 60);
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

      // Sync profile & admin_users when schema is ready
      const profRes = await fetchSupabaseRest<Array<{ id: string }>>('profiles', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=representation',
        body: {
          auth_user_id: createdUser.id,
          email: cleanEmail,
          display_name: cleanName,
          phone: cleanPhone,
          default_address: cleanBranch,
          account_type: 'end_user',
        },
      });

      const profileId = Array.isArray(profRes.data) && profRes.data[0]?.id ? profRes.data[0].id : null;
      if (profileId) {
        await fetchSupabaseRest('admin_users', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates',
          body: {
            profile_id: profileId,
            email: cleanEmail,
            display_name: cleanName,
            role,
            branch: cleanBranch,
            active: true,
            added_by: caller.uid,
          },
        });
      }

      res.json({ uid: profileId || createdUser.id, authUserId: createdUser.id });
    } catch (err) {
      res.status(401).json({
        error: 'UNAUTHORIZED',
        message: err instanceof Error ? err.message.replace(/^UNAUTHORIZED:/, '') : 'Unauthorized',
      });
    }
  });

  // Safe Read-Only Check: Has Super Admin already activated Supabase Auth login?
  app.get('/api/auth/super-admin-status', async (_req: Request, res: Response) => {
    const sb = getSupabaseServerConfig();
    if (!sb.url || !sb.secretKey) {
      res.json({
        serverConfigured: false,
        superAdminExists: false,
        superAdminConfirmed: false,
        hasPasswordIdentity: false,
        bootstrapAvailable: false,
        schemaReady: false,
      });
      return;
    }

    const found = await findSupabaseAuthUserByEmail('francisgabriel932@gmail.com');
    const superAdminExists = Boolean(found);
    const superAdminConfirmed = Boolean(found && (found.email_confirmed_at || found.confirmed_at));
    const hasPasswordIdentity = Boolean(found?.identities?.some((i) => i.provider === 'email'));
    const profProbe = await fetchSupabaseRest<unknown[]>('profiles?select=id&limit=1');
    const schemaReady = profProbe.ok;

    res.json({
      serverConfigured: true,
      superAdminExists,
      superAdminConfirmed,
      hasPasswordIdentity,
      bootstrapAvailable: !superAdminConfirmed,
      schemaReady,
    });
  });

  // One-Time Super Admin Activation OR Verified Firebase-Identity Bridge / Password Reset
  app.post('/api/auth/super-admin-bootstrap', async (req: Request, res: Response) => {
    try {
      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({
          error: 'SUPABASE_SECRET_MISSING',
          message: 'Server Supabase credentials are not configured.',
        });
        return;
      }

      const OWNER_EMAIL = 'francisgabriel932@gmail.com';
      const { email, password, firebaseIdToken, bridgeOnly } = req.body ?? {};
      const requestedEmail = typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : OWNER_EMAIL;
      if (requestedEmail !== OWNER_EMAIL) {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Super Admin bootstrap is strictly restricted to the verified owner account.',
        });
        return;
      }

      let verifiedByFirebase = false;
      if (typeof firebaseIdToken === 'string' && firebaseIdToken.trim()) {
        const fbCaller = await verifyFirebaseIdToken(firebaseIdToken.trim());
        if (fbCaller.email.toLowerCase() !== OWNER_EMAIL || !fbCaller.emailVerified) {
          res.status(403).json({
            error: 'FORBIDDEN',
            message: 'Verified Google/Firebase sign-in as the store owner is required.',
          });
          return;
        }
        verifiedByFirebase = true;
      }

      const existing = await findSupabaseAuthUserByEmail(OWNER_EMAIL);
      const isAlreadyConfirmed = Boolean(
        existing && (existing.email_confirmed_at || existing.confirmed_at)
      );

      if (!verifiedByFirebase && isAlreadyConfirmed) {
        res.status(409).json({
          error: 'ALREADY_CLAIMED',
          message:
            'Super Admin account is already active in Supabase Authentication. Use Sign In, Forgot Password, or Verify with Legacy Firebase Google Account below.',
        });
        return;
      }

      const wantsPasswordSet = !bridgeOnly || (typeof password === 'string' && password.length > 0);
      if (wantsPasswordSet) {
        if (
          typeof password !== 'string' ||
          password.length < 8 ||
          !/[A-Za-z]/.test(password) ||
          !/\d/.test(password)
        ) {
          res.status(400).json({
            error: 'INVALID_PASSWORD',
            message: 'Password must be at least 8 characters and include both letters and numbers.',
          });
          return;
        }
      }

      let authUserId = existing?.id || '';
      if (!existing) {
        const initialPassword =
          typeof password === 'string' && password.length >= 8
            ? password
            : `${crypto.randomBytes(20).toString('hex')}A1`;
        const createRes = await fetch(`${sb.url}/auth/v1/admin/users`, {
          method: 'POST',
          headers: buildSupabaseAdminHeaders(sb.secretKey),
          body: JSON.stringify({
            email: OWNER_EMAIL,
            password: initialPassword,
            email_confirm: true,
            user_metadata: {
              display_name: 'Super Admin',
              full_name: 'Super Admin',
              account_type: 'end_user',
            },
          }),
        });
        const created = (await createRes.json().catch(() => ({}))) as {
          id?: string;
          msg?: string;
          message?: string;
        };
        if (!createRes.ok || !created.id) {
          res.status(400).json({
            error: 'BOOTSTRAP_CREATE_FAILED',
            message: created.msg || created.message || 'Unable to create Super Admin account.',
          });
          return;
        }
        authUserId = created.id;
      } else {
        const updateRes = await fetch(`${sb.url}/auth/v1/admin/users/${encodeURIComponent(existing.id)}`, {
          method: 'PUT',
          headers: buildSupabaseAdminHeaders(sb.secretKey),
          body: JSON.stringify({
            email_confirm: true,
            ...(typeof password === 'string' && password.length >= 8 ? { password } : {}),
          }),
        });
        if (!updateRes.ok) {
          const updErr = (await updateRes.json().catch(() => ({}))) as {
            msg?: string;
            message?: string;
          };
          res.status(400).json({
            error: 'BOOTSTRAP_UPDATE_FAILED',
            message: updErr.msg || updErr.message || 'Unable to update Super Admin login.',
          });
          return;
        }
        authUserId = existing.id;
      }

      // Sync profiles + admin_users if schema is initialized
      if (authUserId) {
        const profRes = await fetchSupabaseRest<Array<{ id: string }>>('profiles', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=representation',
          body: {
            auth_user_id: authUserId,
            email: OWNER_EMAIL,
            display_name: 'Super Admin',
            account_type: 'end_user',
          },
        });
        const profId =
          Array.isArray(profRes.data) && profRes.data[0]?.id ? profRes.data[0].id : null;
        if (profId) {
          await fetchSupabaseRest('admin_users', {
            method: 'POST',
            prefer: 'resolution=merge-duplicates',
            body: {
              profile_id: profId,
              email: OWNER_EMAIL,
              display_name: 'Super Admin',
              role: 'super_admin',
              branch: 'Head Office',
              active: true,
            },
          });
        }
      }

      // Generate one-time OTP hash so client can exchange it for an immediate session if bridgeOnly
      let tokenHash: string | null = null;
      const linkRes = await fetch(`${sb.url}/auth/v1/admin/generate_link`, {
        method: 'POST',
        headers: buildSupabaseAdminHeaders(sb.secretKey),
        body: JSON.stringify({ type: 'magiclink', email: OWNER_EMAIL }),
      });
      if (linkRes.ok) {
        const linkData = (await linkRes.json().catch(() => ({}))) as {
          hashed_token?: string;
          properties?: { hashed_token?: string };
        };
        tokenHash = linkData.properties?.hashed_token || linkData.hashed_token || null;
      }

      res.json({ ok: true, email: OWNER_EMAIL, tokenHash });
    } catch (err) {
      res.status(400).json({
        error: 'BOOTSTRAP_FAILED',
        message: err instanceof Error ? err.message : 'Unable to activate Super Admin account.',
      });
    }
  });

  // Verified Google Sign-In / Sign-Up Bridge (uses Firebase Google popup ID token + Supabase Admin OTP when Google OAuth is disabled in Supabase)
  app.post('/api/auth/google-bridge', async (req: Request, res: Response) => {
    try {
      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({
          error: 'SUPABASE_SECRET_MISSING',
          message: 'Server Supabase credentials are not configured for Google sign-in.',
        });
        return;
      }

      const { firebaseIdToken, accountType } = req.body ?? {};
      if (typeof firebaseIdToken !== 'string' || !firebaseIdToken.trim()) {
        res.status(400).json({
          error: 'INVALID_TOKEN',
          message: 'Verified Google ID token is required.',
        });
        return;
      }

      let fbUser: VerifiedFirebaseUser;
      try {
        fbUser = await verifyFirebaseIdToken(firebaseIdToken.trim());
      } catch (err) {
        res.status(401).json({
          error: 'INVALID_GOOGLE_TOKEN',
          message: err instanceof Error ? err.message : 'Invalid or expired Google sign-in token.',
        });
        return;
      }

      if (!fbUser.email || !isValidEmail(fbUser.email) || !fbUser.emailVerified) {
        res.status(403).json({
          error: 'EMAIL_NOT_VERIFIED',
          message: 'A verified Google email address is required.',
        });
        return;
      }

      const cleanEmail = fbUser.email.trim().toLowerCase().slice(0, 160);
      const chosenAccountType = accountType === 'installer' ? 'installer' : 'end_user';
      const displayName =
        (fbUser.displayName || cleanEmail.split('@')[0] || 'OFFNOT Customer').slice(0, 120);
      const OWNER_EMAIL = 'francisgabriel932@gmail.com';

      // Enforce suspension check before minting a session
      const profCheck = await fetchSupabaseRest<
        Array<{ id: string; disabled?: boolean; auth_user_id?: string | null; firebase_uid?: string | null }>
      >(
        `profiles?select=id,disabled,auth_user_id,firebase_uid&email=ilike.${encodeURIComponent(cleanEmail)}&limit=1`,
        { timeoutMs: 4500 }
      );
      const existingProf =
        profCheck.ok && Array.isArray(profCheck.data) && profCheck.data[0] ? profCheck.data[0] : null;
      if (existingProf?.disabled === true && cleanEmail !== OWNER_EMAIL) {
        res.status(403).json({
          error: 'ACCOUNT_SUSPENDED',
          message: 'This account is suspended. Please contact OFFNOT ENERGY Support.',
        });
        return;
      }

      let existingAuthUser = await findSupabaseAuthUserByEmail(cleanEmail);
      let authUserId = existingAuthUser?.id || '';

      if (!existingAuthUser) {
        const randomPassword = `${crypto.randomBytes(24).toString('hex')}Aa1!`;
        const createRes = await fetch(`${sb.url}/auth/v1/admin/users`, {
          method: 'POST',
          headers: buildSupabaseAdminHeaders(sb.secretKey),
          body: JSON.stringify({
            email: cleanEmail,
            password: randomPassword,
            email_confirm: true,
            user_metadata: {
              display_name: displayName,
              full_name: displayName,
              account_type: chosenAccountType,
              firebase_uid: fbUser.uid,
            },
          }),
        });
        const created = (await createRes.json().catch(() => ({}))) as {
          id?: string;
          msg?: string;
          message?: string;
        };
        if (createRes.ok && created.id) {
          authUserId = created.id;
        } else {
          // Handle race condition if user was created concurrently
          existingAuthUser = await findSupabaseAuthUserByEmail(cleanEmail);
          if (!existingAuthUser?.id) {
            res.status(400).json({
              error: 'GOOGLE_USER_CREATE_FAILED',
              message: created.msg || created.message || 'Unable to provision Google account in Supabase.',
            });
            return;
          }
          authUserId = existingAuthUser.id;
        }
      } else if (!(existingAuthUser.email_confirmed_at || existingAuthUser.confirmed_at)) {
        await fetch(`${sb.url}/auth/v1/admin/users/${encodeURIComponent(existingAuthUser.id)}`, {
          method: 'PUT',
          headers: buildSupabaseAdminHeaders(sb.secretKey),
          body: JSON.stringify({ email_confirm: true }),
        });
      }

      // Reconcile profile + super_admin row if schema is initialized
      const schemaReady = profCheck.ok || (profCheck.code !== 'PGRST205' && profCheck.status !== 404);
      if (schemaReady && authUserId) {
        let profileId = existingProf?.id || null;
        if (existingProf) {
          if (!existingProf.auth_user_id || existingProf.firebase_uid !== fbUser.uid) {
            await fetchSupabaseRest(`profiles?id=eq.${encodeURIComponent(existingProf.id)}`, {
              method: 'PATCH',
              prefer: 'return=minimal',
              timeoutMs: 4000,
              body: {
                auth_user_id: existingProf.auth_user_id || authUserId,
                firebase_uid: fbUser.uid,
              },
            });
          }
        } else {
          const ins = await fetchSupabaseRest<Array<{ id: string }>>('profiles', {
            method: 'POST',
            prefer: 'resolution=merge-duplicates,return=representation',
            timeoutMs: 4000,
            body: {
              auth_user_id: authUserId,
              firebase_uid: fbUser.uid,
              email: cleanEmail,
              display_name: displayName,
              account_type: chosenAccountType,
            },
          });
          if (ins.ok && Array.isArray(ins.data) && ins.data[0]?.id) {
            profileId = ins.data[0].id;
          }
        }

        if (cleanEmail === OWNER_EMAIL && profileId) {
          await fetchSupabaseRest('admin_users', {
            method: 'POST',
            prefer: 'resolution=merge-duplicates',
            timeoutMs: 4000,
            body: {
              profile_id: profileId,
              email: OWNER_EMAIL,
              display_name: displayName || 'Super Admin',
              role: 'super_admin',
              branch: 'Head Office',
              active: true,
            },
          });
        }
      }

      const linkRes = await fetch(`${sb.url}/auth/v1/admin/generate_link`, {
        method: 'POST',
        headers: buildSupabaseAdminHeaders(sb.secretKey),
        body: JSON.stringify({ type: 'magiclink', email: cleanEmail }),
      });
      const linkData = (await linkRes.json().catch(() => ({}))) as {
        hashed_token?: string;
        properties?: { hashed_token?: string };
        msg?: string;
        message?: string;
      };
      const tokenHash = linkData.properties?.hashed_token || linkData.hashed_token || null;

      if (!linkRes.ok || !tokenHash) {
        res.status(500).json({
          error: 'GOOGLE_SESSION_FAILED',
          message:
            linkData.msg ||
            linkData.message ||
            'Google account verified, but unable to start Supabase session.',
        });
        return;
      }

      res.json({ ok: true, email: cleanEmail, tokenHash });
    } catch (err) {
      res.status(500).json({
        error: 'GOOGLE_BRIDGE_FAILED',
        message: err instanceof Error ? err.message : 'Unable to complete Google sign-in.',
      });
    }
  });

  // Super Admin Firebase Backup Direct Migration into Supabase PostgreSQL
  app.post('/api/admin/migrate-firebase-json', async (req: Request, res: Response) => {
    try {
      let caller: VerifiedFirebaseUser;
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
          error: 'SUPABASE_SECRET_MISSING',
          message: 'SUPABASE_SECRET_KEY is required on the server.',
        });
        return;
      }

      let isSuperAdminCaller =
        caller.email.toLowerCase() === 'francisgabriel932@gmail.com' && caller.emailVerified;
      if (!isSuperAdminCaller && caller.provider === 'supabase') {
        const lookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken);
        isSuperAdminCaller = Boolean(
          lookup.adminUser?.active &&
            lookup.adminUser.role === 'super_admin' &&
            lookup.profile?.disabled !== true
        );
      }
      if (!isSuperAdminCaller) {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Only the Super Admin can run Firebase-to-Supabase data migration.',
        });
        return;
      }

      const profProbe = await fetchSupabaseRest<unknown[]>('profiles?select=id&limit=1');
      if (!profProbe.ok && (profProbe.code === 'PGRST205' || profProbe.status === 404)) {
        res.status(409).json({
          error: 'SCHEMA_NOT_READY',
          message:
            'Run supabase/migrations/202612070001_initial_offnot_schema.sql, 0002_rls_policies.sql, and 0003_payment_rpc_and_seed.sql in Supabase SQL Editor first.',
        });
        return;
      }

      const backup = (req.body ?? {}) as Record<string, unknown[]>;
      const deterministicUuid = (seed: string): string => {
        const hash = crypto.createHash('sha256').update(String(seed)).digest('hex');
        return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
      };
      const toIsoOrNull = (val: unknown): string | null => {
        if (!val) return null;
        if (typeof val === 'string' || typeof val === 'number') {
          const d = new Date(val);
          return Number.isNaN(d.getTime()) ? null : d.toISOString();
        }
        if (typeof val === 'object' && val !== null && 'seconds' in val) {
          return new Date(Number((val as { seconds: number }).seconds) * 1000).toISOString();
        }
        return null;
      };
      const toDateOnly = (val: unknown, fallbackIso = new Date().toISOString()): string => {
        const iso = toIsoOrNull(val);
        return (iso || fallbackIso).slice(0, 10);
      };
      const upsertTable = async (table: string, rows: Array<Record<string, unknown>>, onConflict = 'id') => {
        if (rows.length === 0) return 0;
        for (let i = 0; i < rows.length; i += 150) {
          const chunk = rows.slice(i, i + 150);
          const resp = await fetchSupabaseRest(`${table}?on_conflict=${encodeURIComponent(onConflict)}`, {
            method: 'POST',
            prefer: 'resolution=merge-duplicates,return=minimal',
            body: chunk,
          });
          if (!resp.ok) {
            throw new Error(`Migration failed on ${table}: ${resp.message || resp.status}`);
          }
        }
        return rows.length;
      };

      const counts: Record<string, number> = {};
      const rawProducts = Array.isArray(backup.products) ? (backup.products as Array<Record<string, unknown>>) : [];
      const cleanProducts = rawProducts
        .filter((p) => !p.isDemo && p.id)
        .map((p) => ({
          id: String(p.id),
          category_id:
            'cat-' +
            String(p.category || 'solar-accessories')
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '-')
              .replace(/^-|-$/g, ''),
          category: String(p.category || 'Solar Accessories'),
          name: String(p.name || 'Solar Product'),
          model: String(p.model || ''),
          description: String(p.description || ''),
          specs: String(p.specs || ''),
          price_ngn: Math.max(0, Math.round(Number(p.priceNgn) || 0)),
          installer_price_ngn: Math.max(0, Math.round(Number(p.installerPriceNgn ?? p.priceNgn) || 0)),
          allow_instalment: p.allowInstalment !== false,
          monthly_markup_percent: typeof p.monthlyMarkupPercent === 'number' ? p.monthlyMarkupPercent : null,
          warranty: String(p.warranty || ''),
          image_url: String(p.imageUrl || ''),
          is_best_seller: Boolean(p.isBestSeller),
          is_published: p.isPublished !== false,
          is_demo: false,
        }));
      counts.products = await upsertTable('products', cleanProducts, 'id');
      if (cleanProducts.length > 0) {
        const invRows = rawProducts
          .filter((p) => !p.isDemo && p.id)
          .map((p) => ({
            product_id: String(p.id),
            stock_quantity: Math.max(0, Math.round(Number(p.stock) || 0)),
            reserved_quantity: 0,
            low_stock_threshold: Math.max(0, Math.round(Number(p.lowStockThreshold ?? 3) || 3)),
          }));
        counts.inventory = await upsertTable('inventory', invRows, 'product_id');
      }

      // Resolve existing profiles by email first so already-signed-in users never collide on lower(email)
      const existingProfilesRes = await fetchSupabaseRest<Array<{ id: string; email: string }>>(
        'profiles?select=id,email&limit=5000'
      );
      const profileByFirebaseUid = new Map<string, string>();
      const profileByEmail = new Map<string, string>();
      if (existingProfilesRes.ok && Array.isArray(existingProfilesRes.data)) {
        for (const row of existingProfilesRes.data) {
          if (row.email && row.id) profileByEmail.set(row.email.toLowerCase(), row.id);
        }
      }

      const rawUsers = Array.isArray(backup.users) ? (backup.users as Array<Record<string, unknown>>) : [];
      const rawOrders = Array.isArray(backup.orders) ? (backup.orders as Array<Record<string, unknown>>) : [];
      const rawStaff = Array.isArray(backup.staff) ? (backup.staff as Array<Record<string, unknown>>) : [];

      const orderStats = new Map<string, { count: number; spent: number }>();
      for (const o of rawOrders) {
        const uid = String(o.userId || '');
        if (!uid) continue;
        const prev = orderStats.get(uid) || { count: 0, spent: 0 };
        if (!['CANCELLED', 'REJECTED', 'REFUNDED'].includes(String(o.orderStatus || ''))) {
          prev.count += 1;
          prev.spent += Math.max(0, Math.round(Number(o.amountPaidNgn) || 0));
        }
        orderStats.set(uid, prev);
      }

      const profilesToUpsert: Array<Record<string, unknown>> = [];
      const customersToUpsert: Array<Record<string, unknown>> = [];
      const seenEmails = new Set<string>();

      const registerUser = (u: {
        uid: string;
        email?: string;
        displayName?: string;
        phone?: string;
        accountType?: string;
        installerNetworkJoined?: boolean;
        defaultAddress?: string;
        defaultCity?: string;
        defaultState?: string;
        disabled?: boolean;
        suspendedAt?: unknown;
        suspendedReason?: string;
        createdAt?: unknown;
      }) => {
        const email = (u.email || `${u.uid}@users.offnot.local`).trim().toLowerCase();
        const existingId = profileByEmail.get(email);
        const profileId = existingId || deterministicUuid(`profile:${u.uid}`);
        profileByFirebaseUid.set(u.uid, profileId);
        profileByEmail.set(email, profileId);
        if (seenEmails.has(email)) return;
        seenEmails.add(email);
        const stats = orderStats.get(u.uid) || { count: 0, spent: 0 };
        const disp = String(u.displayName || 'OFFNOT Customer').slice(0, 120) || 'OFFNOT Customer';
        const accType = u.accountType === 'installer' ? 'installer' : 'end_user';
        profilesToUpsert.push({
          id: profileId,
          firebase_uid: u.uid,
          display_name: disp,
          email,
          phone: String(u.phone || '').slice(0, 32),
          account_type: accType,
          installer_network_joined: Boolean(u.installerNetworkJoined),
          default_address: String(u.defaultAddress || ''),
          default_city: String(u.defaultCity || 'Ibadan'),
          default_state: String(u.defaultState || 'Oyo State'),
          disabled: Boolean(u.disabled),
          suspended_at: toIsoOrNull(u.suspendedAt),
          suspended_reason: String(u.suspendedReason || ''),
          created_at: toIsoOrNull(u.createdAt) || new Date().toISOString(),
        });
        customersToUpsert.push({
          profile_id: profileId,
          firebase_uid: u.uid,
          full_name: disp,
          email,
          phone: String(u.phone || '').slice(0, 32),
          account_type: accType,
          default_address: String(u.defaultAddress || ''),
          city: String(u.defaultCity || 'Ibadan'),
          state: String(u.defaultState || 'Oyo State'),
          total_orders: stats.count,
          total_spent_ngn: stats.spent,
        });
      };

      for (const u of rawUsers) {
        const uid = String(u.uid || u.id || '');
        if (!uid) continue;
        registerUser({
          uid,
          email: u.email ? String(u.email) : undefined,
          displayName: u.displayName ? String(u.displayName) : undefined,
          phone: u.phone ? String(u.phone) : undefined,
          accountType: u.accountType ? String(u.accountType) : undefined,
          installerNetworkJoined: Boolean(u.installerNetworkJoined),
          defaultAddress: u.defaultAddress ? String(u.defaultAddress) : undefined,
          defaultCity: u.defaultCity ? String(u.defaultCity) : undefined,
          defaultState: u.defaultState ? String(u.defaultState) : undefined,
          disabled: Boolean(u.disabled),
          suspendedAt: u.suspendedAt,
          suspendedReason: u.suspendedReason ? String(u.suspendedReason) : undefined,
          createdAt: u.createdAt,
        });
      }
      for (const o of rawOrders) {
        const uid = String(o.userId || '');
        if (uid && !profileByFirebaseUid.has(uid)) {
          registerUser({
            uid,
            email: o.customerEmail ? String(o.customerEmail) : undefined,
            displayName: o.customerName ? String(o.customerName) : undefined,
            phone: o.customerPhone ? String(o.customerPhone) : undefined,
            defaultAddress: o.deliveryAddress ? String(o.deliveryAddress) : undefined,
            defaultState: o.deliveryState ? String(o.deliveryState) : undefined,
          });
        }
      }
      for (const s of rawStaff) {
        const uid = String(s.uid || '');
        if (uid && !profileByFirebaseUid.has(uid)) {
          registerUser({
            uid,
            email: s.email ? String(s.email) : undefined,
            displayName: s.displayName ? String(s.displayName) : undefined,
          });
        }
      }

      counts.profiles = await upsertTable('profiles', profilesToUpsert, 'id');
      counts.customers = await upsertTable('customers', customersToUpsert, 'profile_id');

      const rawAddrs = Array.isArray(backup.savedAddresses) ? (backup.savedAddresses as Array<Record<string, unknown>>) : [];
      const addrRows = rawAddrs
        .filter((a) => a.userId && profileByFirebaseUid.has(String(a.userId)))
        .map((a) => ({
          id: String(a.id || `addr_${crypto.randomUUID().replace(/-/g, '')}`),
          user_id: profileByFirebaseUid.get(String(a.userId)),
          label: String(a.label || 'Home'),
          recipient_name: String(a.recipientName || 'Recipient'),
          phone: String(a.phone || ''),
          street_address: String(a.streetAddress || ''),
          city: String(a.city || 'Ibadan'),
          state: String(a.state || 'Oyo State'),
          landmark: String(a.landmark || ''),
          lat: typeof a.lat === 'number' ? a.lat : null,
          lng: typeof a.lng === 'number' ? a.lng : null,
          is_default: Boolean(a.isDefault),
          created_at: toIsoOrNull(a.createdAt) || new Date().toISOString(),
        }));
      counts.saved_addresses = await upsertTable('saved_addresses', addrRows, 'id');

      const rawPackages = Array.isArray(backup.packages) ? (backup.packages as Array<Record<string, unknown>>) : [];
      const validPkgIds = new Set<string>();
      const pkgRows = rawPackages
        .filter((p) => !p.isDemo && p.id && p.id !== 'demo-offnot-4kva-package')
        .map((p) => {
          validPkgIds.add(String(p.id));
          const rawDurs = Array.isArray(p.allowedDurations) ? p.allowedDurations.map(Number).filter((n) => n >= 1 && n <= 4) : [];
          return {
            id: String(p.id),
            name: String(p.name || 'Solar Package'),
            capacity_kva: String(p.capacityKva || ''),
            inverter_capacity: String(p.inverterCapacity || ''),
            battery_capacity: String(p.batteryCapacity || ''),
            battery_technology: String(p.batteryTechnology || ''),
            panel_quantity: Math.max(0, Math.round(Number(p.panelQuantity) || 0)),
            panel_wattage: String(p.panelWattage || ''),
            accessories_included: String(p.accessoriesIncluded || ''),
            installation_details: String(p.installationDetails || ''),
            warranty_info: String(p.warrantyInfo || ''),
            load_capacity: String(p.loadCapacity || ''),
            description: String(p.description || ''),
            price_ngn: Math.max(0, Math.round(Number(p.priceNgn) || 0)),
            instalment_surcharge_ngn: Math.max(0, Math.round(Number(p.instalmentSurchargeNgn) || 0)),
            monthly_markup_percent: typeof p.monthlyMarkupPercent === 'number' ? p.monthlyMarkupPercent : null,
            allowed_durations: rawDurs.length > 0 ? Array.from(new Set(rawDurs)).sort((a, b) => a - b) : [1, 2, 3, 4],
            initial_deposit_percent: Math.min(90, Math.max(0, Number(p.initialDepositPercent) || 0)),
            admin_charge_percent: Math.min(50, Math.max(0, Number(p.adminChargePercent) || 0)),
            image_url: String(p.imageUrl || ''),
            is_featured: Boolean(p.isFeatured),
            is_published: p.isPublished !== false,
            assigned_user_id: p.assignedUserId ? profileByFirebaseUid.get(String(p.assignedUserId)) || null : null,
            assigned_user_email: p.assignedUserEmail ? String(p.assignedUserEmail) : null,
            assigned_user_name: p.assignedUserName ? String(p.assignedUserName) : null,
            is_special_customer_package: Boolean(p.isSpecialCustomerPackage),
            special_note: p.specialNote ? String(p.specialNote) : null,
            is_demo: false,
          };
        });
      counts.solar_packages = await upsertTable('solar_packages', pkgRows, 'id');

      if (rawStaff.length > 0) {
        const staffRows = rawStaff
          .filter((s) => s.email)
          .map((s) => ({
            profile_id:
              profileByFirebaseUid.get(String(s.uid || '')) ||
              profileByEmail.get(String(s.email).toLowerCase()) ||
              null,
            firebase_uid: s.uid ? String(s.uid) : null,
            email: String(s.email).trim().toLowerCase(),
            display_name: String(s.displayName || 'OFFNOT Staff'),
            role: String(s.role || 'sales_rep'),
            branch: String(s.branch || 'Head Office'),
            active: s.active !== false,
            added_by: s.addedBy ? String(s.addedBy) : null,
          }));
        counts.admin_users = await upsertTable('admin_users', staffRows, 'email');
      }

      const validProdIds = new Set(cleanProducts.map((p) => p.id));
      const orderRows: Array<Record<string, unknown>> = [];
      const orderItemRows: Array<Record<string, unknown>> = [];
      const planRows: Array<Record<string, unknown>> = [];
      const milestoneRows: Array<Record<string, unknown>> = [];
      const deliveryRows: Array<Record<string, unknown>> = [];
      const installationRows: Array<Record<string, unknown>> = [];
      const validOrderIds = new Set<string>();

      for (const o of rawOrders) {
        if (!o.id || !o.orderNumber) continue;
        const profId =
          profileByFirebaseUid.get(String(o.userId || '')) ||
          profileByEmail.get(String(o.customerEmail || '').toLowerCase());
        if (!profId) continue;
        const oid = String(o.id);
        validOrderIds.add(oid);
        const total = Math.max(1, Math.round(Number(o.totalAmountNgn) || 1));
        const paid = Math.min(total, Math.max(0, Math.round(Number(o.amountPaidNgn) || 0)));
        const outstanding = total - paid;
        const overrideApplied = Boolean(o.overrideApplied) && String(o.overrideReason || '').trim().length >= 10;
        const deliveryAuthorized = Boolean(o.deliveryAuthorized) && (outstanding === 0 || overrideApplied);
        const createdIso = toIsoOrNull(o.createdAt) || toIsoOrNull(o.acceptedPolicyAt) || new Date().toISOString();
        const rawFreq =
          o.paymentPlan === 'instalment' ? (o.paymentFrequency === 'weekly' ? 'weekly' : 'monthly') : 'full';
        const rawDuration = Math.min(12, Math.max(1, Math.round(Number(o.durationMonths) || 1)));

        orderRows.push({
          id: oid,
          order_number: String(o.orderNumber),
          user_id: profId,
          customer_name: String(o.customerName || 'OFFNOT Customer'),
          customer_email: String(o.customerEmail || '').trim().toLowerCase(),
          customer_phone: String(o.customerPhone || ''),
          order_type: o.orderType === 'package_order' ? 'package_order' : 'product_order',
          package_id: o.packageId && validPkgIds.has(String(o.packageId)) ? String(o.packageId) : null,
          package_name: o.packageName ? String(o.packageName) : null,
          package_original_price_ngn: o.packageId ? Math.max(0, Math.round(Number(o.subtotalNgn) || 0)) : null,
          subtotal_ngn: Math.max(0, Math.round(Number(o.subtotalNgn) || 0)),
          instalment_surcharge_ngn: Math.max(0, Math.round(Number(o.instalmentSurchargeNgn) || 0)),
          delivery_fee_ngn: Math.max(0, Math.round(Number(o.deliveryFeeNgn) || 0)),
          installation_fee_ngn: Math.max(0, Math.round(Number(o.installationFeeNgn) || 0)),
          admin_charge_ngn: Math.max(0, Math.round(Number(o.adminChargeNgn) || 0)),
          total_amount_ngn: total,
          amount_paid_ngn: paid,
          outstanding_balance_ngn: outstanding,
          payment_plan: o.paymentPlan === 'instalment' ? 'instalment' : 'full',
          payment_frequency: rawFreq,
          duration_months: rawDuration,
          initial_deposit_ngn: Math.max(0, Math.round(Number(o.initialDepositNgn) || 0)),
          monthly_instalment_ngn: Math.max(0, Math.round(Number(o.monthlyInstalmentNgn) || 0)),
          is_legacy_migrated: true,
          approval_status: String(o.approvalStatus || 'NOT_REQUIRED'),
          approval_notes: String(o.approvalNotes || ''),
          approved_by: o.approvedBy ? String(o.approvedBy) : null,
          payment_status: String(o.paymentStatus || 'UNPAID'),
          order_status: String(o.orderStatus || 'AWAITING_PAYMENT'),
          delivery_authorized: deliveryAuthorized,
          delivery_address: String(o.deliveryAddress || ''),
          delivery_state: String(o.deliveryState || 'Oyo State'),
          delivery_branch: String(o.deliveryBranch || ''),
          accepted_policy_at: toIsoOrNull(o.acceptedPolicyAt) || createdIso,
          override_applied: overrideApplied,
          override_by: overrideApplied ? String(o.overrideBy || 'Super Admin') : null,
          override_reason: overrideApplied ? String(o.overrideReason) : null,
          refund_status: String(o.refundStatus || 'NONE'),
          refund_amount_ngn: Math.max(0, Math.round(Number(o.refundAmountNgn) || 0)),
          refund_requested_at: toIsoOrNull(o.refundRequestedAt),
          refund_notes: o.refundNotes ? String(o.refundNotes) : null,
          flash_sale_id: o.flashSaleId ? String(o.flashSaleId) : null,
          flash_sale_discount_ngn: Math.max(0, Math.round(Number(o.flashSaleDiscountNgn) || 0)),
          created_at: createdIso,
        });

        if (Array.isArray(o.items)) {
          for (const item of o.items as Array<Record<string, unknown>>) {
            const qty = Math.max(1, Math.round(Number(item.quantity) || 1));
            const unit = Math.max(0, Math.round(Number(item.unitPriceNgn) || 0));
            orderItemRows.push({
              id: deterministicUuid(`order_item:${oid}:${item.productId || item.name}:${qty}`),
              order_id: oid,
              product_id: item.productId && validProdIds.has(String(item.productId)) ? String(item.productId) : null,
              product_name: String(item.name || 'Solar Product'),
              model: String(item.model || ''),
              category: String(item.category || ''),
              quantity: qty,
              unit_price_ngn: unit,
              line_total_ngn: Math.max(0, Math.round(Number(item.lineTotalNgn ?? unit * qty) || 0)),
              created_at: createdIso,
            });
          }
        }

        if (o.paymentPlan === 'instalment' || (Array.isArray(o.schedule) && o.schedule.length > 0)) {
          const planId = `plan_${oid}`;
          const surcharge = Math.max(0, Math.round(Number(o.instalmentSurchargeNgn) || 0));
          const sub = Math.max(0, Math.round(Number(o.subtotalNgn) || 0));
          const markupPct = sub > 0 ? Number(((surcharge / sub) * 100).toFixed(2)) : 0;
          const planStatus = ['CANCELLED', 'REJECTED', 'REFUNDED'].includes(String(o.orderStatus || ''))
            ? 'CANCELLED'
            : outstanding === 0
              ? 'COMPLETED'
              : 'ACTIVE';
          planRows.push({
            id: planId,
            order_id: oid,
            user_id: profId,
            original_principal_ngn: sub,
            markup_percent: Math.max(0, markupPct),
            markup_amount_ngn: surcharge,
            total_payable_ngn: total,
            duration_months: rawDuration,
            initial_deposit_ngn: Math.max(0, Math.round(Number(o.initialDepositNgn) || 0)),
            monthly_amount_ngn: Math.max(0, Math.round(Number(o.monthlyInstalmentNgn) || 0)),
            amount_paid_ngn: paid,
            remaining_balance_ngn: outstanding,
            status: planStatus,
            is_legacy_migrated: true,
            next_due_date: o.nextPaymentDueDate ? toDateOnly(o.nextPaymentDueDate, createdIso) : null,
            created_at: createdIso,
          });
          if (Array.isArray(o.schedule)) {
            (o.schedule as Array<Record<string, unknown>>).forEach((ms, idx) => {
              const num = Math.min(52, Math.max(1, Number(ms.instalmentNumber) || idx + 1));
              const dueNgn = Math.max(0, Math.round(Number(ms.amountNgn) || 0));
              milestoneRows.push({
                id: `inst_${oid}_${num}`,
                plan_id: planId,
                order_id: oid,
                user_id: profId,
                instalment_number: num,
                label: String(ms.label || `Instalment ${num}`),
                due_date: toDateOnly(ms.dueDate, createdIso),
                amount_due_ngn: dueNgn,
                amount_paid_ngn: ms.status === 'PAID' ? dueNgn : 0,
                status: ms.status === 'PAID' ? 'PAID' : 'PENDING',
                paid_at: toIsoOrNull(ms.paidAt),
                payment_reference: ms.paymentReference ? String(ms.paymentReference) : null,
              });
            });
          }
        }

        const isReleased = outstanding === 0 || overrideApplied;
        const delStatus = ['CANCELLED', 'REJECTED', 'REFUNDED'].includes(String(o.orderStatus || ''))
          ? 'CANCELLED'
          : !isReleased
            ? 'LOCKED_UNPAID'
            : o.orderStatus === 'COMPLETED'
              ? 'DELIVERED'
              : o.deliveryScheduledDate
                ? 'DISPATCHED'
                : 'READY_FOR_DISPATCH';
        deliveryRows.push({
          order_id: oid,
          user_id: profId,
          recipient_name: String(o.customerName || 'OFFNOT Customer'),
          recipient_phone: String(o.customerPhone || ''),
          delivery_address: String(o.deliveryAddress || 'Branch Pickup / Delivery Pending'),
          delivery_state: String(o.deliveryState || 'Oyo State'),
          branch: String(o.deliveryBranch || ''),
          status: delStatus,
          scheduled_date: o.deliveryScheduledDate ? toDateOnly(o.deliveryScheduledDate, createdIso) : null,
          delivered_at: o.orderStatus === 'COMPLETED' ? toIsoOrNull(o.completedAt) || createdIso : null,
        });

        if (o.orderType === 'package_order' || o.installationScheduledDate) {
          const instStatus = ['CANCELLED', 'REJECTED', 'REFUNDED'].includes(String(o.orderStatus || ''))
            ? 'CANCELLED'
            : !isReleased
              ? 'LOCKED_UNPAID'
              : o.orderStatus === 'COMPLETED'
                ? 'COMPLETED'
                : 'SCHEDULED';
          installationRows.push({
            order_id: oid,
            user_id: profId,
            package_id: o.packageId && validPkgIds.has(String(o.packageId)) ? String(o.packageId) : null,
            scheduled_date: o.installationScheduledDate ? toDateOnly(o.installationScheduledDate, createdIso) : null,
            status: instStatus,
            completed_at: o.orderStatus === 'COMPLETED' ? toIsoOrNull(o.completedAt) || createdIso : null,
          });
        }
      }

      counts.orders = await upsertTable('orders', orderRows, 'id');
      counts.order_items = await upsertTable('order_items', orderItemRows, 'id');
      counts.instalment_plans = await upsertTable('instalment_plans', planRows, 'order_id');
      counts.instalment_payments = await upsertTable('instalment_payments', milestoneRows, 'id');
      counts.delivery_records = await upsertTable('delivery_records', deliveryRows, 'order_id');
      counts.installation_bookings = await upsertTable('installation_bookings', installationRows, 'order_id');

      const rawPayments = Array.isArray(backup.payments) ? (backup.payments as Array<Record<string, unknown>>) : [];
      const seenRefs = new Set<string>();
      const seenReceipts = new Set<string>();
      const paymentRows: Array<Record<string, unknown>> = [];
      for (const p of rawPayments) {
        const oid = String(p.orderId || '');
        if (!oid || !validOrderIds.has(oid)) continue;
        const profId =
          profileByFirebaseUid.get(String(p.userId || '')) ||
          profileByEmail.get(String(p.customerEmail || '').toLowerCase());
        if (!profId) continue;
        const pid = String(p.id || `pay_${crypto.randomUUID().replace(/-/g, '')}`);
        const amountNgn = Math.max(1, Math.round(Number(p.amountNgn) || 1));
        const baseRef = String(p.reference || `LEGACY-REF-${pid}`).slice(0, 120);
        const ref = seenRefs.has(baseRef) ? `${baseRef}-${pid}` : baseRef;
        seenRefs.add(ref);
        const baseRcpt = String(p.receiptNumber || `RCP-${pid}`).slice(0, 50);
        const rcpt = seenReceipts.has(baseRcpt) ? `${baseRcpt}-${pid}` : baseRcpt;
        seenReceipts.add(rcpt);
        paymentRows.push({
          id: pid,
          receipt_number: rcpt,
          reference: ref,
          order_id: oid,
          order_number: String(p.orderNumber || oid),
          user_id: profId,
          customer_name: String(p.customerName || 'OFFNOT Customer'),
          customer_email: String(p.customerEmail || '').toLowerCase(),
          amount_ngn: amountNgn,
          amount_kobo: amountNgn * 100,
          currency: 'NGN',
          method: ['paystack', 'bank_transfer', 'branch_cash', 'flutterwave'].includes(String(p.method))
            ? String(p.method)
            : 'paystack',
          channel: String(p.channel || p.method || 'online'),
          gateway_status: p.status === 'VERIFIED' ? 'success' : String(p.status || 'pending').toLowerCase(),
          status: ['INITIATED', 'PENDING_VERIFICATION', 'VERIFIED', 'FAILED', 'REFUNDED'].includes(String(p.status))
            ? String(p.status)
            : 'PENDING_VERIFICATION',
          instalment_number: Math.min(52, Math.max(1, Math.round(Number(p.instalmentNumber) || 1))),
          verified_by: p.verifiedBy ? String(p.verifiedBy) : null,
          verified_at:
            p.status === 'VERIFIED'
              ? toIsoOrNull(p.updatedAt) || toIsoOrNull(p.createdAt) || new Date().toISOString()
              : null,
          notes: String(p.notes || ''),
          created_at: toIsoOrNull(p.createdAt) || new Date().toISOString(),
        });
      }
      counts.payment_transactions = await upsertTable('payment_transactions', paymentRows, 'id');

      if (Array.isArray(backup.refunds)) {
        const refRows = (backup.refunds as Array<Record<string, unknown>>)
          .filter((r) => validOrderIds.has(String(r.orderId || '')) && profileByFirebaseUid.has(String(r.userId || '')))
          .map((r) => ({
            id: String(r.id),
            order_id: String(r.orderId),
            order_number: String(r.orderNumber || r.orderId),
            user_id: profileByFirebaseUid.get(String(r.userId)),
            customer_name: String(r.customerName || 'Customer'),
            customer_email: String(r.customerEmail || '').toLowerCase(),
            customer_phone: String(r.customerPhone || ''),
            amount_requested_ngn: Math.max(1, Math.round(Number(r.amountRequestedNgn) || 1)),
            reason: String(r.reason || 'Customer refund request'),
            bank_name: String(r.bankName || ''),
            account_number: String(r.accountNumber || ''),
            account_name: String(r.accountName || ''),
            status: ['REQUESTED', 'APPROVED', 'REFUNDED', 'DECLINED'].includes(String(r.status))
              ? String(r.status)
              : 'REQUESTED',
            admin_notes: String(r.adminNotes || ''),
            refund_reference: String(r.refundReference || ''),
            processed_by: String(r.processedBy || ''),
            created_at: toIsoOrNull(r.createdAt) || new Date().toISOString(),
          }));
        counts.refund_requests = await upsertTable('refund_requests', refRows, 'id');
      }

      if (Array.isArray(backup.notifications)) {
        const notifRows = (backup.notifications as Array<Record<string, unknown>>)
          .filter((n) => profileByFirebaseUid.has(String(n.userId || '')))
          .map((n) => ({
            id: String(n.id),
            user_id: profileByFirebaseUid.get(String(n.userId)),
            recipient_email: String(n.recipientEmail || ''),
            recipient_phone: String(n.recipientPhone || ''),
            type: String(n.type || 'SYSTEM_NOTICE'),
            title: String(n.title || 'OFFNOT ENERGY Notice'),
            message: String(n.message || ''),
            channel: ['in_app', 'email', 'whatsapp'].includes(String(n.channel)) ? String(n.channel) : 'in_app',
            status: ['SENT', 'QUEUED', 'LOGGED'].includes(String(n.status)) ? String(n.status) : 'LOGGED',
            order_id: n.orderId && validOrderIds.has(String(n.orderId)) ? String(n.orderId) : null,
            is_read: Boolean(n.isRead),
            read_at: toIsoOrNull(n.readAt),
            created_at: toIsoOrNull(n.createdAt) || new Date().toISOString(),
          }));
        counts.notifications = await upsertTable('notifications', notifRows, 'id');
      }

      if (Array.isArray(backup.reviews)) {
        const revRows = (backup.reviews as Array<Record<string, unknown>>)
          .filter((r) => profileByFirebaseUid.has(String(r.userId || '')))
          .map((r) => ({
            id: String(r.id),
            user_id: profileByFirebaseUid.get(String(r.userId)),
            customer_name: String(r.customerName || 'OFFNOT Customer'),
            location: String(r.location || 'Nigeria'),
            package_or_product: String(r.packageOrProduct || 'Solar System'),
            rating: Math.min(5, Math.max(1, Math.round(Number(r.rating) || 5))),
            quote: String(r.quote || ''),
            is_published: Boolean(r.isPublished),
            created_at: toIsoOrNull(r.createdAt) || new Date().toISOString(),
          }));
        counts.reviews = await upsertTable('reviews', revRows, 'id');
      }

      if (Array.isArray(backup.inquiries)) {
        const inqRows = (backup.inquiries as Array<Record<string, unknown>>).map((inq) => ({
          id: String(inq.id),
          name: String(inq.name || 'Customer'),
          email: String(inq.email || ''),
          phone: String(inq.phone || ''),
          branch: String(inq.branch || ''),
          service_type: String(inq.serviceType || ''),
          message: String(inq.message || ''),
          status: ['NEW', 'IN_PROGRESS', 'RESOLVED'].includes(String(inq.status)) ? String(inq.status) : 'NEW',
          created_at: toIsoOrNull(inq.createdAt) || new Date().toISOString(),
        }));
        counts.inquiries = await upsertTable('inquiries', inqRows, 'id');
      }

      if (Array.isArray(backup.banners)) {
        const bannerRows = (backup.banners as Array<Record<string, unknown>>).map((b) => ({
          id: String(b.id),
          title: String(b.title || 'OFFNOT ENERGY'),
          subtitle: String(b.subtitle || ''),
          cta_text: String(b.ctaText || 'Explore'),
          cta_route: String(b.ctaRoute || 'packages'),
          image_url: String(b.imageUrl || ''),
          theme_variant: String(b.themeVariant || 'emerald'),
          display_mode: String(b.displayMode || 'text_banner'),
          sort_order: Number(b.sortOrder) || 0,
          is_active: b.isActive !== false,
        }));
        counts.banners = await upsertTable('banners', bannerRows, 'id');
      }

      if (Array.isArray(backup.featuredSections)) {
        const featRows = (backup.featuredSections as Array<Record<string, unknown>>).map((f) => ({
          id: String(f.id),
          key: String(f.key || f.id),
          label: String(f.label || f.key || ''),
          image_url: String(f.imageUrl || ''),
        }));
        counts.featured_sections = await upsertTable('featured_sections', featRows, 'id');
      }

      res.json({ ok: true, counts });
    } catch (err) {
      res.status(500).json({
        error: 'MIGRATION_FAILED',
        message: err instanceof Error ? err.message : 'Unable to complete Firebase-to-Supabase migration.',
      });
    }
  });

  // Authoritative Admin Duration-Based Instalment Pricing Config Update + Immutable Audit Log
  app.post('/api/admin/pricing-config', async (req: Request, res: Response) => {
    try {
      let caller: VerifiedFirebaseUser;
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
      const isSuperAdminOwner =
        caller.email.toLowerCase() === 'francisgabriel932@gmail.com' && caller.emailVerified;
      const role = isSuperAdminOwner ? 'super_admin' : callerLookup.adminUser?.role || '';
      const isActiveStaff = isSuperAdminOwner
        ? true
        : Boolean(callerLookup.adminUser?.active && callerLookup.profile?.disabled !== true);

      let canEditSettings = ['super_admin', 'ceo', 'managing_director', 'manager'].includes(role);
      if (isActiveStaff && !canEditSettings && role) {
        const permRes = await fetchSupabaseRest<Array<{ can_edit_settings?: boolean }>>(
          `role_permissions?select=can_edit_settings&role=eq.${encodeURIComponent(role)}&limit=1`
        );
        canEditSettings = Boolean(
          permRes.ok && Array.isArray(permRes.data) && permRes.data[0]?.can_edit_settings
        );
      }

      if (!isActiveStaff || !canEditSettings) {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Only authorized OFFNOT management or Super Admin may modify instalment pricing rates.',
        });
        return;
      }

      const validation = validatePricingConfigInput(req.body?.instalmentPricingConfig);
      if (validation.valid === false) {
        res.status(400).json({ error: 'INVALID_PRICING_CONFIG', message: validation.message });
        return;
      }
      const nextConfig = validation.config;

      const currentSettingsRes = await fetchSupabaseRest<
        Array<{ id: string; instalment_pricing_config?: unknown }>
      >('store_settings?select=id,instalment_pricing_config&id=eq.storeConfig&limit=1');
      const currentRow =
        currentSettingsRes.ok && Array.isArray(currentSettingsRes.data)
          ? currentSettingsRes.data[0]
          : null;
      const prevConfig = normalizePricingConfig(
        (currentRow?.instalment_pricing_config || null) as Parameters<typeof normalizePricingConfig>[0]
      );

      const allowedDurations = APPROVED_MONTHLY_DURATIONS.filter(
        (m) => nextConfig.monthlyRates[String(m)]?.active
      );

      const updateRes = await fetchSupabaseRest('store_settings?id=eq.storeConfig', {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: {
          instalment_pricing_config: nextConfig,
          allowed_durations: allowedDurations.length > 0 ? allowedDurations : [1],
          default_initial_deposit_percent: 0,
          default_admin_charge_percent: 0,
          monthly_markup_percent: 0,
          grace_period_days: 0,
          updated_at: new Date().toISOString(),
        },
      });

      if (!updateRes.ok) {
        res.status(updateRes.status >= 400 && updateRes.status < 500 ? updateRes.status : 500).json({
          error: updateRes.code || 'PRICING_SAVE_FAILED',
          message: updateRes.message || 'Unable to save instalment pricing configuration.',
        });
        return;
      }

      const changeSummary = formatPricingDiffSummary(prevConfig, nextConfig);
      const nowIso = new Date().toISOString();

      await Promise.all([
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
        changeSummary,
        updatedAt: nowIso,
      });
    } catch (err) {
      res.status(500).json({
        error: 'PRICING_CONFIG_ERROR',
        message: err instanceof Error ? err.message : 'Unable to save pricing configuration.',
      });
    }
  });

  // Authoritative Server-Side Order Creation & Monetary Calculation
  app.post('/api/orders/checkout', async (req: Request, res: Response) => {
    try {
      let caller: VerifiedFirebaseUser;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (authErr) {
        const msg = authErr instanceof Error ? authErr.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }

      const idToken = (req.headers.authorization || '').slice(7).trim();
      if (
        await isUserSuspendedFromToken(
          caller.uid,
          caller.email,
          caller.emailVerified,
          idToken,
          caller.provider
        )
      ) {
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
      if (!profile?.id) {
        res.status(409).json({
          error: 'PROFILE_NOT_READY',
          message: 'Your customer profile is not ready yet. Please refresh and sign in again.',
        });
        return;
      }

      const body = (req.body ?? {}) as {
        orderMode?: 'package' | 'cart';
        packageId?: string;
        items?: Array<{ productId?: string; quantity?: number }>;
        paymentFrequency?: InstalmentFrequency;
        durationCount?: number;
        deliveryZoneIndex?: number;
        includeInstallation?: boolean;
        customerName?: string;
        customerPhone?: string;
        deliveryAddress?: string;
        deliveryBranch?: string;
        acceptedPolicy?: boolean;
        paymentMethod?: 'paystack' | 'flutterwave' | 'bank_transfer';
        transferReference?: string;
        flashSaleId?: string;
      };

      const orderMode = body.orderMode === 'package' ? 'package' : 'cart';
      const cleanName = typeof body.customerName === 'string'
        ? body.customerName.replace(/[\r\n]+/g, ' ').trim().slice(0, 120)
        : '';
      const cleanPhone = typeof body.customerPhone === 'string'
        ? body.customerPhone.replace(/[^\d+\-\s()]/g, '').trim().slice(0, 32)
        : '';
      const cleanAddress = typeof body.deliveryAddress === 'string'
        ? body.deliveryAddress.replace(/[\r\n]+/g, ' ').trim().slice(0, 350)
        : '';
      const cleanBranch = typeof body.deliveryBranch === 'string'
        ? body.deliveryBranch.replace(/[\r\n]+/g, ' ').trim().slice(0, 80)
        : 'Dugbe Branch';
      const paymentMethod =
        body.paymentMethod === 'flutterwave' || body.paymentMethod === 'bank_transfer'
          ? body.paymentMethod
          : 'paystack';
      const cleanTransferRef =
        typeof body.transferReference === 'string'
          ? body.transferReference.replace(/[\r\n]+/g, ' ').trim().slice(0, 120)
          : '';

      if (!cleanName) {
        res.status(400).json({ error: 'INVALID_NAME', message: 'Full name is required.' });
        return;
      }
      if (cleanPhone.replace(/\D/g, '').length < 5) {
        res.status(400).json({ error: 'INVALID_PHONE', message: 'Valid phone number is required.' });
        return;
      }
      if (cleanAddress.length < 3) {
        res.status(400).json({ error: 'INVALID_ADDRESS', message: 'Complete delivery address is required.' });
        return;
      }
      if (body.acceptedPolicy !== true) {
        res.status(400).json({
          error: 'POLICY_REQUIRED',
          message: 'You must accept the Pay Fully Before Delivery and Installation policy terms.',
        });
        return;
      }
      if (paymentMethod === 'bank_transfer' && cleanTransferRef.length < 4) {
        res.status(400).json({
          error: 'INVALID_TRANSFER_REF',
          message: 'Bank transfer reference (minimum 4 characters) is required.',
        });
        return;
      }

      const settingsRes = await fetchSupabaseRest<
        Array<{
          instalment_pricing_config?: unknown;
          min_product_instalment_ngn?: number;
        }>
      >('store_settings?select=instalment_pricing_config,min_product_instalment_ngn&id=eq.storeConfig&limit=1');
      const settingsRow = settingsRes.ok && Array.isArray(settingsRes.data) ? settingsRes.data[0] : null;
      const pricingConfig = normalizePricingConfig(
        (settingsRow?.instalment_pricing_config || null) as Parameters<typeof normalizePricingConfig>[0]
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

      const rateCheck = resolveApprovedServiceChargePercent(pricingConfig, rawFreq, rawDurationCount);
      if (!rateCheck.active) {
        res.status(400).json({
          error: 'DURATION_NOT_APPROVED',
          message:
            rawFreq === 'weekly'
              ? `${rawDurationCount}-week instalment plan is not currently active. Please choose an approved active duration (up to 16 weeks / 4 months).`
              : `${rawDurationCount}-month instalment plan is not currently active. Please choose an approved active duration (up to 4 months).`,
        });
        return;
      }

      const isInstaller = profile.account_type === 'installer';
      const SERVER_DELIVERY_ZONES = [
        { label: 'Branch Pickup (Free)', fee: 0, state: 'Oyo State' },
        { label: 'Ibadan Metropolis Delivery', fee: 15000, state: 'Oyo State' },
        { label: 'Oyo / Ogun / Lagos / Osun Express', fee: 35000, state: 'South West' },
        { label: 'Nationwide Logistics Delivery', fee: 65000, state: 'Nigeria Nationwide' },
      ];
      const zoneIdx =
        typeof body.deliveryZoneIndex === 'number' &&
        body.deliveryZoneIndex >= 0 &&
        body.deliveryZoneIndex < SERVER_DELIVERY_ZONES.length
          ? Math.floor(body.deliveryZoneIndex)
          : 0;
      const deliveryZone = SERVER_DELIVERY_ZONES[zoneIdx];

      let baseCatalogPriceNgn = 0;
      let originalCatalogSubtotalNgn = 0;
      let flashSaleDiscountNgn = 0;
      let appliedFlashSaleId: string | null = null;
      let deliveryFeeNgn = 0;
      let installationFeeNgn = 0;
      type ServerPackageRow = {
        id: string;
        name: string;
        price_ngn: number;
        is_published?: boolean;
        assigned_user_id?: string | null;
        allowed_durations?: number[] | null;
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
          res.status(400).json({ error: 'INVALID_PACKAGE', message: 'Valid solar package ID is required.' });
          return;
        }
        const pkgRes = await fetchSupabaseRest<ServerPackageRow[]>(
          `solar_packages?select=id,name,price_ngn,is_published,assigned_user_id,allowed_durations&id=eq.${encodeURIComponent(pkgId)}&limit=1`
        );
        packageRow = pkgRes.ok && Array.isArray(pkgRes.data) && pkgRes.data[0] ? pkgRes.data[0] : null;
        if (!packageRow) {
          res.status(404).json({ error: 'PACKAGE_NOT_FOUND', message: 'Selected solar package was not found.' });
          return;
        }
        const canAccessSpecial =
          packageRow.assigned_user_id && packageRow.assigned_user_id === profile.id;
        if (packageRow.is_published === false && !canAccessSpecial) {
          res.status(403).json({ error: 'PACKAGE_UNAVAILABLE', message: 'Selected solar package is not available.' });
          return;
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
          res.status(400).json({ error: 'INVALID_CART', message: 'Cart must contain between 1 and 50 items.' });
          return;
        }
        const qtyMap = new Map<string, number>();
        for (const it of rawItems) {
          const pid = typeof it?.productId === 'string' ? it.productId.trim() : '';
          const qty = Math.round(Number(it?.quantity) || 0);
          if (!pid || !/^[a-zA-Z0-9_.-]{1,128}$/.test(pid) || qty < 1 || qty > 100) {
            res.status(400).json({ error: 'INVALID_ITEM', message: 'Invalid product ID or quantity in cart.' });
            return;
          }
          qtyMap.set(pid, (qtyMap.get(pid) || 0) + qty);
        }
        const idsCsv = Array.from(qtyMap.keys())
          .map((id) => `"${id.replace(/"/g, '')}"`)
          .join(',');
        const prodRes = await fetchSupabaseRest<
          Array<{
            id: string;
            name: string;
            model?: string;
            category?: string;
            price_ngn: number;
            installer_price_ngn?: number | null;
            allow_instalment?: boolean;
            is_published?: boolean;
            inventory?: Array<{ stock_quantity?: number }> | { stock_quantity?: number } | null;
          }>
        >(
          `products?select=id,name,model,category,price_ngn,installer_price_ngn,allow_instalment,is_published,inventory(stock_quantity)&id=in.(${encodeURIComponent(
            idsCsv
          )})`
        );
        const rows = prodRes.ok && Array.isArray(prodRes.data) ? prodRes.data : [];
        const byId = new Map(rows.map((r) => [r.id, r]));

        let allAllowInstalment = true;
        for (const [pid, qty] of qtyMap.entries()) {
          const prod = byId.get(pid);
          if (!prod || prod.is_published === false) {
            res.status(400).json({ error: 'PRODUCT_UNAVAILABLE', message: `Product "${pid}" is no longer available.` });
            return;
          }
          const invObj = Array.isArray(prod.inventory) ? prod.inventory[0] : prod.inventory;
          const stockQty = invObj ? Math.max(0, Number(invObj.stock_quantity) || 0) : 99;
          if (stockQty < qty) {
            res.status(409).json({
              error: 'INSUFFICIENT_STOCK',
              message: `Only ${stockQty} unit(s) of ${prod.name} remaining in stock.`,
            });
            return;
          }
          if (prod.allow_instalment === false) {
            allAllowInstalment = false;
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
            res.status(400).json({
              error: 'INSTALMENT_NOT_ELIGIBLE',
              message: `Instalment plans require eligible items totaling at least ₦${minProductInstalmentNgn.toLocaleString('en-NG')}.`,
            });
            return;
          }
        }
        deliveryFeeNgn = deliveryZone.fee;
        installationFeeNgn = body.includeInstallation ? 50000 : 0;
      }

      const calc = computeAuthoritativeInstalmentPricing({
        originalPriceNgn: baseCatalogPriceNgn,
        paymentFrequency: rawFreq,
        durationCount: rawDurationCount,
        pricingConfig,
        feesNgn: deliveryFeeNgn + installationFeeNgn,
      });

      const orderId = `ord_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
      const orderNumber = `OFF-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`;
      const nowIso = new Date().toISOString();
      const isInstalmentOrder = rawFreq !== 'full';

      const orderRow = {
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
        original_product_price_ngn: calc.originalProductPriceNgn,
        approved_service_charge_percent: calc.approvedServiceChargePercent,
        service_charge_ngn: calc.serviceChargeNgn,
        pricing_snapshot: calc.snapshot,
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
        duration_count: calc.durationCount,
        initial_deposit_ngn: calc.firstInstalmentNgn,
        monthly_instalment_ngn: calc.perInstalmentNgn,
        approval_status: isInstalmentOrder ? 'APPROVED' : 'NOT_REQUIRED',
        approval_notes: isInstalmentOrder
          ? 'Auto-activated at checkout; full payment completion required before delivery/installation.'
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

      const insertOrderRes = await fetchSupabaseRest('orders', {
        method: 'POST',
        prefer: 'return=minimal',
        body: orderRow,
      });
      if (!insertOrderRes.ok) {
        res.status(insertOrderRes.status >= 400 && insertOrderRes.status < 500 ? insertOrderRes.status : 500).json({
          error: insertOrderRes.code || 'ORDER_CREATE_FAILED',
          message: insertOrderRes.message || 'Unable to create order record.',
        });
        return;
      }

      if (resolvedOrderItems.length > 0) {
        await fetchSupabaseRest('order_items', {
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

        for (const it of resolvedOrderItems) {
          await fetchSupabaseRest('rpc/reserve_product_inventory', {
            method: 'POST',
            body: { p_product_id: it.productId, p_quantity: it.quantity },
          });
        }
      }

      if (isInstalmentOrder) {
        const planId = `plan_${orderId}`;
        await fetchSupabaseRest('instalment_plans', {
          method: 'POST',
          prefer: 'return=minimal',
          body: {
            id: planId,
            order_id: orderId,
            user_id: profile.id,
            original_principal_ngn: calc.originalProductPriceNgn,
            markup_percent: calc.approvedServiceChargePercent,
            markup_amount_ngn: calc.serviceChargeNgn,
            total_payable_ngn: calc.totalPayableNgn,
            payment_frequency: calc.paymentFrequency,
            duration_months: calc.durationMonths,
            duration_count: calc.durationCount,
            initial_deposit_ngn: calc.firstInstalmentNgn,
            monthly_amount_ngn: calc.perInstalmentNgn,
            pricing_snapshot: calc.snapshot,
            amount_paid_ngn: 0,
            remaining_balance_ngn: calc.totalPayableNgn,
            status: 'ACTIVE',
            next_due_date: calc.nextPaymentDueDate,
          },
        });

        await fetchSupabaseRest('instalment_payments', {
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
      }

      await fetchSupabaseRest('delivery_records', {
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
          status: 'LOCKED_UNPAID',
        },
      });

      if (packageRow) {
        await fetchSupabaseRest('installation_bookings', {
          method: 'POST',
          prefer: 'return=minimal',
          body: {
            order_id: orderId,
            user_id: profile.id,
            package_id: packageRow.id,
            status: 'LOCKED_UNPAID',
          },
        });
      }

      const chargeNowNgn = calc.firstInstalmentNgn;
      if (paymentMethod === 'bank_transfer') {
        const paymentId = `pay_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
        const receiptNumber = `RCP-${String(Date.now()).slice(-7)}`;
        await fetchSupabaseRest('payment_transactions', {
          method: 'POST',
          prefer: 'return=minimal',
          body: {
            id: paymentId,
            receipt_number: receiptNumber,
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
      }

      res.status(201).json({
        ok: true,
        orderId,
        orderNumber,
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
      });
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
      let caller: VerifiedFirebaseUser;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (authErr) {
        const msg = authErr instanceof Error ? authErr.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }
      const pskInitToken = (req.headers.authorization || '').slice(7).trim();
      if (await isUserSuspendedFromToken(caller.uid, caller.email, caller.emailVerified, pskInitToken, caller.provider)) {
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
            'Paystack secret credentials are not configured yet. Set PAYSTACK_SECRET_KEY and VITE_PAYSTACK_PUBLIC_KEY in environment secrets, or submit a Direct Bank Transfer reference for Accounts verification.',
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

  // Flutterwave Payment Initialization (Authenticated)
  app.post('/api/payments/flutterwave/initialize', async (req: Request, res: Response) => {
    try {
      let caller: VerifiedFirebaseUser;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (authErr) {
        const msg = authErr instanceof Error ? authErr.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }
      const flwInitToken = (req.headers.authorization || '').slice(7).trim();
      if (await isUserSuspendedFromToken(caller.uid, caller.email, caller.emailVerified, flwInitToken, caller.provider)) {
        res.status(403).json({
          error: 'ACCOUNT_SUSPENDED',
          message: 'Your account is currently suspended. Please contact OFFNOT ENERGY Support.',
        });
        return;
      }

      const { email, customerName, amountNgn, orderId, orderNumber, instalmentNumber, callbackUrl } =
        req.body ?? {};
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
        res
          .status(400)
          .json({ error: 'INVALID_AMOUNT', message: 'Payment amount must be greater than zero.' });
        return;
      }
      if (typeof orderId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(orderId.trim())) {
        res.status(400).json({ error: 'INVALID_ORDER', message: 'Valid Order ID is required.' });
        return;
      }

      const secretKey = process.env.FLUTTERWAVE_SECRET_KEY?.trim();
      if (!secretKey) {
        res.status(503).json({
          error: 'FLUTTERWAVE_NOT_CONFIGURED',
          message:
            'Flutterwave secret credentials are not configured yet. Set FLUTTERWAVE_SECRET_KEY and VITE_FLUTTERWAVE_PUBLIC_KEY in environment secrets, or submit a Direct Bank Transfer reference.',
        });
        return;
      }

      const sbFlwInit = getSupabaseServerConfig();
      const trimmedFlwOrderId = orderId.trim();
      if (sbFlwInit.url && sbFlwInit.secretKey) {
        const orderCheck = await fetchSupabaseRest<
          Array<{ id: string; user_id?: string; order_status?: string }>
        >(`orders?select=id,user_id,order_status&id=eq.${encodeURIComponent(trimmedFlwOrderId)}&limit=1`);
        const existingOrder = orderCheck.ok && Array.isArray(orderCheck.data) ? orderCheck.data[0] : null;
        if (existingOrder) {
          const callerLookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, flwInitToken);
          const callerStaff = Boolean(callerLookup.adminUser?.active && callerLookup.profile?.disabled !== true);
          if (!callerStaff && existingOrder.user_id && callerLookup.profile?.id !== existingOrder.user_id) {
            res.status(403).json({ error: 'FORBIDDEN', message: 'You can only pay for your own orders.' });
            return;
          }
          if (existingOrder.order_status === 'CANCELLED' || existingOrder.order_status === 'REFUNDED') {
            res.status(409).json({ error: 'ORDER_NOT_PAYABLE', message: 'Cancelled or refunded orders cannot accept payments.' });
            return;
          }
        }
      }

      const txRef = `OFFNOT-FLW-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const safeRedirect = resolveSafeSameOriginCallback(callbackUrl, req);

      const response = await fetch('https://api.flutterwave.com/v3/payments', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secretKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          tx_ref: txRef,
          amount: Math.round(amountNgn),
          currency: 'NGN',
          redirect_url: safeRedirect,
          customer: {
            email: resolvedEmail,
            name: typeof customerName === 'string' && customerName.trim() ? customerName.trim().slice(0, 120) : 'OFFNOT Customer',
          },
          meta: {
            orderId: orderId.trim(),
            uid: caller.uid,
            orderNumber: typeof orderNumber === 'string' ? orderNumber.slice(0, 40) : '',
            instalmentNumber: typeof instalmentNumber === 'number' ? instalmentNumber : 1,
            merchant: 'OFFNOT ENERGY',
          },
          customizations: {
            title: 'OFFNOT ENERGY',
            description: `Solar Order ${typeof orderNumber === 'string' ? orderNumber.slice(0, 40) : orderId.trim()}`,
          },
        }),
      });

      const payload = (await response.json()) as {
        status?: string;
        message?: string;
        data?: { link?: string };
      };

      if (!response.ok || payload.status !== 'success' || !payload.data?.link) {
        res.status(502).json({
          error: 'FLUTTERWAVE_INIT_FAILED',
          message: payload.message || 'Unable to initialize Flutterwave transaction.',
        });
        return;
      }

      res.json({
        reference: txRef,
        authorizationUrl: payload.data.link,
      });
    } catch (error) {
      console.error('Flutterwave initialize error:', error instanceof Error ? error.message : 'Unexpected error');
      res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to initialize Flutterwave payment.' });
    }
  });

  // Paystack Server-Side Verification (Authenticated)
  app.post('/api/payments/paystack/verify', async (req: Request, res: Response) => {
    try {
      let caller: VerifiedFirebaseUser;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (authErr) {
        const msg = authErr instanceof Error ? authErr.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }
      const pskVerifyToken = (req.headers.authorization || '').slice(7).trim();
      if (await isUserSuspendedFromToken(caller.uid, caller.email, caller.emailVerified, pskVerifyToken, caller.provider)) {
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
                paystack_tx_id: payload.data.id ? String(payload.data.id) : null,
                gateway_payload: payload.data,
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

  // Flutterwave Server-Side Verification (Authenticated)
  app.post('/api/payments/flutterwave/verify', async (req: Request, res: Response) => {
    try {
      let caller: VerifiedFirebaseUser;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (authErr) {
        const msg = authErr instanceof Error ? authErr.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }
      const flwVerifyToken = (req.headers.authorization || '').slice(7).trim();
      if (await isUserSuspendedFromToken(caller.uid, caller.email, caller.emailVerified, flwVerifyToken, caller.provider)) {
        res.status(403).json({
          error: 'ACCOUNT_SUSPENDED',
          message: 'Your account is currently suspended. Please contact OFFNOT ENERGY Support.',
        });
        return;
      }

      const { transactionId, expectedAmountNgn } = req.body ?? {};
      if (
        (typeof transactionId !== 'string' && typeof transactionId !== 'number') ||
        !/^[a-zA-Z0-9_-]{3,80}$/.test(String(transactionId))
      ) {
        res.status(400).json({ error: 'INVALID_TRANSACTION_ID', message: 'Valid Flutterwave transaction ID is required.' });
        return;
      }
      if (typeof expectedAmountNgn !== 'number' || !Number.isFinite(expectedAmountNgn) || expectedAmountNgn <= 0) {
        res.status(400).json({ error: 'INVALID_AMOUNT', message: 'Expected NGN amount is required.' });
        return;
      }
      const keyRef = `flw:${String(transactionId)}`;
      if (processedReferences.has(keyRef)) {
        res.status(409).json({ error: 'DUPLICATE_TRANSACTION', message: 'This Flutterwave transaction has already been verified.' });
        return;
      }

      const secretKey = process.env.FLUTTERWAVE_SECRET_KEY?.trim();
      if (!secretKey) {
        res.status(503).json({
          error: 'FLUTTERWAVE_NOT_CONFIGURED',
          message: 'FLUTTERWAVE_SECRET_KEY is not configured on the server.',
        });
        return;
      }

      const response = await fetch(
        `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(String(transactionId))}/verify`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${secretKey}`,
          },
        }
      );

      const payload = (await response.json()) as {
        status?: string;
        message?: string;
        data?: {
          status: string;
          amount: number;
          currency: string;
          tx_ref: string;
          payment_type?: string;
          created_at?: string;
        };
      };

      if (!response.ok || payload.status !== 'success' || !payload.data) {
        res.status(502).json({
          error: 'FLUTTERWAVE_VERIFY_FAILED',
          message: payload.message || 'Flutterwave verification failed.',
        });
        return;
      }

      if (payload.data.status !== 'successful' || payload.data.currency !== 'NGN' || payload.data.amount < expectedAmountNgn) {
        res.status(402).json({
          error: 'PAYMENT_NOT_CONFIRMED',
          message: `Flutterwave returned status "${payload.data.status}" for ${payload.data.currency} ${payload.data.amount}.`,
        });
        return;
      }

      recordProcessedReference(keyRef);

      res.json({
        verified: true,
        reference: payload.data.tx_ref,
        amountNgn: payload.data.amount,
        channel: payload.data.payment_type || 'card',
        paidAt: payload.data.created_at || new Date().toISOString(),
        gatewayResponse: 'Successful',
      });
    } catch (error) {
      console.error('Flutterwave verify error:', error instanceof Error ? error.message : 'Unexpected error');
      res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to verify Flutterwave transaction.' });
    }
  });

  // Automated Email & Notification Dispatch (Authenticated: own email or verified active staff)
  app.post('/api/notifications/send', async (req: Request, res: Response) => {
    try {
      let caller: VerifiedFirebaseUser;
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
      if (await isUserSuspendedFromToken(caller.uid, caller.email, caller.emailVerified, idToken, caller.provider)) {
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
          idToken,
          caller.provider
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

      const resendKey = process.env.RESEND_API_KEY?.trim();
      const fromEmail =
        process.env.NOTIFICATION_FROM?.trim() ||
        process.env.NOTIFICATION_FROM_EMAIL?.trim() ||
        'OFFNOT ENERGY <onboarding@resend.dev>';

      if (resendKey) {
        const emailRes = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: fromEmail,
            to: [cleanRecipient],
            subject: safeSubject,
            html: `<div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:8px;">
              <h2 style="color:#15803d;margin-top:0;">OFFNOT ENERGY</h2>
              <p style="color:#334155;font-size:15px;line-height:1.6;">${escapeHtml(safeMessage).replace(/\n/g, '<br/>')}</p>
              <hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;"/>
              <p style="color:#64748b;font-size:12px;">Clean Energy, Stronger Tomorrow · Ibadan, Oyo State, Nigeria<br/>Customer Service: 07047053453 · offnotenergy@gmail.com</p>
            </div>`,
          }),
        });

        if (emailRes.ok) {
          res.json({ delivered: true, status: 'SENT' });
          return;
        }

        let providerErr = `Email provider returned HTTP ${emailRes.status}.`;
        try {
          const errJson = (await emailRes.json()) as { message?: string };
          if (errJson?.message) providerErr = errJson.message;
        } catch {
          // ignore JSON parse failure
        }
        res.json({
          delivered: false,
          status: 'LOGGED',
          note: `${providerErr} Notification recorded in Firestore activity log.`,
        });
        return;
      }

      res.json({
        delivered: false,
        status: 'LOGGED',
        note: 'Email provider key (RESEND_API_KEY) not configured; notification recorded in Firestore activity log.',
      });
    } catch (error) {
      console.error('Notification dispatch error:', error instanceof Error ? error.message : 'Unexpected error');
      res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Notification dispatch failed.' });
    }
  });

  // Automated Customer WhatsApp Welcome Dispatch (Customer Onboarding + Super Admin Test)
  app.post('/api/notifications/whatsapp-welcome', async (req: Request, res: Response) => {
    try {
      let verifiedUser: VerifiedFirebaseUser;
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
      } else if (await isUserSuspendedFromToken(verifiedUser.uid, verifiedUser.email, verifiedUser.emailVerified, idToken, verifiedUser.provider)) {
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
            note: 'Meta Cloud credentials (WHATSAPP_PROVIDER_TOKEN and Phone Number ID) are not configured yet; welcome recorded in Firestore log.',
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
            note: 'TERMII_API_KEY is not configured in environment secrets; welcome recorded in Firestore log.',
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
          note: 'WHATSAPP_WEBHOOK_URL is not configured in environment secrets; welcome recorded in Firestore log.',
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

      const resendKey = process.env.RESEND_API_KEY?.trim();
      const fromEmail =
        process.env.NOTIFICATION_FROM?.trim() ||
        process.env.NOTIFICATION_FROM_EMAIL?.trim() ||
        'OFFNOT ENERGY <onboarding@resend.dev>';

      if (!resendKey) {
        res.json({
          ok: true,
          emailConfigured: false,
          sentCount: 0,
          failedCount: 0,
          totalRecipients: validRecipients.length,
          note: 'RESEND_API_KEY is not configured yet; in-app notifications have been logged for customers.',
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

      const buildEmailPayload = (recipient: { email: string; name: string }) => ({
        from: fromEmail,
        to: [recipient.email],
        subject: safeSubject,
        html: `<div style="font-family:sans-serif;max-width:620px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;background:#ffffff;">
          <div style="display:inline-block;padding:4px 10px;border-radius:6px;background:#ecfdf5;color:#15803d;font-size:11px;font-weight:700;letter-spacing:0.06em;margin-bottom:12px;">${badgeLabel}</div>
          <h2 style="color:#0f172a;margin:0 0 12px 0;">OFFNOT ENERGY</h2>
          <p style="color:#334155;font-size:14px;margin:0 0 12px 0;">Dear ${escapeHtml(recipient.name)},</p>
          <p style="color:#334155;font-size:15px;line-height:1.65;margin:0 0 16px 0;">${escapeHtml(message.trim()).replace(/\n/g, '<br/>')}</p>
          <hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;"/>
          <p style="color:#64748b;font-size:12px;margin:0;">Clean Energy, Stronger Tomorrow · Dugbe &amp; Dalute Branches, Ibadan, Oyo State<br/>Customer Service: 07047053453 · offnotenergy@gmail.com</p>
        </div>`,
      });

      let sentCount = 0;
      let failedCount = 0;
      let lastProviderError = '';

      // Send in Resend batch chunks of up to 100 emails, with individual fallback if a batch fails
      for (let i = 0; i < validRecipients.length; i += 100) {
        const chunk = validRecipients.slice(i, i + 100);
        const batchPayload = chunk.map(buildEmailPayload);

        const batchRes = await fetch('https://api.resend.com/emails/batch', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(batchPayload),
        });

        if (batchRes.ok) {
          sentCount += chunk.length;
        } else {
          try {
            const errJson = (await batchRes.json()) as { message?: string };
            if (errJson?.message) lastProviderError = errJson.message;
          } catch {
            lastProviderError = `Resend batch returned HTTP ${batchRes.status}.`;
          }

          // Fall back to individual sends in mini-batches of 5 so valid addresses still succeed
          for (let j = 0; j < chunk.length; j += 5) {
            const mini = chunk.slice(j, j + 5);
            const results = await Promise.all(
              mini.map(async (recipient) => {
                try {
                  const singleRes = await fetch('https://api.resend.com/emails', {
                    method: 'POST',
                    headers: {
                      Authorization: `Bearer ${resendKey}`,
                      'Content-Type': 'application/json',
                    },
                    body: JSON.stringify(buildEmailPayload(recipient)),
                  });
                  if (singleRes.ok) return { ok: true as const };
                  const errBody = (await singleRes.json().catch(() => ({}))) as { message?: string };
                  return {
                    ok: false as const,
                    err: errBody?.message || `HTTP ${singleRes.status}`,
                  };
                } catch (err) {
                  return {
                    ok: false as const,
                    err: err instanceof Error ? err.message : 'Network error',
                  };
                }
              })
            );
            for (const r of results) {
              if (r.ok) {
                sentCount += 1;
              } else {
                failedCount += 1;
                if (r.err) lastProviderError = r.err;
              }
            }
          }
        }
      }

      res.json({
        ok: true,
        emailConfigured: true,
        sentCount,
        failedCount,
        totalRecipients: validRecipients.length,
        ...(lastProviderError ? { note: lastProviderError } : {}),
      });
    } catch (error) {
      console.error('Broadcast dispatch error:', error instanceof Error ? error.message : 'Unexpected error');
      res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Bulk broadcast failed.' });
    }
  });

  if (isProduction) {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.get('/', (req: Request, res: Response) => {
        const html = renderProductionHtmlWithConfig(distDir, req);
        if (html) {
          res.type('html').setHeader('Cache-Control', 'no-store').send(html);
        } else {
          res.status(404).send('Build output not found.');
        }
      });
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
      app.get('*', (req: Request, res: Response) => {
        if (req.path.startsWith('/api/')) {
          res.status(404).json({ error: 'API_NOT_FOUND' });
          return;
        }
        const html = renderProductionHtmlWithConfig(distDir, req);
        if (html) {
          res.type('html').setHeader('Cache-Control', 'no-store').send(html);
        } else {
          res.status(404).send('Build output not found.');
        }
      });
    }
  }

  return app;
}

async function startStandaloneServer() {
  const app = createApp();

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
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
