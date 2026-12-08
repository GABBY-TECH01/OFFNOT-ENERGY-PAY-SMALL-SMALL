import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const rawUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
const rawPublishableKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || '').trim();
const rawAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

const resolvedKey = rawPublishableKey || rawAnonKey;

export const SUPABASE_URL = rawUrl;
export const SUPABASE_KEY_FORMAT: 'publishable' | 'legacy_anon' | 'missing' = rawPublishableKey
  ? 'publishable'
  : rawAnonKey
    ? 'legacy_anon'
    : 'missing';

export const isSupabaseConfigured = Boolean(rawUrl && resolvedKey);

const GLOBAL_CLIENT_KEY = '__offnot_supabase_client_singleton__';

function buildSingletonClient(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null;

  const globalBag = globalThis as unknown as Record<string, SupabaseClient | undefined>;
  if (globalBag[GLOBAL_CLIENT_KEY]) {
    return globalBag[GLOBAL_CLIENT_KEY]!;
  }

  const client = createClient(rawUrl, resolvedKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: 'offnot_supabase_auth_v1',
    },
  });

  globalBag[GLOBAL_CLIENT_KEY] = client;
  return client;
}

export const supabase: SupabaseClient | null = buildSingletonClient();

export function getSupabaseClientOrThrow(): SupabaseClient {
  if (!supabase) {
    throw new Error(
      'Supabase connection is not configured. Check VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.'
    );
  }
  return supabase;
}

export function getSupabaseConfigStatus() {
  let host = '';
  try {
    host = rawUrl ? new URL(rawUrl).host : '';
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
