import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface OffnotRuntimePublicConfig {
  supabaseUrl?: string;
  supabasePublishableKey?: string;
  paystackPublicKey?: string;
  googleMapsApiKey?: string;
  publicSiteUrl?: string;
}

declare global {
  interface Window {
    __OFFNOT_RUNTIME_CONFIG__?: OffnotRuntimePublicConfig;
  }
}

const GLOBAL_CLIENT_KEY = '__offnot_supabase_client_singleton__';
const GLOBAL_CLIENT_FINGERPRINT_KEY = '__offnot_supabase_client_fp__';

function decodeJwtPayloadUnsafe(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + '='.repeat(padLen);
    const jsonStr = atob(padded);
    return JSON.parse(jsonStr) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function sanitizeSupabaseEnvValue(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/\\r|\\n/g, '')
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/[\r\n]+/g, '')
    .trim();
}

export function extractSupabaseUrlProjectRef(rawUrl: string): string {
  const clean = sanitizeSupabaseEnvValue(rawUrl).replace(/\/+$/, '');
  if (!clean) return '';
  try {
    const host = new URL(clean).hostname.toLowerCase();
    const match = /^([a-z0-9-]+)\.supabase\.(?:co|in)$/i.exec(host);
    return match ? match[1].toLowerCase() : '';
  } catch {
    return '';
  }
}

export function detectSupabaseKeyProjectMismatch(
  url: string,
  key: string
): { mismatch: boolean; urlRef: string; keyRef: string } {
  const cleanKey = sanitizeSupabaseEnvValue(key);
  const urlRef = extractSupabaseUrlProjectRef(url);
  if (!cleanKey || !cleanKey.startsWith('eyJ')) {
    return { mismatch: false, urlRef, keyRef: '' };
  }
  const payload = decodeJwtPayloadUnsafe(cleanKey);
  const keyRef = typeof payload?.ref === 'string' ? payload.ref.trim().toLowerCase() : '';
  return {
    mismatch: Boolean(urlRef && keyRef && urlRef !== keyRef),
    urlRef,
    keyRef,
  };
}

export function isSafeBrowserSupabaseKey(rawKey: string): boolean {
  const key = sanitizeSupabaseEnvValue(rawKey);
  if (!key) return false;
  const lower = key.toLowerCase();
  if (lower.startsWith('sb_secret_') || lower.includes('service_role')) {
    return false;
  }
  if (key.startsWith('eyJ')) {
    const payload = decodeJwtPayloadUnsafe(key);
    const role = typeof payload?.role === 'string' ? payload.role.toLowerCase() : '';
    if (role === 'service_role') {
      return false;
    }
  }
  return true;
}

function readViteEnv(): Record<string, string | boolean | undefined> {
  return ((import.meta as unknown as { env?: Record<string, string | boolean | undefined> }).env ?? {});
}

function readWindowRuntimeConfig(): OffnotRuntimePublicConfig {
  if (typeof window === 'undefined') return {};
  const cfg = window.__OFFNOT_RUNTIME_CONFIG__;
  return cfg && typeof cfg === 'object' ? cfg : {};
}

function readInitialSupabaseCredentials(): {
  url: string;
  key: string;
  keyFormat: 'publishable' | 'legacy_anon' | 'missing';
} {
  const viteEnv = readViteEnv();
  const runtimeCfg = readWindowRuntimeConfig();
  const buildUrl = sanitizeSupabaseEnvValue(viteEnv.VITE_SUPABASE_URL || '').replace(/\/+$/, '');
  const runtimeUrl = sanitizeSupabaseEnvValue(runtimeCfg.supabaseUrl || '').replace(/\/+$/, '');

  const buildPublishable = sanitizeSupabaseEnvValue(viteEnv.VITE_SUPABASE_PUBLISHABLE_KEY || '');
  const buildAnon = sanitizeSupabaseEnvValue(viteEnv.VITE_SUPABASE_ANON_KEY || '');
  const runtimePub = sanitizeSupabaseEnvValue(runtimeCfg.supabasePublishableKey || '');

  // Prefer server-injected runtime config cleanly if it is complete & self-consistent,
  // especially when build-time VITE_* vars are absent or mismatched across projects.
  const runtimeSafe =
    Boolean(runtimeUrl && runtimePub && isSafeBrowserSupabaseKey(runtimePub)) &&
    !detectSupabaseKeyProjectMismatch(runtimeUrl, runtimePub).mismatch;
  const buildCandidateKey =
    (buildPublishable && isSafeBrowserSupabaseKey(buildPublishable) ? buildPublishable : '') ||
    (buildAnon && isSafeBrowserSupabaseKey(buildAnon) ? buildAnon : '');
  const buildSafe =
    Boolean(buildUrl && buildCandidateKey) &&
    !detectSupabaseKeyProjectMismatch(buildUrl, buildCandidateKey).mismatch;

  const url = runtimeSafe && !buildSafe ? runtimeUrl : buildUrl || runtimeUrl;

  const orderedKeys = [
    ...(runtimeSafe && !buildSafe ? [runtimePub] : []),
    buildPublishable,
    runtimePub,
    buildAnon,
  ]
    .map((k) => sanitizeSupabaseEnvValue(k))
    .filter((k) => Boolean(k) && isSafeBrowserSupabaseKey(k));

  const matchedKey =
    orderedKeys.find((k) => !detectSupabaseKeyProjectMismatch(url, k).mismatch) || '';

  let keyFormat: 'publishable' | 'legacy_anon' | 'missing' = 'missing';
  if (matchedKey) {
    keyFormat = matchedKey.startsWith('sb_publishable_') ? 'publishable' : 'legacy_anon';
  }

  return { url, key: matchedKey, keyFormat };
}

function createOrReuseSingletonClient(url: string, key: string): SupabaseClient | null {
  const cleanUrl = sanitizeSupabaseEnvValue(url).replace(/\/+$/, '');
  const cleanKey = sanitizeSupabaseEnvValue(key);
  if (!cleanUrl || !cleanKey || !isSafeBrowserSupabaseKey(cleanKey)) return null;
  if (detectSupabaseKeyProjectMismatch(cleanUrl, cleanKey).mismatch) return null;

  const fingerprint = `${cleanUrl}::${cleanKey.slice(0, 24)}`;
  const globalBag = globalThis as unknown as {
    [GLOBAL_CLIENT_KEY]?: SupabaseClient;
    [GLOBAL_CLIENT_FINGERPRINT_KEY]?: string;
  };

  if (globalBag[GLOBAL_CLIENT_KEY] && globalBag[GLOBAL_CLIENT_FINGERPRINT_KEY] === fingerprint) {
    return globalBag[GLOBAL_CLIENT_KEY]!;
  }

  const client = createClient(cleanUrl, cleanKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: 'offnot_supabase_auth_v1',
    },
  });

  globalBag[GLOBAL_CLIENT_KEY] = client;
  globalBag[GLOBAL_CLIENT_FINGERPRINT_KEY] = fingerprint;
  return client;
}

const initial = readInitialSupabaseCredentials();

export let SUPABASE_URL: string = initial.url;
export let SUPABASE_KEY_FORMAT: 'publishable' | 'legacy_anon' | 'missing' = initial.keyFormat;
export let SUPABASE_ACTIVE_KEY_FP: string = initial.key ? initial.key.slice(0, 16) : '';
export let isSupabaseConfigured: boolean = Boolean(initial.url && initial.key);
export let supabase: SupabaseClient | null = createOrReuseSingletonClient(initial.url, initial.key);

const configListeners = new Set<() => void>();
let runtimeHydrationPromise: Promise<boolean> | null = null;
let runtimeHydrationSettled: boolean = isSupabaseConfigured;
export let publicConfigFetchFailed: boolean = false;

function notifyConfigListeners() {
  for (const fn of configListeners) {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  }
}

export function subscribeSupabaseConfig(listener: () => void): () => void {
  configListeners.add(listener);
  return () => {
    configListeners.delete(listener);
  };
}

export function isSupabaseHydrationPending(): boolean {
  return !isSupabaseConfigured && !runtimeHydrationSettled;
}

export function hasPublicConfigFetchFailed(): boolean {
  return !isSupabaseConfigured && publicConfigFetchFailed;
}

export function getGoogleMapsApiKey(): string {
  const viteEnv = readViteEnv();
  const buildKey = sanitizeSupabaseEnvValue(viteEnv.VITE_GOOGLE_MAPS_API_KEY || '');
  if (buildKey) return buildKey;
  return sanitizeSupabaseEnvValue(readWindowRuntimeConfig().googleMapsApiKey || '');
}

function isLocalhostOrigin(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1';
  } catch {
    return false;
  }
}

export function getCanonicalSiteOrigin(): string {
  const viteEnv = readViteEnv();
  const runtimeSite = sanitizeSupabaseEnvValue(readWindowRuntimeConfig().publicSiteUrl || '');
  const buildSite = sanitizeSupabaseEnvValue(viteEnv.VITE_PUBLIC_SITE_URL || '');
  const isProd = Boolean(viteEnv.PROD);
  for (const candidate of [runtimeSite, buildSite]) {
    if (!candidate) continue;
    try {
      const normalized = /^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`;
      const parsed = new URL(normalized);
      if (isProd && isLocalhostOrigin(parsed.origin)) continue;
      if (parsed.protocol === 'https:' || (!isProd && parsed.protocol === 'http:')) {
        return parsed.origin;
      }
    } catch {
      // skip invalid URL
    }
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    if (!isProd || !isLocalhostOrigin(window.location.origin)) {
      return window.location.origin;
    }
  }
  return '';
}

export function getAuthRedirectUrl(pathWithQuery = '/?route=auth'): string {
  const origin = getCanonicalSiteOrigin();
  const normalizedPath = pathWithQuery.startsWith('/') ? pathWithQuery : `/${pathWithQuery}`;
  return origin ? `${origin}${normalizedPath}` : normalizedPath;
}

async function hydrateSupabaseFromRuntimeEndpoint(forceRefresh: boolean): Promise<boolean> {
  if (!forceRefresh && isSupabaseConfigured && supabase) {
    publicConfigFetchFailed = false;
    runtimeHydrationSettled = true;
    return true;
  }
  if (typeof window === 'undefined') {
    runtimeHydrationSettled = true;
    return isSupabaseConfigured;
  }
  if (runtimeHydrationPromise) {
    return runtimeHydrationPromise;
  }

  runtimeHydrationPromise = (async () => {
    try {
      if (!forceRefresh) {
        const injected = readInitialSupabaseCredentials();
        if (injected.url && injected.key) {
          SUPABASE_URL = injected.url;
          SUPABASE_KEY_FORMAT = injected.keyFormat;
          SUPABASE_ACTIVE_KEY_FP = injected.key.slice(0, 16);
          supabase = createOrReuseSingletonClient(injected.url, injected.key);
          isSupabaseConfigured = Boolean(supabase);
          publicConfigFetchFailed = !supabase;
          runtimeHydrationSettled = true;
          notifyConfigListeners();
          return Boolean(supabase);
        }
      }

      const retryTimeouts = [3500, 5000, 6500];
      let cfg: OffnotRuntimePublicConfig | null = null;
      let fetchSucceeded = false;

      for (let attempt = 0; attempt < retryTimeouts.length; attempt++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), retryTimeouts[attempt]);
        try {
          const resp = await fetch('/api/public-config', {
            cache: 'no-store',
            signal: controller.signal,
          });
          if (resp.ok) {
            cfg = (await resp.json().catch(() => ({}))) as OffnotRuntimePublicConfig;
            fetchSucceeded = true;
            break;
          }
        } catch {
          // retry with bounded exponential backoff
        } finally {
          clearTimeout(timer);
        }
        if (attempt < retryTimeouts.length - 1) {
          await new Promise((resolve) => setTimeout(resolve, 250 * Math.pow(2, attempt)));
        }
      }

      publicConfigFetchFailed = !fetchSucceeded && !isSupabaseConfigured;

      if (cfg) {
        const remoteUrl = sanitizeSupabaseEnvValue(cfg.supabaseUrl).replace(/\/+$/, '');
        const remoteKey = sanitizeSupabaseEnvValue(cfg.supabasePublishableKey);
        const remotePaystack = sanitizeSupabaseEnvValue(cfg.paystackPublicKey);
        const remoteMaps = sanitizeSupabaseEnvValue(cfg.googleMapsApiKey);
        const remoteSite = sanitizeSupabaseEnvValue(cfg.publicSiteUrl);

        let validHttpsUrl = false;
        try {
          const parsed = new URL(remoteUrl);
          validHttpsUrl = parsed.protocol === 'https:';
        } catch {
          validHttpsUrl = false;
        }

        const remoteKeyValid =
          validHttpsUrl &&
          isSafeBrowserSupabaseKey(remoteKey) &&
          !detectSupabaseKeyProjectMismatch(remoteUrl, remoteKey).mismatch;

        window.__OFFNOT_RUNTIME_CONFIG__ = {
          ...readWindowRuntimeConfig(),
          ...(validHttpsUrl ? { supabaseUrl: remoteUrl } : {}),
          ...(remoteKeyValid ? { supabasePublishableKey: remoteKey } : {}),
          ...(remotePaystack && !remotePaystack.startsWith('sk_')
            ? { paystackPublicKey: remotePaystack }
            : {}),
          ...(remoteMaps ? { googleMapsApiKey: remoteMaps } : {}),
          ...(remoteSite ? { publicSiteUrl: remoteSite } : {}),
        };

        if (remoteKeyValid) {
          SUPABASE_URL = remoteUrl;
          SUPABASE_KEY_FORMAT = remoteKey.startsWith('sb_publishable_')
            ? 'publishable'
            : 'legacy_anon';
          SUPABASE_ACTIVE_KEY_FP = remoteKey.slice(0, 16);
          supabase = createOrReuseSingletonClient(remoteUrl, remoteKey);
          isSupabaseConfigured = Boolean(supabase);
          publicConfigFetchFailed = false;
        }
      }
    } catch {
      publicConfigFetchFailed = !isSupabaseConfigured;
    } finally {
      runtimeHydrationSettled = true;
      runtimeHydrationPromise = null;
      notifyConfigListeners();
    }
    return isSupabaseConfigured;
  })();

  return runtimeHydrationPromise;
}

export async function ensureSupabaseConfigured(): Promise<boolean> {
  return hydrateSupabaseFromRuntimeEndpoint(false);
}

export async function refreshSupabaseRuntimeConfig(): Promise<boolean> {
  return hydrateSupabaseFromRuntimeEndpoint(true);
}

export function getSupabaseClient(): SupabaseClient | null {
  return supabase;
}

export function getSupabaseClientOrThrow(): SupabaseClient {
  if (!supabase) {
    throw new Error('Authentication and database services are temporarily unavailable. Please try again shortly.');
  }
  return supabase;
}

export function getSupabaseConfigStatus() {
  let host = '';
  try {
    host = SUPABASE_URL ? new URL(SUPABASE_URL).host : '';
  } catch {
    host = '';
  }
  return {
    configured: isSupabaseConfigured,
    host,
    keyFormat: SUPABASE_KEY_FORMAT,
  };
}

export function isSupabaseSchemaMissingError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = String((err as { code?: unknown }).code || '');
  const message = String((err as { message?: unknown }).message || '');
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    message.includes('PGRST205') ||
    message.includes('schema cache') ||
    (message.includes('relation') && message.includes('does not exist'))
  );
}
