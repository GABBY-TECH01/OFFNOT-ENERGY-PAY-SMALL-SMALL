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

export function isSafeBrowserSupabaseKey(rawKey: string): boolean {
  const key = rawKey.trim();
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
  const runtimeCfg = readWindowRuntimeConfig();
  const buildUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const runtimeUrl = (runtimeCfg.supabaseUrl || '').trim().replace(/\/+$/, '');
  const url = buildUrl || runtimeUrl;

  const buildPublishable = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || '').trim();
  const buildAnon = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();
  const runtimePub = (runtimeCfg.supabasePublishableKey || '').trim();

  const candidateKey =
    (buildPublishable && isSafeBrowserSupabaseKey(buildPublishable) ? buildPublishable : '') ||
    (runtimePub && isSafeBrowserSupabaseKey(runtimePub) ? runtimePub : '') ||
    (buildAnon && isSafeBrowserSupabaseKey(buildAnon) ? buildAnon : '');

  let keyFormat: 'publishable' | 'legacy_anon' | 'missing' = 'missing';
  if (candidateKey) {
    keyFormat = candidateKey.startsWith('sb_publishable_') ? 'publishable' : 'legacy_anon';
  }

  return { url, key: candidateKey, keyFormat };
}

function createOrReuseSingletonClient(url: string, key: string): SupabaseClient | null {
  if (!url || !key || !isSafeBrowserSupabaseKey(key)) return null;

  const fingerprint = `${url}::${key.slice(0, 24)}`;
  const globalBag = globalThis as unknown as {
    [GLOBAL_CLIENT_KEY]?: SupabaseClient;
    [GLOBAL_CLIENT_FINGERPRINT_KEY]?: string;
  };

  if (globalBag[GLOBAL_CLIENT_KEY] && globalBag[GLOBAL_CLIENT_FINGERPRINT_KEY] === fingerprint) {
    return globalBag[GLOBAL_CLIENT_KEY]!;
  }

  const client = createClient(url, key, {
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
  const buildKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
  if (buildKey) return buildKey;
  return (readWindowRuntimeConfig().googleMapsApiKey || '').trim();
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
  const runtimeSite = (readWindowRuntimeConfig().publicSiteUrl || '').trim();
  const buildSite = (import.meta.env.VITE_PUBLIC_SITE_URL || '').trim();
  for (const candidate of [runtimeSite, buildSite]) {
    if (!candidate) continue;
    try {
      const normalized = /^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`;
      const parsed = new URL(normalized);
      if (import.meta.env.PROD && isLocalhostOrigin(parsed.origin)) continue;
      if (parsed.protocol === 'https:' || (!import.meta.env.PROD && parsed.protocol === 'http:')) {
        return parsed.origin;
      }
    } catch {
      // skip invalid URL
    }
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    if (!import.meta.env.PROD || !isLocalhostOrigin(window.location.origin)) {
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

export async function ensureSupabaseConfigured(): Promise<boolean> {
  if (isSupabaseConfigured && supabase) {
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
      // Re-check injected window config in case script executed right before hydration
      const injected = readInitialSupabaseCredentials();
      if (injected.url && injected.key) {
        SUPABASE_URL = injected.url;
        SUPABASE_KEY_FORMAT = injected.keyFormat;
        isSupabaseConfigured = true;
        supabase = createOrReuseSingletonClient(injected.url, injected.key);
        publicConfigFetchFailed = !supabase;
        runtimeHydrationSettled = true;
        notifyConfigListeners();
        return Boolean(supabase);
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

      publicConfigFetchFailed = !fetchSucceeded;

      if (cfg) {
        const remoteUrl =
          typeof cfg.supabaseUrl === 'string'
            ? cfg.supabaseUrl.trim().replace(/\/+$/, '')
            : '';
        const remoteKey =
          typeof cfg.supabasePublishableKey === 'string'
            ? cfg.supabasePublishableKey.trim()
            : '';

        let validHttpsUrl = false;
        try {
          const parsed = new URL(remoteUrl);
          validHttpsUrl = parsed.protocol === 'https:';
        } catch {
          validHttpsUrl = false;
        }

        window.__OFFNOT_RUNTIME_CONFIG__ = {
          ...readWindowRuntimeConfig(),
          ...(validHttpsUrl ? { supabaseUrl: remoteUrl } : {}),
          ...(isSafeBrowserSupabaseKey(remoteKey) ? { supabasePublishableKey: remoteKey } : {}),
          ...(typeof cfg.paystackPublicKey === 'string' && !cfg.paystackPublicKey.startsWith('sk_')
            ? { paystackPublicKey: cfg.paystackPublicKey }
            : {}),
          ...(typeof cfg.googleMapsApiKey === 'string'
            ? { googleMapsApiKey: cfg.googleMapsApiKey }
            : {}),
          ...(typeof cfg.publicSiteUrl === 'string' && cfg.publicSiteUrl
            ? { publicSiteUrl: cfg.publicSiteUrl }
            : {}),
        };

        if (validHttpsUrl && isSafeBrowserSupabaseKey(remoteKey)) {
          SUPABASE_URL = remoteUrl;
          SUPABASE_KEY_FORMAT = remoteKey.startsWith('sb_publishable_')
            ? 'publishable'
            : 'legacy_anon';
          supabase = createOrReuseSingletonClient(remoteUrl, remoteKey);
          isSupabaseConfigured = Boolean(supabase);
        }
      }
    } catch {
      publicConfigFetchFailed = !isSupabaseConfigured;
      // Keep graceful unconfigured state if backend runtime config is unreachable
    } finally {
      runtimeHydrationSettled = true;
      runtimeHydrationPromise = null;
      notifyConfigListeners();
    }
    return isSupabaseConfigured;
  })();

  return runtimeHydrationPromise;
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
