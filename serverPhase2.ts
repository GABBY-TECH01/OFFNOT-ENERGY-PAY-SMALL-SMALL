import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import type { Express, Request, Response } from 'express';
import nodemailer from 'nodemailer';
import { isOfficialStaffEmail, isSuperAdminEmail } from './src/shared/staffIdentity.ts';
import {
  createPhase4Helpers,
  normalizeReferralCodeInput,
  type ResolvedReferralValidationResult,
} from './serverPhase4.ts';

export const MANAGEMENT_ROLES = ['super_admin', 'ceo', 'managing_director', 'manager'] as const;
export const PAYMENT_AND_REFUND_ROLES = [
  'super_admin',
  'ceo',
  'managing_director',
  'manager',
  'accounts_staff',
] as const;
export const OFFICIAL_PUBLIC_PRODUCTION_URL = 'https://www.offnotenergy.com';
export const OFFICIAL_SUPPORT_EMAIL = 'offnotenergy@gmail.com';
export const OFFICIAL_SUPPORT_PHONE = '07047053453';

export interface Phase2ServerDeps {
  getSupabaseServerConfig: () => {
    url: string;
    publishableKey: string;
    secretKey: string;
    secretFormat: string;
  };
  fetchSupabaseRest: <T>(
    pathAndQuery: string,
    options?: {
      method?: string;
      bearerToken?: string;
      body?: unknown;
      prefer?: string;
      useSecret?: boolean;
      timeoutMs?: number;
    }
  ) => Promise<{ ok: boolean; status: number; code?: string; message?: string; data: T | null }>;
  verifyCallerFromRequest: (req: Request) => Promise<{
    uid: string;
    email: string;
    emailVerified: boolean;
    displayName?: string;
  }>;
  lookupSupabaseStaffAndProfile: (
    authUserId: string,
    email: string,
    idToken: string,
    options?: { emailVerified?: boolean; displayName?: string }
  ) => Promise<{
    schemaReady: boolean;
    profile: {
      id: string;
      email?: string | null;
      disabled?: boolean;
      display_name?: string;
      phone?: string;
      account_type?: string;
      waitlist_status?: string;
    } | null;
    adminUser: {
      id?: string;
      role: string;
      active: boolean;
      branch?: string;
      display_name?: string;
      email?: string;
      can_register_customers?: boolean;
    } | null;
  }>;
  isSchemaCacheMissingColumnError: (
    res: { ok?: boolean; code?: string; message?: string; status?: number },
    columnName?: string
  ) => boolean;
  buildSupabaseAdminHeaders: (
    secretKey: string,
    extra?: Record<string, string>
  ) => Record<string, string>;
  findSupabaseAuthUserByEmail: (email: string) => Promise<{
    id: string;
    email?: string;
  } | null>;
  escapeHtml: (text: string) => string;
  isValidEmail: (email: unknown) => email is string;
  normalizePhoneE164Digits: (raw: string) => string;
}

export function getCanonicalCustomerUrl(req?: Request): string {
  const isPreviewOrLocalHost = (host: string): boolean => {
    const h = host.toLowerCase();
    return (
      !h ||
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h.endsWith('.vercel.app') ||
      h.endsWith('.run.app') ||
      h.includes('aistudio') ||
      h.includes('googleusercontent')
    );
  };

  const candidates = [
    process.env.PUBLIC_SITE_URL,
    process.env.VITE_PUBLIC_SITE_URL,
    process.env.APP_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
  ];
  for (const raw of candidates) {
    const val = (raw || '').trim();
    if (!val) continue;
    const normalized = /^https?:\/\//i.test(val) ? val : `https://${val}`;
    try {
      const parsed = new URL(normalized);
      const host = parsed.hostname.toLowerCase();
      if (isPreviewOrLocalHost(host)) continue;
      if (parsed.protocol === 'https:') {
        return host === 'offnotenergy.com' || host === 'www.offnotenergy.com'
          ? OFFICIAL_PUBLIC_PRODUCTION_URL
          : parsed.origin;
      }
    } catch {
      // skip invalid
    }
  }
  if (req) {
    const forwardedProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
      .split(',')[0]
      .trim();
    const forwardedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const hostName = forwardedHost.split(':')[0];
    if (!isPreviewOrLocalHost(hostName) && forwardedProto === 'https') {
      if (hostName === 'www.offnotenergy.com' || hostName === 'offnotenergy.com') {
        return OFFICIAL_PUBLIC_PRODUCTION_URL;
      }
      return `${forwardedProto}://${forwardedHost}`;
    }
  }
  return OFFICIAL_PUBLIC_PRODUCTION_URL;
}

const COMMON_EMAIL_TYPO_DOMAINS: Record<string, string> = {
  'gmial.com': 'gmail.com',
  'gmal.com': 'gmail.com',
  'gamil.com': 'gmail.com',
  'gnail.com': 'gmail.com',
  'gmai.com': 'gmail.com',
  'gmail.co': 'gmail.com',
  'yaho.com': 'yahoo.com',
  'yahooo.com': 'yahoo.com',
  'yhoo.com': 'yahoo.com',
  'hotnail.com': 'hotmail.com',
  'hotmial.com': 'hotmail.com',
  'outlok.com': 'outlook.com',
  'outllok.com': 'outlook.com',
  'icoud.com': 'icloud.com',
};

const BLOCKED_FAKE_OR_DISPOSABLE_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'test.com',
  'invalid.com',
  'localhost',
  'mailinator.com',
  'yopmail.com',
  'tempmail.com',
  'guerrillamail.com',
  '10minutemail.com',
  'trashmail.com',
  'fakeinbox.com',
  'sharklasers.com',
  'dispostable.com',
  'maildrop.cc',
]);

export async function verifyEmailDomainDeliverable(
  rawEmail: string
): Promise<{ valid: boolean; normalizedEmail: string; reason?: string }> {
  const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 160) {
    return {
      valid: false,
      normalizedEmail: email,
      reason: 'Please enter a valid email address.',
    };
  }
  const atIdx = email.lastIndexOf('@');
  const domain = email.slice(atIdx + 1);
  if (!domain || !domain.includes('.') || domain.startsWith('.') || domain.endsWith('.')) {
    return {
      valid: false,
      normalizedEmail: email,
      reason: 'Please enter a valid email domain (e.g. name@gmail.com).',
    };
  }

  const typoSuggestion = COMMON_EMAIL_TYPO_DOMAINS[domain];
  if (typoSuggestion) {
    return {
      valid: false,
      normalizedEmail: email,
      reason: `Did you mean "${email.slice(0, atIdx + 1)}${typoSuggestion}"? Please correct your email address before continuing.`,
    };
  }

  if (BLOCKED_FAKE_OR_DISPOSABLE_DOMAINS.has(domain)) {
    return {
      valid: false,
      normalizedEmail: email,
      reason: 'Temporary or placeholder email domains are not accepted. Please use your active email address.',
    };
  }

  try {
    const mxRecords = await Promise.race([
      dns.resolveMx(domain),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(Object.assign(new Error('DNS_TIMEOUT'), { code: 'ETIMEOUT' })), 2500)
      ),
    ]);
    const validMx = Array.isArray(mxRecords) && mxRecords.some((r) => Boolean(r.exchange && r.exchange.trim()));
    if (!validMx) {
      return {
        valid: false,
        normalizedEmail: email,
        reason: 'This email domain cannot receive emails. Please double-check your email address.',
      };
    }
    return { valid: true, normalizedEmail: email };
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'ENOTFOUND' || code === 'ENODATA' || code === 'SERVFAIL' || code === 'REFUSED') {
      // Check A record fallback ONLY for ENODATA (RFC allows A-record mail fallback); ENOTFOUND means domain doesn't exist
      if (code === 'ENODATA') {
        try {
          const aRecords = await Promise.race([
            dns.resolve4(domain),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error('DNS_TIMEOUT')), 1500)
            ),
          ]);
          if (Array.isArray(aRecords) && aRecords.length > 0) {
            return { valid: true, normalizedEmail: email };
          }
        } catch {
          // fall through to invalid domain error
        }
      }
      return {
        valid: false,
        normalizedEmail: email,
        reason: 'That email domain could not be verified or does not exist. Please check your email address.',
      };
    }
    // Transient DNS timeouts shouldn't block valid users
    return { valid: true, normalizedEmail: email };
  }
}

interface SmtpServerConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}

export function sanitizeEmailEnvVar(raw?: string): string {
  let val = typeof raw === 'string' ? raw.trim() : '';
  while (
    (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
    (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
  ) {
    val = val.slice(1, -1).trim();
  }
  return val.replace(/[\r\n]+/g, '').trim();
}

export function sanitizeResendApiKey(raw?: string): string {
  let key = sanitizeEmailEnvVar(raw);
  if (/^bearer\s+/i.test(key)) {
    key = key.replace(/^bearer\s+/i, '').trim();
  }
  return key;
}

export function resolveSmtpTlsConfig(
  rawPort?: string,
  rawSecure?: string
): { port: number; secure: boolean; requireTLS: boolean } {
  const cleanPort = sanitizeEmailEnvVar(rawPort);
  const parsedPort = Number.parseInt(cleanPort, 10);
  const port = Number.isFinite(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 587;
  // Port 465 MUST use implicit TLS (secure: true); port 587 MUST use STARTTLS (secure: false, requireTLS: true)
  if (port === 465) {
    return { port: 465, secure: true, requireTLS: false };
  }
  if (port === 587) {
    return { port: 587, secure: false, requireTLS: true };
  }
  const cleanSecure = sanitizeEmailEnvVar(rawSecure).toLowerCase();
  const secure = cleanSecure === 'true';
  return { port, secure, requireTLS: !secure };
}

export function sanitizeEmailErrorForClient(rawError: string): string {
  const clean = String(rawError || '').trim();
  const lower = clean.toLowerCase();
  if (!clean) {
    return 'Email delivery is temporarily unavailable. Please try again shortly or contact support.';
  }
  if (
    lower.includes('wrong version number') ||
    lower.includes('ssl routines') ||
    lower.includes('tls_validate_record_header') ||
    lower.includes('ssl/record/methods') ||
    lower.includes('self-signed certificate') ||
    lower.includes('econnrefused') ||
    lower.includes('etimedout') ||
    lower.includes('enotfound') ||
    lower.includes('ehostunreach') ||
    lower.includes('greeting never received')
  ) {
    return 'SMTP mail server connection failed (TLS/port or host unreachable). Please verify SMTP_HOST, SMTP_PORT (465 for SSL or 587 for STARTTLS), and mail server credentials.';
  }
  if (
    lower.includes('domain') ||
    lower.includes('not verified') ||
    lower.includes('testing emails')
  ) {
    return 'Sender email domain is not verified in Resend yet. Verify your sender domain in Resend or configure valid Gmail/SMTP credentials.';
  }
  if (
    lower.includes('api key is invalid') ||
    lower.includes('invalid api key') ||
    lower.includes('535') ||
    lower.includes('authentication failed') ||
    lower.includes('invalid login') ||
    lower.includes('username and password not accepted') ||
    lower.includes('unauthorized')
  ) {
    return 'Email service credentials could not be authenticated. Please check RESEND_API_KEY or SMTP credentials in server settings.';
  }
  return 'Unable to deliver verification email right now. Please try again shortly or contact OFFNOT ENERGY support.';
}

export interface SmtpServerConfigWithTls extends SmtpServerConfig {
  requireTLS: boolean;
}

export function getSmtpServerConfig(): SmtpServerConfigWithTls | null {
  const gmailPass = sanitizeEmailEnvVar(process.env.GMAIL_APP_PASSWORD);
  const gmailUser = sanitizeEmailEnvVar(
    process.env.GMAIL_USER || process.env.SMTP_USER || OFFICIAL_SUPPORT_EMAIL
  );
  const configuredFrom = sanitizeEmailEnvVar(
    process.env.EMAIL_FROM ||
      process.env.SMTP_FROM ||
      process.env.NOTIFICATION_FROM ||
      process.env.NOTIFICATION_FROM_EMAIL
  );

  if (gmailPass && gmailUser) {
    const cleanPass = gmailPass.replace(/\s+/g, '');
    const useGmailFrom =
      configuredFrom && configuredFrom.toLowerCase().includes(gmailUser.toLowerCase())
        ? configuredFrom
        : `OFFNOT ENERGY <${gmailUser}>`;
    const host = sanitizeEmailEnvVar(process.env.SMTP_HOST) || 'smtp.gmail.com';
    const rawPort = sanitizeEmailEnvVar(process.env.SMTP_PORT) || '465';
    const tls = resolveSmtpTlsConfig(rawPort, process.env.SMTP_SECURE);
    return {
      host,
      port: tls.port,
      secure: tls.secure,
      requireTLS: tls.requireTLS,
      user: gmailUser,
      pass: cleanPass,
      from: useGmailFrom,
    };
  }

  const host = sanitizeEmailEnvVar(process.env.SMTP_HOST);
  const user = sanitizeEmailEnvVar(process.env.SMTP_USER);
  const pass = sanitizeEmailEnvVar(process.env.SMTP_PASS);
  if (host && user && pass) {
    const rawPort = sanitizeEmailEnvVar(process.env.SMTP_PORT) || '587';
    const tls = resolveSmtpTlsConfig(rawPort, process.env.SMTP_SECURE);
    const from = configuredFrom || `OFFNOT ENERGY <${user}>`;
    return {
      host,
      port: tls.port,
      secure: tls.secure,
      requireTLS: tls.requireTLS,
      user,
      pass,
      from,
    };
  }
  return null;
}

export function isServerEmailConfigured(): boolean {
  return Boolean(sanitizeResendApiKey(process.env.RESEND_API_KEY) || getSmtpServerConfig());
}

let cachedResendVerifiedDomain: { fetchedAt: number; domain: string | null } = {
  fetchedAt: 0,
  domain: null,
};

async function findResendVerifiedDomain(resendKey: string): Promise<string | null> {
  if (Date.now() - cachedResendVerifiedDomain.fetchedAt < 5 * 60 * 1000) {
    return cachedResendVerifiedDomain.domain;
  }
  try {
    const resp = await fetch('https://api.resend.com/domains', {
      headers: { Authorization: `Bearer ${resendKey}` },
    });
    if (!resp.ok) {
      cachedResendVerifiedDomain = { fetchedAt: Date.now(), domain: null };
      return null;
    }
    const payload = (await resp.json().catch(() => ({}))) as {
      data?: Array<{ name?: string; status?: string }>;
    };
    const verified = (payload.data || []).find(
      (d) => typeof d.name === 'string' && d.status === 'verified'
    );
    const domain = verified?.name ? verified.name.trim() : null;
    cachedResendVerifiedDomain = { fetchedAt: Date.now(), domain };
    return domain;
  } catch {
    return null;
  }
}

const EPHEMERAL_UNSUBSCRIBE_FALLBACK_KEY = crypto.randomBytes(32).toString('hex');

function getMarketingUnsubscribeSigningKey(): string {
  const raw =
    process.env.UNSUBSCRIBE_SECRET?.trim() ||
    process.env.VERIFICATION_SECRET?.trim() ||
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    EPHEMERAL_UNSUBSCRIBE_FALLBACK_KEY;
  return crypto.createHash('sha256').update(`offnot-marketing-unsub-v1:${raw}`).digest('hex');
}

export function createMarketingUnsubscribeToken(email: string): string {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const payload = Buffer.from(JSON.stringify({ email: cleanEmail, t: 'unsub' }), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getMarketingUnsubscribeSigningKey())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyMarketingUnsubscribeToken(
  token: string
): { ok: boolean; email?: string; reason?: string } {
  if (!token || typeof token !== 'string') {
    return { ok: false, reason: 'Missing unsubscribe token.' };
  }
  const parts = token.trim().split('.');
  if (parts.length !== 2) {
    return { ok: false, reason: 'Invalid unsubscribe link.' };
  }
  const [payloadB64, sigB64] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getMarketingUnsubscribeSigningKey())
    .update(payloadB64)
    .digest('base64url');
  const a = Buffer.from(sigB64);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: 'Invalid or expired unsubscribe link.' };
  }
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      email?: string;
      t?: string;
    };
    const cleanEmail = typeof parsed.email === 'string' ? parsed.email.trim().toLowerCase() : '';
    if (parsed.t !== 'unsub' || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      return { ok: false, reason: 'Invalid unsubscribe link.' };
    }
    return { ok: true, email: cleanEmail };
  } catch {
    return { ok: false, reason: 'Invalid unsubscribe link.' };
  }
}

export function buildMarketingUnsubscribeUrl(email: string, req?: Request): string {
  const token = createMarketingUnsubscribeToken(email);
  return `${getCanonicalCustomerUrl(req)}/api/marketing/unsubscribe?token=${encodeURIComponent(token)}`;
}

async function sendViaResendSingle(
  resendKey: string,
  from: string,
  to: string,
  subject: string,
  html: string,
  replyTo?: string,
  headers?: Record<string, string>
): Promise<{ ok: boolean; status: number; message?: string }> {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${resendKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject,
      html,
      ...(replyTo ? { reply_to: replyTo } : {}),
      ...(headers && Object.keys(headers).length > 0 ? { headers } : {}),
    }),
  });
  if (res.ok) {
    return { ok: true, status: res.status };
  }
  const errJson = (await res.json().catch(() => ({}))) as { message?: string };
  return {
    ok: false,
    status: res.status,
    message: errJson.message || `Resend HTTP ${res.status}`,
  };
}

export async function dispatchServerEmail(params: {
  to: string;
  subject: string;
  html: string;
  listUnsubscribeUrl?: string;
}): Promise<{ delivered: boolean; status: 'SENT' | 'QUEUED' | 'FAILED'; provider: string; error?: string }> {
  const smtpCfg = getSmtpServerConfig();
  const resendKey = sanitizeResendApiKey(process.env.RESEND_API_KEY);
  const configuredFrom = sanitizeEmailEnvVar(
    process.env.EMAIL_FROM ||
      process.env.NOTIFICATION_FROM ||
      process.env.NOTIFICATION_FROM_EMAIL
  );
  const emailHeaders: Record<string, string> | undefined = params.listUnsubscribeUrl
    ? {
        'List-Unsubscribe': `<${params.listUnsubscribeUrl}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      }
    : undefined;

  let lastError = '';
  let triedProvider = false;

  // 1. Try Resend if API key is present
  if (resendKey) {
    triedProvider = true;
    const initialFrom = configuredFrom || 'OFFNOT ENERGY <onboarding@resend.dev>';
    try {
      let attempt = await sendViaResendSingle(
        resendKey,
        initialFrom,
        params.to,
        params.subject,
        params.html,
        OFFICIAL_SUPPORT_EMAIL,
        emailHeaders
      );
      if (attempt.ok) {
        return { delivered: true, status: 'SENT', provider: 'resend' };
      }

      const msgLower = String(attempt.message || '').toLowerCase();
      // Auto-recover if configured sender uses an unverified domain (e.g. from .env.example)
      if (
        !attempt.ok &&
        (attempt.status === 403 || attempt.status === 422) &&
        (msgLower.includes('domain') || msgLower.includes('not verified'))
      ) {
        const verifiedDomain = await findResendVerifiedDomain(resendKey);
        const fallbackSenders: string[] = [];
        if (verifiedDomain) {
          fallbackSenders.push(`OFFNOT ENERGY <noreply@${verifiedDomain}>`);
        }
        if (!initialFrom.toLowerCase().includes('onboarding@resend.dev')) {
          fallbackSenders.push('OFFNOT ENERGY <onboarding@resend.dev>');
        }
        for (const fallbackFrom of fallbackSenders) {
          attempt = await sendViaResendSingle(
            resendKey,
            fallbackFrom,
            params.to,
            params.subject,
            params.html,
            OFFICIAL_SUPPORT_EMAIL,
            emailHeaders
          );
          if (attempt.ok) {
            return { delivered: true, status: 'SENT', provider: 'resend' };
          }
        }
      }
      lastError = attempt.message || `Resend HTTP ${attempt.status}`;
      console.error('[email] Resend delivery attempt failed:', lastError);
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Resend email network failure';
      console.error('[email] Resend transport error:', lastError);
    }
  }

  // 2. Try SMTP / Gmail transport (either primary when Resend absent, or fallback when Resend fails)
  if (smtpCfg) {
    triedProvider = true;
    try {
      const transporter = nodemailer.createTransport({
        host: smtpCfg.host,
        port: smtpCfg.port,
        secure: smtpCfg.secure,
        ...(smtpCfg.requireTLS ? { requireTLS: true } : {}),
        auth: {
          user: smtpCfg.user,
          pass: smtpCfg.pass,
        },
        connectionTimeout: 8000,
        greetingTimeout: 8000,
        socketTimeout: 10000,
      });
      await transporter.sendMail({
        from: smtpCfg.from,
        to: params.to,
        replyTo: OFFICIAL_SUPPORT_EMAIL,
        subject: params.subject,
        html: params.html,
        ...(emailHeaders ? { headers: emailHeaders } : {}),
      });
      return { delivered: true, status: 'SENT', provider: 'smtp' };
    } catch (err) {
      const smtpErr = err instanceof Error ? err.message : 'SMTP delivery failed';
      console.error(
        `[email] SMTP delivery failed (host=${smtpCfg.host}, port=${smtpCfg.port}, secure=${smtpCfg.secure}):`,
        smtpErr
      );
      lastError = lastError ? `${lastError}; SMTP: ${smtpErr}` : smtpErr;
    }
  }

  if (!triedProvider) {
    return {
      delivered: false,
      status: 'QUEUED',
      provider: 'email_unconfigured',
      error:
        'Outbound email service is not configured yet (set RESEND_API_KEY with a verified domain, or SMTP / Gmail credentials).',
    };
  }

  return {
    delivered: false,
    status: 'FAILED',
    provider: smtpCfg ? 'smtp' : 'resend',
    error: sanitizeEmailErrorForClient(lastError),
  };
}

export async function dispatchServerSms(params: {
  phoneDigits: string;
  message: string;
  recipientName?: string;
}): Promise<{ delivered: boolean; status: 'SENT' | 'QUEUED' | 'FAILED'; provider: string; error?: string }> {
  const termiiKey = process.env.TERMII_API_KEY?.trim();
  const smsWebhook = (process.env.SMS_WEBHOOK_URL || process.env.WHATSAPP_WEBHOOK_URL || '').trim();
  const senderId = (process.env.SMS_SENDER_ID || 'OFFNOT').trim().slice(0, 11);

  if (termiiKey) {
    try {
      const resp = await fetch('https://api.ng.termii.com/api/sms/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: params.phoneDigits,
          from: senderId || 'OFFNOT',
          sms: params.message.slice(0, 480),
          type: 'plain',
          channel: 'generic',
          api_key: termiiKey,
        }),
      });
      if (resp.ok) {
        return { delivered: true, status: 'SENT', provider: 'termii' };
      }
      const errBody = (await resp.json().catch(() => ({}))) as { message?: string };
      return {
        delivered: false,
        status: 'FAILED',
        provider: 'termii',
        error: errBody.message || `Termii HTTP ${resp.status}`,
      };
    } catch (err) {
      return {
        delivered: false,
        status: 'FAILED',
        provider: 'termii',
        error: err instanceof Error ? err.message : 'Termii SMS request failed',
      };
    }
  }

  if (smsWebhook && smsWebhook.startsWith('https://')) {
    try {
      const resp = await fetch(smsWebhook, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(process.env.WHATSAPP_WEBHOOK_SECRET
            ? { 'X-Offnot-Webhook-Secret': process.env.WHATSAPP_WEBHOOK_SECRET.trim() }
            : {}),
        },
        body: JSON.stringify({
          event: 'offnot_sms_notification',
          phone: params.phoneDigits,
          recipientName: params.recipientName || 'Customer',
          senderId,
          message: params.message,
        }),
      });
      if (resp.ok) {
        return { delivered: true, status: 'SENT', provider: 'webhook' };
      }
      return {
        delivered: false,
        status: 'FAILED',
        provider: 'webhook',
        error: `SMS webhook returned HTTP ${resp.status}`,
      };
    } catch (err) {
      return {
        delivered: false,
        status: 'FAILED',
        provider: 'webhook',
        error: err instanceof Error ? err.message : 'SMS webhook failed',
      };
    }
  }

  return {
    delivered: false,
    status: 'QUEUED',
    provider: 'unconfigured',
    error: 'SMS provider (TERMII_API_KEY or SMS_WEBHOOK_URL) is not configured yet.',
  };
}

function buildBrandedLaunchEmailHtml(params: {
  recipientName: string;
  headline: string;
  bodyText: string;
  ctaLabel?: string;
  ctaUrl: string;
  unsubscribeUrl?: string;
  escapeHtml: (s: string) => string;
}): string {
  const { recipientName, headline, bodyText, ctaLabel, ctaUrl, unsubscribeUrl, escapeHtml } = params;
  return `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:620px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;background:#ffffff;">
    <div style="display:inline-block;padding:4px 10px;border-radius:6px;background:#ecfdf5;color:#047857;font-size:11px;font-weight:700;letter-spacing:0.06em;margin-bottom:12px;">OFFNOT ENERGY OFFICIAL STORE</div>
    <h2 style="color:#0f172a;margin:0 0 12px 0;">${escapeHtml(headline)}</h2>
    <p style="color:#334155;font-size:14px;margin:0 0 12px 0;">Hello ${escapeHtml(recipientName)},</p>
    <p style="color:#334155;font-size:15px;line-height:1.65;margin:0 0 18px 0;">${escapeHtml(bodyText).replace(/\n/g, '<br/>')}</p>
    ${
      ctaLabel
        ? `<div style="margin:20px 0;"><a href="${escapeHtml(ctaUrl)}" style="display:inline-block;padding:12px 22px;background:#047857;color:#ffffff;text-decoration:none;font-weight:700;border-radius:8px;font-size:14px;">${escapeHtml(ctaLabel)}</a></div>`
        : ''
    }
    <p style="color:#64748b;font-size:12px;margin:16px 0 0 0;">Store Link: <a href="${escapeHtml(ctaUrl)}" style="color:#047857;">${escapeHtml(ctaUrl)}</a></p>
    <hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;"/>
    <p style="color:#64748b;font-size:12px;margin:0;">OFFNOT ENERGY · Clean Energy, Stronger Tomorrow<br/>Dugbe Branch: Opposite Sweetco, Dugbe, Iyaganku Road, Ibadan (07064159047)<br/>Dalute Branch: Inside Tipper Garage, Dalute Road, Ibadan (08087928125)<br/>Customer Service: ${OFFICIAL_SUPPORT_PHONE} · ${OFFICIAL_SUPPORT_EMAIL}</p>
    ${
      unsubscribeUrl
        ? `<p style="color:#64748b;font-size:11px;margin:12px 0 0 0;">You received this announcement because you opted in to OFFNOT ENERGY promotional updates. <a href="${escapeHtml(unsubscribeUrl)}" style="color:#047857;text-decoration:underline;">Unsubscribe from promotional emails</a>.</p>`
        : ''
    }
  </div>`;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isValidUuidServer(val: unknown): val is string {
  return typeof val === 'string' && UUID_REGEX.test(val.trim());
}

export function registerPhase2Routes(app: Express, deps: Phase2ServerDeps): void {
  const {
    getSupabaseServerConfig,
    fetchSupabaseRest,
    verifyCallerFromRequest,
    lookupSupabaseStaffAndProfile,
    isSchemaCacheMissingColumnError,
    buildSupabaseAdminHeaders,
    findSupabaseAuthUserByEmail,
    escapeHtml,
    isValidEmail,
    normalizePhoneE164Digits,
  } = deps;

  interface SupabaseAuthAdminUser {
    id: string;
    email?: string;
    created_at?: string;
    email_confirmed_at?: string;
    user_metadata?: Record<string, unknown>;
  }

  async function listAllSupabaseAuthUsers(maxPages = 5): Promise<SupabaseAuthAdminUser[]> {
    const sb = getSupabaseServerConfig();
    if (!sb.url || !sb.secretKey) return [];
    const collected: SupabaseAuthAdminUser[] = [];
    for (let page = 1; page <= maxPages; page += 1) {
      try {
        const resp = await fetch(`${sb.url}/auth/v1/admin/users?page=${page}&per_page=100`, {
          headers: buildSupabaseAdminHeaders(sb.secretKey),
        });
        if (!resp.ok) break;
        const payload = (await resp.json().catch(() => ({}))) as {
          users?: SupabaseAuthAdminUser[];
        };
        const batch = Array.isArray(payload.users) ? payload.users : [];
        collected.push(...batch);
        if (batch.length < 100) break;
      } catch {
        break;
      }
    }
    return collected;
  }

  async function findSupabaseAuthUserById(authUserId: string): Promise<SupabaseAuthAdminUser | null> {
    const sb = getSupabaseServerConfig();
    if (!sb.url || !sb.secretKey || !isValidUuidServer(authUserId)) return null;
    try {
      const resp = await fetch(`${sb.url}/auth/v1/admin/users/${encodeURIComponent(authUserId)}`, {
        headers: buildSupabaseAdminHeaders(sb.secretKey),
      });
      if (!resp.ok) return null;
      const user = (await resp.json().catch(() => null)) as SupabaseAuthAdminUser | null;
      return user?.id ? user : null;
    } catch {
      return null;
    }
  }

  async function safeInsertNotificationJob(job: {
    userId?: string | null;
    recipientEmail?: string;
    recipientPhone?: string;
    recipientName?: string;
    channel: 'email' | 'sms';
    campaignKey: string;
    status: string;
    provider?: string;
    errorMessage?: string | null;
    attempts?: number;
    sentAt?: string | null;
  }): Promise<void> {
    const safeUserId = isValidUuidServer(job.userId) ? job.userId.trim() : null;
    const rawStatus = String(job.status || 'QUEUED').toUpperCase();
    const safeStatus =
      rawStatus === 'SENT' || rawStatus === 'FAILED' || rawStatus === 'SKIPPED' ? rawStatus : 'QUEUED';
    const body = {
      campaign_key: job.campaignKey,
      user_id: safeUserId,
      recipient_name: (job.recipientName || '').slice(0, 120),
      recipient_email: (job.recipientEmail || '').toLowerCase().slice(0, 160),
      recipient_phone: (job.recipientPhone || '').slice(0, 40),
      channel: job.channel,
      status: safeStatus,
      provider: (job.provider || '').slice(0, 60),
      error_message: (job.errorMessage || '').slice(0, 1000),
      attempts: Math.max(1, Number(job.attempts) || 1),
      sent_at: job.sentAt || null,
    };
    const path = safeUserId
      ? 'launch_notification_jobs?on_conflict=campaign_key,user_id,channel'
      : 'launch_notification_jobs';
    const prefer = safeUserId ? 'resolution=merge-duplicates,return=minimal' : 'return=minimal';
    await fetchSupabaseRest(path, {
      method: 'POST',
      prefer,
      body,
    }).catch(() => undefined);
  }

  async function safeInsertLaunchAuditLog(entry: {
    action: string;
    previousStatus?: string;
    newStatus: string;
    scheduledLaunchDate?: string;
    scheduledLaunchTime?: string;
    scheduledLaunchEnabled?: boolean;
    announcement?: string;
    waitlistCount?: number;
    emailsSent?: number;
    smsSent?: number;
    actorProfileId?: string | null;
    actorEmail: string;
    actorRole: string;
    notes: string;
  }): Promise<void> {
    await fetchSupabaseRest('launch_audit_logs', {
      method: 'POST',
      prefer: 'return=minimal',
      body: {
        action: entry.action,
        previous_status: entry.previousStatus || null,
        new_status: entry.newStatus,
        scheduled_launch_date: entry.scheduledLaunchDate || null,
        scheduled_launch_time: entry.scheduledLaunchTime || null,
        scheduled_launch_enabled:
          typeof entry.scheduledLaunchEnabled === 'boolean' ? entry.scheduledLaunchEnabled : null,
        announcement: entry.announcement ? entry.announcement.slice(0, 2000) : null,
        waitlist_count: Math.max(0, Number(entry.waitlistCount) || 0),
        emails_sent: Math.max(0, Number(entry.emailsSent) || 0),
        sms_sent: Math.max(0, Number(entry.smsSent) || 0),
        actor_profile_id: isValidUuidServer(entry.actorProfileId) ? entry.actorProfileId : null,
        actor_email: (entry.actorEmail || 'staff@offnotenergy.com').slice(0, 160),
        actor_role: (entry.actorRole || 'super_admin').slice(0, 60),
        notes: (entry.notes || '').slice(0, 1000),
      },
    }).catch(() => undefined);
  }

  async function requireManagementStaff(req: Request): Promise<{
    uid: string;
    email: string;
    profileId: string;
    role: string;
  }> {
    const caller = await verifyCallerFromRequest(req);
    const idToken = (req.headers.authorization || '').slice(7).trim();
    const lookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken);
    const active = Boolean(lookup.adminUser?.active && lookup.profile?.disabled !== true);
    const role = lookup.adminUser?.role || '';
    if (!active || !MANAGEMENT_ROLES.includes(role as (typeof MANAGEMENT_ROLES)[number])) {
      throw new Error(
        'FORBIDDEN:Only Super Admin, CEO, Managing Director, or Manager may perform this action.'
      );
    }
    return {
      uid: caller.uid,
      email: caller.email || lookup.adminUser?.email || '',
      profileId: lookup.profile?.id || caller.uid,
      role,
    };
  }

  async function requireAccountsOrManagementStaff(req: Request): Promise<{
    uid: string;
    email: string;
    profileId: string;
    role: string;
  }> {
    const caller = await verifyCallerFromRequest(req);
    const idToken = (req.headers.authorization || '').slice(7).trim();
    const lookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken);
    const active = Boolean(lookup.adminUser?.active && lookup.profile?.disabled !== true);
    const role = lookup.adminUser?.role || '';
    if (!active || !PAYMENT_AND_REFUND_ROLES.includes(role as (typeof PAYMENT_AND_REFUND_ROLES)[number])) {
      throw new Error(
        'FORBIDDEN:Only authorized Accounts Staff or Executive Management may perform this action.'
      );
    }
    return {
      uid: caller.uid,
      email: caller.email || lookup.adminUser?.email || '',
      profileId: lookup.profile?.id || caller.uid,
      role,
    };
  }

  async function readLaunchSettingsRow() {
    let res = await fetchSupabaseRest<Array<Record<string, unknown>>>(
      'store_settings?select=*&id=eq.storeConfig&limit=1'
    );
    if (!res.ok && isSchemaCacheMissingColumnError(res)) {
      res = await fetchSupabaseRest<Array<Record<string, unknown>>>(
        'store_settings?select=id,hero_config,updated_at&id=eq.storeConfig&limit=1'
      );
    }
    const row = res.ok && Array.isArray(res.data) && res.data[0] ? res.data[0] : {};
    const hero = (row.hero_config && typeof row.hero_config === 'object'
      ? row.hero_config
      : {}) as Record<string, unknown>;
    const launchMeta = (hero._launchConfig && typeof hero._launchConfig === 'object'
      ? hero._launchConfig
      : {}) as Record<string, unknown>;

    const rawStatus = String(row.store_status || launchMeta.storeStatus || 'PRE-LAUNCH');
    const storeStatus: 'PRE-LAUNCH' | 'LIVE' | 'PAUSED' =
      rawStatus === 'LIVE' || rawStatus === 'PAUSED' ? rawStatus : 'PRE-LAUNCH';

    return {
      row,
      hero,
      storeStatus,
      scheduledLaunchDate: String(
        row.scheduled_launch_date || launchMeta.scheduledLaunchDate || '2026-12-20'
      ),
      scheduledLaunchTime: String(
        row.scheduled_launch_time || launchMeta.scheduledLaunchTime || '09:00'
      ),
      scheduledLaunchEnabled: Boolean(
        row.scheduled_launch_enabled ?? launchMeta.scheduledLaunchEnabled ?? false
      ),
      launchAnnouncement: String(
        row.launch_announcement ||
          launchMeta.launchAnnouncement ||
          'Welcome to the official OFFNOT ENERGY online solar store! Shop inverters, batteries, solar panels & flexible 1–12 month and 1–52 week payment plans.'
      ),
      publishedAt: row.published_at
        ? String(row.published_at)
        : launchMeta.publishedAt
          ? String(launchMeta.publishedAt)
          : null,
    };
  }

  // 1. Public Store Launch State Endpoint (never auto-launches; respects admin toggle only)
  app.get('/api/store/launch-state', async (_req: Request, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.json({
          storeStatus: 'PRE-LAUNCH',
          scheduledLaunchDate: '2026-12-20',
          scheduledLaunchTime: '09:00',
          scheduledLaunchEnabled: false,
          launchAnnouncement:
            'OFFNOT ENERGY Online Store is preparing for official launch. Join the waitlist below.',
          publishedAt: null,
        });
        return;
      }
      const state = await readLaunchSettingsRow();
      res.json({
        storeStatus: state.storeStatus,
        scheduledLaunchDate: state.scheduledLaunchDate,
        scheduledLaunchTime: state.scheduledLaunchTime,
        scheduledLaunchEnabled: state.scheduledLaunchEnabled,
        launchAnnouncement: state.launchAnnouncement,
        publishedAt: state.publishedAt,
      });
    } catch {
      res.status(500).json({ error: 'LAUNCH_STATE_ERROR', message: 'Unable to load store launch status.' });
    }
  });

  // 2. Management Payment Verification & Manual Entry (strict RBAC + privacy-safe verified_by='OFFNOT ENERGY')
  app.post('/api/admin/payments/verify', async (req: Request, res: Response) => {
    try {
      let actor: Awaited<ReturnType<typeof requireAccountsOrManagementStaff>>;
      try {
        actor = await requireAccountsOrManagementStaff(req);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unauthorized';
        res
          .status(msg.startsWith('FORBIDDEN:') ? 403 : 401)
          .json({ error: msg.startsWith('FORBIDDEN:') ? 'FORBIDDEN' : 'UNAUTHORIZED', message: msg.replace(/^(UNAUTHORIZED|FORBIDDEN):/, '') });
        return;
      }

      const {
        paymentId,
        orderId,
        action,
        amountNgn,
        method,
        reference,
        notes,
        instalmentNumber,
      } = (req.body ?? {}) as {
        paymentId?: string;
        orderId?: string;
        action?: 'verify' | 'reject' | 'manual';
        amountNgn?: number;
        method?: string;
        reference?: string;
        notes?: string;
        instalmentNumber?: number;
      };

      if (!orderId || typeof orderId !== 'string') {
        res.status(400).json({ error: 'INVALID_ORDER', message: 'Order ID is required.' });
        return;
      }
      const cleanAction = action === 'reject' || action === 'manual' ? action : 'verify';

      const orderRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(
        `orders?select=*&id=eq.${encodeURIComponent(orderId)}&limit=1`
      );
      const orderRow = orderRes.ok && Array.isArray(orderRes.data) ? orderRes.data[0] : null;
      if (!orderRow) {
        res.status(404).json({ error: 'ORDER_NOT_FOUND', message: 'Order record was not found.' });
        return;
      }

      const nowIso = new Date().toISOString();
      let targetTx: Record<string, unknown> | null = null;
      let txId = paymentId?.trim() || '';
      let txAmountNgn = 0;
      let txMethod = method === 'branch_cash' ? 'branch_cash' : 'bank_transfer';
      let receiptNumber = '';

      if (cleanAction !== 'manual') {
        if (!txId) {
          res.status(400).json({ error: 'INVALID_PAYMENT', message: 'Payment ID is required.' });
          return;
        }
        const txRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(
          `payment_transactions?select=*&id=eq.${encodeURIComponent(txId)}&order_id=eq.${encodeURIComponent(orderId)}&limit=1`
        );
        targetTx = txRes.ok && Array.isArray(txRes.data) ? txRes.data[0] : null;
        if (!targetTx) {
          res.status(404).json({ error: 'PAYMENT_NOT_FOUND', message: 'Payment transaction not found for this order.' });
          return;
        }
        if (targetTx.status === 'VERIFIED' && cleanAction === 'verify') {
          res.json({
            ok: true,
            idempotent: true,
            receiptNumber: String(targetTx.receipt_number || orderRow.primary_receipt_number || ''),
            verifiedBy: 'OFFNOT ENERGY',
          });
          return;
        }
        txAmountNgn = Math.round(Number(targetTx.amount_ngn) || 0);
        txMethod = String(targetTx.method || 'bank_transfer');
        receiptNumber = String(targetTx.receipt_number || `RCP-${String(Date.now()).slice(-7)}`);
      } else {
        txAmountNgn = Math.round(Number(amountNgn) || 0);
        if (txAmountNgn <= 0) {
          res.status(400).json({ error: 'INVALID_AMOUNT', message: 'Payment amount must be greater than ₦0.' });
          return;
        }
        txId = `pay_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
        receiptNumber = `RCP-${String(Date.now()).slice(-7)}`;
        const refStr =
          typeof reference === 'string' && reference.trim()
            ? reference.trim().slice(0, 120)
            : `OFFNOT-MAN-${Date.now()}`;

        const insTx = await fetchSupabaseRest('payment_transactions', {
          method: 'POST',
          prefer: 'return=minimal',
          body: {
            id: txId,
            receipt_number: receiptNumber,
            reference: refStr,
            order_id: orderId,
            order_number: String(orderRow.order_number || orderId),
            user_id: String(orderRow.user_id || ''),
            customer_name: String(orderRow.customer_name || ''),
            customer_email: String(orderRow.customer_email || ''),
            amount_ngn: txAmountNgn,
            amount_kobo: txAmountNgn * 100,
            currency: 'NGN',
            method: txMethod,
            channel: txMethod === 'branch_cash' ? 'Branch Cash / POS' : 'Direct Bank Transfer',
            gateway_status: 'verified',
            status: 'VERIFIED',
            instalment_number:
              typeof instalmentNumber === 'number' && Number.isFinite(instalmentNumber)
                ? instalmentNumber
                : 1,
            verified_by: 'OFFNOT ENERGY',
            notes: (notes || 'Verified manual payment recorded by OFFNOT ENERGY').slice(0, 500),
            updated_at: nowIso,
          },
        });
        if (!insTx.ok) {
          res.status(500).json({ error: 'PAYMENT_INSERT_FAILED', message: insTx.message || 'Unable to record payment.' });
          return;
        }
      }

      if (cleanAction === 'reject' && targetTx) {
        const cleanNote = (notes || 'Bank transfer not confirmed by OFFNOT ENERGY accounts review.').slice(0, 500);
        await fetchSupabaseRest(`payment_transactions?id=eq.${encodeURIComponent(txId)}`, {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: {
            status: 'FAILED',
            verified_by: 'OFFNOT ENERGY',
            notes: cleanNote,
            updated_at: nowIso,
          },
        });

        await fetchSupabaseRest(
          `instalment_payments?order_id=eq.${encodeURIComponent(orderId)}&payment_reference=eq.${encodeURIComponent(
            String(targetTx.reference || '')
          )}&status=eq.AWAITING_VERIFICATION`,
          {
            method: 'PATCH',
            prefer: 'return=minimal',
            body: { status: 'PENDING', payment_reference: null },
          }
        );

        // Re-check verified sum
        const allTxRes = await fetchSupabaseRest<Array<{ status?: string; amount_ngn?: number }>>(
          `payment_transactions?select=status,amount_ngn&order_id=eq.${encodeURIComponent(orderId)}`
        );
        const totalVerified = (allTxRes.data || [])
          .filter((t) => t.status === 'VERIFIED')
          .reduce((acc, t) => acc + (Number(t.amount_ngn) || 0), 0);
        const totalOrder = Number(orderRow.total_amount_ngn) || 0;
        const patchOrder: Record<string, unknown> = {
          payment_status: totalVerified > 0 ? 'PARTIALLY_PAID' : 'UNPAID',
          payment_verification_status: totalVerified > 0 ? 'PARTIALLY_VERIFIED' : 'FAILED',
          updated_at: nowIso,
        };
        if (totalVerified >= totalOrder && totalOrder > 0) {
          patchOrder.payment_status = 'FULLY_PAID';
          patchOrder.payment_verification_status = 'VERIFIED';
        }
        let ordPatch = await fetchSupabaseRest(`orders?id=eq.${encodeURIComponent(orderId)}`, {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: patchOrder,
        });
        if (!ordPatch.ok && isSchemaCacheMissingColumnError(ordPatch, 'payment_verification_status')) {
          delete patchOrder.payment_verification_status;
          ordPatch = await fetchSupabaseRest(`orders?id=eq.${encodeURIComponent(orderId)}`, {
            method: 'PATCH',
            prefer: 'return=minimal',
            body: patchOrder,
          });
        }

        await Promise.allSettled([
          fetchSupabaseRest('payment_verification_audit', {
            method: 'POST',
            prefer: 'return=minimal',
            body: {
              payment_id: txId,
              order_id: orderId,
              decision: 'FAILED',
              staff_profile_id: isValidUuidServer(actor.profileId) ? actor.profileId : null,
              staff_email: actor.email || 'staff@offnotenergy.com',
              staff_role: actor.role || 'accounts_staff',
              notes: cleanNote,
            },
          }),
          fetchSupabaseRest('audit_logs', {
            method: 'POST',
            prefer: 'return=minimal',
            body: {
              id: `aud_payrej_${Date.now()}`,
              action: 'REJECT_PAYMENT',
              actor_uid: actor.profileId,
              actor_email: actor.email,
              actor_role: actor.role,
              target_type: 'order',
              target_id: orderId,
              details: `Rejected payment ${String(targetTx.reference || txId)} on ${String(orderRow.order_number)}`,
              reason: cleanNote,
            },
          }),
        ]);

        res.json({ ok: true, status: 'FAILED', verifiedBy: 'OFFNOT ENERGY' });
        return;
      }

      // VERIFY or MANUAL
      if (cleanAction === 'verify' && targetTx) {
        await fetchSupabaseRest(`payment_transactions?id=eq.${encodeURIComponent(txId)}`, {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: {
            status: 'VERIFIED',
            verified_by: 'OFFNOT ENERGY',
            notes: notes ? notes.slice(0, 500) : targetTx.notes || 'Payment verified by OFFNOT ENERGY',
            updated_at: nowIso,
          },
        });
      }

      // Recompute cumulative verified amount across all VERIFIED transactions on this order
      const txListRes = await fetchSupabaseRest<Array<{ id: string; status?: string; amount_ngn?: number }>>(
        `payment_transactions?select=id,status,amount_ngn&order_id=eq.${encodeURIComponent(orderId)}`
      );
      const totalVerifiedPaid = (txListRes.data || [])
        .filter((t) => t.status === 'VERIFIED')
        .reduce((acc, t) => acc + Math.round(Number(t.amount_ngn) || 0), 0);

      const totalOrderNgn = Math.round(Number(orderRow.total_amount_ngn) || 0);
      const nextPaid = Math.min(totalOrderNgn, Math.max(0, totalVerifiedPaid));
      const nextBalance = Math.max(0, totalOrderNgn - nextPaid);
      const isFullyPaid = nextBalance === 0 && totalOrderNgn > 0;

      // Advance instalment schedule items safely in order
      const msRes = await fetchSupabaseRest<Array<{ id: string; instalment_number: number; amount_due_ngn: number; status: string }>>(
        `instalment_payments?select=id,instalment_number,amount_due_ngn,status&order_id=eq.${encodeURIComponent(orderId)}&order=instalment_number.asc`
      );
      if (msRes.ok && Array.isArray(msRes.data) && msRes.data.length > 0) {
        let pool = nextPaid;
        let nextDueDate: string | null = null;
        for (const ms of msRes.data) {
          const dueAmt = Math.round(Number(ms.amount_due_ngn) || 0);
          if (pool >= dueAmt || (isFullyPaid && pool > 0)) {
            pool = Math.max(0, pool - dueAmt);
            if (ms.status !== 'PAID') {
              await fetchSupabaseRest(`instalment_payments?id=eq.${encodeURIComponent(ms.id)}`, {
                method: 'PATCH',
                prefer: 'return=minimal',
                body: { status: 'PAID', amount_paid_ngn: dueAmt, paid_at: nowIso },
              });
            }
          } else {
            break;
          }
        }
        const remRes = await fetchSupabaseRest<Array<{ due_date?: string }>>(
          `instalment_payments?select=due_date&order_id=eq.${encodeURIComponent(orderId)}&status=neq.PAID&order=instalment_number.asc&limit=1`
        );
        nextDueDate = remRes.data?.[0]?.due_date || null;

        await fetchSupabaseRest(`instalment_plans?order_id=eq.${encodeURIComponent(orderId)}`, {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: {
            amount_paid_ngn: nextPaid,
            remaining_balance_ngn: nextBalance,
            status: isFullyPaid ? 'COMPLETED' : 'ACTIVE',
            ...(nextDueDate ? { next_due_date: nextDueDate } : {}),
            updated_at: nowIso,
          },
        });
      }

      const orderPatch: Record<string, unknown> = {
        amount_paid_ngn: nextPaid,
        outstanding_balance_ngn: nextBalance,
        payment_status: isFullyPaid ? 'FULLY_PAID' : 'PARTIALLY_PAID',
        payment_verification_status: isFullyPaid ? 'VERIFIED' : 'PARTIALLY_VERIFIED',
        order_status: isFullyPaid
          ? 'FULLY_PAID_AWAITING_DELIVERY'
          : orderRow.payment_plan === 'instalment'
            ? 'IN_INSTALMENT'
            : 'AWAITING_PAYMENT',
        delivery_authorized: isFullyPaid,
        primary_receipt_number: orderRow.primary_receipt_number || receiptNumber,
        updated_at: nowIso,
      };
      if (isFullyPaid && orderRow.approval_status === 'PENDING_APPROVAL') {
        orderPatch.approval_status = 'APPROVED';
      }

      let ordUpdate = await fetchSupabaseRest(`orders?id=eq.${encodeURIComponent(orderId)}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: orderPatch,
      });
      if (!ordUpdate.ok && isSchemaCacheMissingColumnError(ordUpdate)) {
        delete orderPatch.payment_verification_status;
        delete orderPatch.primary_receipt_number;
        ordUpdate = await fetchSupabaseRest(`orders?id=eq.${encodeURIComponent(orderId)}`, {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: orderPatch,
        });
      }

      if (isFullyPaid) {
        await Promise.allSettled([
          fetchSupabaseRest(`delivery_records?order_id=eq.${encodeURIComponent(orderId)}&status=eq.LOCKED_UNPAID`, {
            method: 'PATCH',
            prefer: 'return=minimal',
            body: { status: 'READY_FOR_DISPATCH' },
          }),
          fetchSupabaseRest(`installation_bookings?order_id=eq.${encodeURIComponent(orderId)}&status=eq.LOCKED_UNPAID`, {
            method: 'PATCH',
            prefer: 'return=minimal',
            body: { status: 'SCHEDULED' },
          }),
        ]);
      }

      // Internal-only staff identity audit + public/customer notification with OFFNOT ENERGY branding only
      const custEmail = String(orderRow.customer_email || '');
      const custName = String(orderRow.customer_name || 'Customer');
      const ordNum = String(orderRow.order_number || orderId);
      const notifyMsg = isFullyPaid
        ? `Your payment of NGN ${txAmountNgn.toLocaleString('en-NG')} (Receipt ${receiptNumber}) for order ${ordNum} has been verified by OFFNOT ENERGY. Your order is now 100% paid and unlocked for scheduling!`
        : `Your payment of NGN ${txAmountNgn.toLocaleString('en-NG')} (Receipt ${receiptNumber}) for order ${ordNum} has been verified by OFFNOT ENERGY. Outstanding balance: NGN ${nextBalance.toLocaleString('en-NG')}.`;

      await Promise.allSettled([
        fetchSupabaseRest('payment_verification_audit', {
          method: 'POST',
          prefer: 'return=minimal',
          body: {
            payment_id: txId,
            order_id: orderId,
            decision: 'VERIFIED',
            staff_profile_id: isValidUuidServer(actor.profileId) ? actor.profileId : null,
            staff_email: actor.email || 'staff@offnotenergy.com',
            staff_role: actor.role || 'accounts_staff',
            notes: notes ? notes.slice(0, 500) : 'Verified payment against bank/POS record.',
          },
        }),
        fetchSupabaseRest('audit_logs', {
          method: 'POST',
          prefer: 'return=minimal',
          body: {
            id: `aud_payver_${Date.now()}`,
            action: cleanAction === 'manual' ? 'RECORD_VERIFIED_PAYMENT' : 'VERIFY_PAYMENT',
            actor_uid: actor.profileId,
            actor_email: actor.email,
            actor_role: actor.role,
            target_type: 'order',
            target_id: orderId,
            details: `Verified ₦${txAmountNgn.toLocaleString('en-NG')} (${receiptNumber}) on ${ordNum}`,
            reason: notes ? notes.slice(0, 300) : 'Confirmed bank/POS receipt.',
          },
        }),
        fetchSupabaseRest('notifications', {
          method: 'POST',
          prefer: 'return=minimal',
          body: {
            id: `notif_ver_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
            user_id: String(orderRow.user_id || ''),
            recipient_email: custEmail,
            recipient_phone: String(orderRow.customer_phone || ''),
            type: 'PAYMENT_VERIFIED',
            title: isFullyPaid ? `Full Payment Verified (${ordNum})` : `Payment Verified (${ordNum})`,
            message: notifyMsg,
            channel: 'in_app',
            status: 'LOGGED',
            is_read: false,
            order_id: orderId,
          },
        }),
        isValidEmail(custEmail)
          ? dispatchServerEmail({
              to: custEmail,
              subject: `[OFFNOT ENERGY] Payment Verified — Receipt ${receiptNumber}`,
              html: buildBrandedLaunchEmailHtml({
                recipientName: custName,
                headline: `Payment Verified (${receiptNumber})`,
                bodyText: notifyMsg,
                ctaLabel: 'View Receipt in My Account',
                ctaUrl: `${getCanonicalCustomerUrl(req)}/?route=account`,
                escapeHtml,
              }),
            })
          : Promise.resolve(null),
      ]);

      res.json({
        ok: true,
        receiptNumber,
        verifiedBy: 'OFFNOT ENERGY',
        amountPaidNgn: nextPaid,
        outstandingBalanceNgn: nextBalance,
        paymentStatus: isFullyPaid ? 'FULLY_PAID' : 'PARTIALLY_PAID',
        paymentVerificationStatus: isFullyPaid ? 'VERIFIED' : 'PARTIALLY_VERIFIED',
      });
    } catch (err) {
      res.status(500).json({
        error: 'PAYMENT_VERIFY_ERROR',
        message: err instanceof Error ? err.message : 'Unable to verify payment.',
      });
    }
  });

  // 3. Management Refund Resolution (FCCPC-compliant, strict RBAC, capped <= amountPaidNgn)
  app.post('/api/admin/refunds/resolve', async (req: Request, res: Response) => {
    try {
      let actor: Awaited<ReturnType<typeof requireAccountsOrManagementStaff>>;
      try {
        actor = await requireAccountsOrManagementStaff(req);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unauthorized';
        res
          .status(msg.startsWith('FORBIDDEN:') ? 403 : 401)
          .json({ error: msg.startsWith('FORBIDDEN:') ? 'FORBIDDEN' : 'UNAUTHORIZED', message: msg.replace(/^(UNAUTHORIZED|FORBIDDEN):/, '') });
        return;
      }

      const { refundId, action, adminNotes, refundReference } = (req.body ?? {}) as {
        refundId?: string;
        action?: 'approve' | 'decline';
        adminNotes?: string;
        refundReference?: string;
      };

      if (!refundId || typeof refundId !== 'string') {
        res.status(400).json({ error: 'INVALID_REFUND_ID', message: 'Refund request ID is required.' });
        return;
      }
      const cleanAction = action === 'decline' ? 'decline' : 'approve';
      const cleanNotes = typeof adminNotes === 'string' ? adminNotes.trim().slice(0, 600) : '';
      const cleanRef = typeof refundReference === 'string' ? refundReference.trim().slice(0, 120) : '';

      if (cleanNotes.length < 3) {
        res.status(400).json({
          error: 'NOTES_REQUIRED',
          message: 'Management decision notes are required for every refund resolution.',
        });
        return;
      }
      if (cleanAction === 'approve' && cleanRef.length < 3) {
        res.status(400).json({
          error: 'REFERENCE_REQUIRED',
          message: 'Transfer/payout reference is required before marking a refund as paid.',
        });
        return;
      }

      const refRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(
        `refund_requests?select=*&id=eq.${encodeURIComponent(refundId)}&limit=1`
      );
      const refRow = refRes.ok && Array.isArray(refRes.data) ? refRes.data[0] : null;
      if (!refRow) {
        res.status(404).json({ error: 'REFUND_NOT_FOUND', message: 'Refund request not found.' });
        return;
      }
      if (refRow.status === 'REFUNDED' || refRow.status === 'DECLINED') {
        res.status(409).json({
          error: 'REFUND_ALREADY_PROCESSED',
          message: `This refund request has already been marked ${String(refRow.status)}.`,
        });
        return;
      }

      const orderId = String(refRow.order_id || '');
      const ordRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(
        `orders?select=*&id=eq.${encodeURIComponent(orderId)}&limit=1`
      );
      const ordRow = ordRes.ok && Array.isArray(ordRes.data) ? ordRes.data[0] : null;
      if (!ordRow) {
        res.status(404).json({ error: 'ORDER_NOT_FOUND', message: 'Associated order record not found.' });
        return;
      }

      const paidNgn = Math.round(Number(ordRow.amount_paid_ngn) || 0);
      const requestedNgn = Math.round(Number(refRow.amount_requested_ngn) || 0);
      const safePayoutNgn = Math.min(paidNgn, requestedNgn);
      if (cleanAction === 'approve' && safePayoutNgn <= 0) {
        res.status(400).json({
          error: 'NO_VERIFIED_BALANCE',
          message: 'Refund approval requires verified paid balance greater than ₦0 on the order.',
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const nextRefundStatus = cleanAction === 'approve' ? 'REFUNDED' : 'DECLINED';

      await fetchSupabaseRest(`refund_requests?id=eq.${encodeURIComponent(refundId)}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: {
          status: nextRefundStatus,
          admin_notes: cleanNotes,
          refund_reference: cleanAction === 'approve' ? cleanRef : '',
          processed_by: 'OFFNOT ENERGY',
          updated_at: nowIso,
        },
      });

      const orderPatch: Record<string, unknown> = {
        refund_status: nextRefundStatus,
        refund_notes: cleanNotes,
        updated_at: nowIso,
      };
      if (cleanAction === 'approve') {
        orderPatch.refund_amount_ngn = safePayoutNgn;
        orderPatch.order_status = 'REFUNDED';
        orderPatch.payment_status = 'REFUNDED';
        orderPatch.delivery_authorized = false;
      } else {
        orderPatch.order_status =
          paidNgn >= Math.round(Number(ordRow.total_amount_ngn) || 0)
            ? 'FULLY_PAID_AWAITING_DELIVERY'
            : ordRow.payment_plan === 'instalment' && paidNgn > 0
              ? 'IN_INSTALMENT'
              : 'AWAITING_PAYMENT';
      }
      await fetchSupabaseRest(`orders?id=eq.${encodeURIComponent(orderId)}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: orderPatch,
      });

      let inventoryReleaseResult: {
        ok: boolean;
        skipped?: boolean;
        itemsProcessed: number;
        migrationPending?: boolean;
      } | null = null;
      if (cleanAction === 'approve') {
        inventoryReleaseResult = await transitionOrderInventory(orderId, 'RELEASE');
      }

      const custEmail = String(refRow.customer_email || '');
      const custName = String(refRow.customer_name || 'Customer');
      const ordNum = String(refRow.order_number || orderId);
      const msgText =
        cleanAction === 'approve'
          ? `Your refund of NGN ${safePayoutNgn.toLocaleString('en-NG')} for order ${ordNum} has been approved and processed by OFFNOT ENERGY (Payout Ref: ${cleanRef}).`
          : `Your refund request for order ${ordNum} was reviewed and declined by OFFNOT ENERGY. Reason: ${cleanNotes}`;

      await Promise.allSettled([
        fetchSupabaseRest('audit_logs', {
          method: 'POST',
          prefer: 'return=minimal',
          body: {
            id: `aud_ref_${Date.now()}`,
            action: cleanAction === 'approve' ? 'APPROVE_REFUND' : 'DECLINE_REFUND',
            actor_uid: actor.profileId,
            actor_email: actor.email,
            actor_role: actor.role,
            target_type: 'refund_request',
            target_id: refundId,
            details: `${nextRefundStatus} ₦${safePayoutNgn.toLocaleString('en-NG')} for ${ordNum}${
              inventoryReleaseResult
                ? inventoryReleaseResult.migrationPending
                  ? ' (stock release pending SQL migration)'
                  : inventoryReleaseResult.skipped
                    ? ' (stock already released)'
                    : ` (released ${inventoryReleaseResult.itemsProcessed} item(s) to stock)`
                : ''
            }`,
            reason: cleanNotes,
          },
        }),
        fetchSupabaseRest('notifications', {
          method: 'POST',
          prefer: 'return=minimal',
          body: {
            id: `notif_ref_${Date.now()}`,
            user_id: String(refRow.user_id || ''),
            recipient_email: custEmail,
            recipient_phone: String(refRow.customer_phone || ''),
            type: cleanAction === 'approve' ? 'REFUND_COMPLETED' : 'REFUND_DECLINED',
            title: cleanAction === 'approve' ? `Refund Processed (${ordNum})` : `Refund Update (${ordNum})`,
            message: msgText,
            channel: 'in_app',
            status: 'LOGGED',
            is_read: false,
            order_id: orderId,
          },
        }),
        isValidEmail(custEmail)
          ? dispatchServerEmail({
              to: custEmail,
              subject: `[OFFNOT ENERGY] Refund Update — ${ordNum}`,
              html: buildBrandedLaunchEmailHtml({
                recipientName: custName,
                headline: `Refund ${cleanAction === 'approve' ? 'Approved & Processed' : 'Review Update'}`,
                bodyText: msgText,
                ctaLabel: 'View My Account',
                ctaUrl: `${getCanonicalCustomerUrl(req)}/?route=account`,
                escapeHtml,
              }),
            })
          : Promise.resolve(null),
      ]);

      res.json({
        ok: true,
        status: nextRefundStatus,
        ...(inventoryReleaseResult ? { inventoryReleased: inventoryReleaseResult } : {}),
        refundAmountNgn: cleanAction === 'approve' ? safePayoutNgn : 0,
        processedBy: 'OFFNOT ENERGY',
      });
    } catch (err) {
      res.status(500).json({
        error: 'REFUND_RESOLVE_ERROR',
        message: err instanceof Error ? err.message : 'Unable to resolve refund request.',
      });
    }
  });

  function getEmailVerificationSigningKey(): string {
    const sb = getSupabaseServerConfig();
    const raw =
      process.env.VERIFICATION_SECRET?.trim() ||
      sb.secretKey ||
      process.env.SUPABASE_SECRET_KEY?.trim() ||
      process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
      'offnot-verification-fallback';
    return crypto.createHash('sha256').update(`offnot-email-otp-v1:${raw}`).digest('hex');
  }

  function createEmailVerificationToken(email: string, code: string): string {
    const cleanEmail = email.trim().toLowerCase();
    const nonce = crypto.randomBytes(8).toString('hex');
    const expiresAt = Date.now() + 15 * 60 * 1000;
    const codeHash = crypto
      .createHash('sha256')
      .update(`${cleanEmail}:${code}:${nonce}`)
      .digest('hex');
    const payload = Buffer.from(
      JSON.stringify({ email: cleanEmail, codeHash, nonce, expiresAt }),
      'utf8'
    ).toString('base64url');
    const sig = crypto
      .createHmac('sha256', getEmailVerificationSigningKey())
      .update(payload)
      .digest('base64url');
    return `${payload}.${sig}`;
  }

  function verifyEmailVerificationToken(
    token: string,
    email: string,
    submittedCode: string
  ): { ok: boolean; reason?: string } {
    if (!token || !submittedCode) {
      return { ok: false, reason: 'Please enter the 6-digit verification code sent to your email.' };
    }
    const parts = token.split('.');
    if (parts.length !== 2) {
      return { ok: false, reason: 'Invalid verification session. Please request a new verification code.' };
    }
    const [payloadB64, sigB64] = parts;
    const expectedSig = crypto
      .createHmac('sha256', getEmailVerificationSigningKey())
      .update(payloadB64)
      .digest('base64url');
    const a = Buffer.from(sigB64);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { ok: false, reason: 'Verification session signature is invalid. Please request a new code.' };
    }
    let decoded: { email?: string; codeHash?: string; nonce?: string; expiresAt?: number };
    try {
      decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    } catch {
      return { ok: false, reason: 'Corrupted verification session. Please request a new code.' };
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!decoded.email || decoded.email !== cleanEmail) {
      return { ok: false, reason: 'This verification code was issued for a different email address.' };
    }
    if (!decoded.expiresAt || Date.now() > decoded.expiresAt) {
      return { ok: false, reason: 'Your verification code has expired. Please request a new code.' };
    }
    const cleanCode = submittedCode.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleanCode)) {
      return { ok: false, reason: 'Please enter the 6-digit numeric verification code from your email.' };
    }
    const expectedHash = crypto
      .createHash('sha256')
      .update(`${cleanEmail}:${cleanCode}:${decoded.nonce || ''}`)
      .digest('hex');
    const hA = Buffer.from(decoded.codeHash || '');
    const hB = Buffer.from(expectedHash);
    if (hA.length !== hB.length || !crypto.timingSafeEqual(hA, hB)) {
      return { ok: false, reason: 'Incorrect verification code. Please check your inbox and try again.' };
    }
    return { ok: true };
  }

  // Validate email format, common domain typos, and DNS MX reachability
  app.post('/api/auth/validate-email', async (req: Request, res: Response) => {
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email : '';
    const check = await verifyEmailDomainDeliverable(rawEmail);
    if (!check.valid) {
      res.status(400).json({ ok: false, error: 'INVALID_EMAIL', message: check.reason });
      return;
    }
    res.json({ ok: true, email: check.normalizedEmail });
  });

  // Marketing email opt-out helper (shared by GET link click & POST RFC 8058 one-click unsubscribe)
  async function applyMarketingUnsubscribe(rawToken: string): Promise<{ ok: boolean; email?: string; reason?: string }> {
    const check = verifyMarketingUnsubscribeToken(rawToken);
    if (!check.ok || !check.email) {
      return { ok: false, reason: check.reason || 'Invalid unsubscribe link.' };
    }
    const cleanEmail = check.email;
    const nowIso = new Date().toISOString();
    const sb = getSupabaseServerConfig();
    if (sb.url && sb.secretKey) {
      const profPatch = await fetchSupabaseRest(
        `profiles?email=ilike.${encodeURIComponent(cleanEmail)}`,
        {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: {
            marketing_opt_in: false,
            marketing_unsubscribed_at: nowIso,
            updated_at: nowIso,
          },
        }
      );
      if (!profPatch.ok && !isSchemaCacheMissingColumnError(profPatch)) {
        console.error('[unsubscribe] Profile update warning:', profPatch.message);
      }
      const authUser = await findSupabaseAuthUserByEmail(cleanEmail).catch(() => null);
      if (authUser?.id) {
        const currentMeta =
          authUser && typeof authUser === 'object' && 'user_metadata' in authUser
            ? ((authUser as { user_metadata?: Record<string, unknown> }).user_metadata || {})
            : {};
        await fetch(`${sb.url}/auth/v1/admin/users/${encodeURIComponent(authUser.id)}`, {
          method: 'PUT',
          headers: buildSupabaseAdminHeaders(sb.secretKey),
          body: JSON.stringify({
            user_metadata: {
              ...currentMeta,
              marketing_opt_in: false,
              marketing_unsubscribed_at: nowIso,
            },
          }),
        }).catch(() => undefined);
      }
    }
    return { ok: true, email: cleanEmail };
  }

  app.get('/api/marketing/unsubscribe', async (req: Request, res: Response) => {
    const token = typeof req.query?.token === 'string' ? req.query.token : '';
    const outcome = await applyMarketingUnsubscribe(token);
    const homeUrl = getCanonicalCustomerUrl(req);
    const safeHome = escapeHtml(homeUrl);
    if (!outcome.ok) {
      res
        .status(400)
        .type('html')
        .send(`<!doctype html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>Unsubscribe — OFFNOT ENERGY</title></head><body style="font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;padding:32px 16px;text-align:center;"><main style="max-width:480px;margin:40px auto;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:32px;"><h1 style="font-size:20px;margin:0 0 10px;">Invalid Unsubscribe Link</h1><p style="font-size:14px;color:#475569;line-height:1.6;">${escapeHtml(outcome.reason || 'We could not verify this unsubscribe link.')} If you need help, email <a href="mailto:${OFFICIAL_SUPPORT_EMAIL}" style="color:#047857;">${OFFICIAL_SUPPORT_EMAIL}</a>.</p><p style="margin-top:20px;"><a href="${safeHome}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#047857;color:#fff;text-decoration:none;font-weight:700;font-size:14px;">Return to OFFNOT ENERGY</a></p></main></body></html>`);
      return;
    }
    res
      .status(200)
      .type('html')
      .send(`<!doctype html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>Unsubscribed — OFFNOT ENERGY</title></head><body style="font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;padding:32px 16px;text-align:center;"><main style="max-width:480px;margin:40px auto;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:32px;"><h1 style="font-size:22px;margin:0 0 10px;color:#047857;">You Are Unsubscribed</h1><p style="font-size:14px;color:#334155;line-height:1.6;"><strong>${escapeHtml(outcome.email || '')}</strong> has been removed from OFFNOT ENERGY promotional and announcement emails.</p><p style="font-size:13px;color:#475569;line-height:1.6;margin-top:10px;">You will still receive important transactional messages such as verification codes, password resets, and payment receipts for your orders.</p><p style="margin-top:22px;"><a href="${safeHome}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#047857;color:#fff;text-decoration:none;font-weight:700;font-size:14px;">Return to OFFNOT ENERGY</a></p></main></body></html>`);
  });

  app.post('/api/marketing/unsubscribe', async (req: Request, res: Response) => {
    const token =
      (typeof req.query?.token === 'string' && req.query.token) ||
      (typeof req.body?.token === 'string' && req.body.token) ||
      '';
    const outcome = await applyMarketingUnsubscribe(token);
    if (!outcome.ok) {
      res.status(400).json({ ok: false, error: 'INVALID_TOKEN', message: outcome.reason || 'Invalid unsubscribe token.' });
      return;
    }
    res.json({ ok: true, email: outcome.email, unsubscribed: true });
  });

  // 4A. Pre-Launch Waitlist Step 1: Validate fields + DNS MX & Send 6-Digit Email Verification Code
  app.post('/api/waitlist/request-verification', async (req: Request, res: Response) => {
    try {
      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({
          error: 'SUPABASE_NOT_CONFIGURED',
          message: 'Database configuration is required to join the launch waitlist.',
        });
        return;
      }

      const { name, email, phone, password, referralCode, ageConfirmed } = (req.body ?? {}) as {
        name?: string;
        email?: string;
        phone?: string;
        password?: string;
        referralCode?: string;
        ageConfirmed?: boolean;
      };

      const cleanName = typeof name === 'string' ? name.replace(/[\r\n]+/g, ' ').trim().slice(0, 120) : '';
      const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase().slice(0, 160) : '';
      const cleanPhone = typeof phone === 'string' ? phone.replace(/[^\d+\-\s()]/g, '').trim().slice(0, 32) : '';
      const digits = normalizePhoneE164Digits(cleanPhone);

      if (ageConfirmed !== true) {
        res.status(400).json({
          error: 'AGE_CONFIRMATION_REQUIRED',
          message: 'You must confirm that you are at least 18 years old to register.',
        });
        return;
      }

      if (cleanName.length < 2) {
        res.status(400).json({ error: 'INVALID_NAME', message: 'Please enter your full name.' });
        return;
      }

      const emailDomainCheck = await verifyEmailDomainDeliverable(cleanEmail);
      if (!emailDomainCheck.valid) {
        res.status(400).json({
          error: 'INVALID_EMAIL',
          message: emailDomainCheck.reason || 'Please enter a valid, active email address.',
        });
        return;
      }

      if (isOfficialStaffEmail(cleanEmail)) {
        res.status(400).json({
          error: 'STAFF_EMAIL_RESERVED',
          message: 'This email address cannot join the customer waitlist. Please sign in on the Login page.',
        });
        return;
      }

      if (digits.length < 10 || digits.length > 15) {
        res.status(400).json({
          error: 'INVALID_PHONE',
          message: 'Please enter a valid phone / WhatsApp number (10–15 digits).',
        });
        return;
      }

      // Optional referral code is strictly non-blocking during registration;
      // unrecognized or ineligible codes will be ignored cleanly on submit.

      const launchState = await readLaunchSettingsRow();
      const existingProfRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(
        `profiles?select=id,waitlist_status&email=ilike.${encodeURIComponent(cleanEmail)}&limit=1`
      );
      const existingProf =
        existingProfRes.ok && Array.isArray(existingProfRes.data) ? existingProfRes.data[0] : null;

      if (existingProf?.waitlist_status === 'ACTIVE' && launchState.storeStatus !== 'LIVE') {
        res.status(409).json({
          error: 'ALREADY_REGISTERED',
          message: 'An account with this email already exists. Please click Login to sign in.',
        });
        return;
      }

      const existingAuth = await findSupabaseAuthUserByEmail(cleanEmail);
      const validPassword =
        typeof password === 'string' &&
        password.length >= 8 &&
        /[A-Za-z]/.test(password) &&
        /\d/.test(password);
      if (!existingAuth?.id && !validPassword) {
        res.status(400).json({
          error: 'INVALID_PASSWORD',
          message: 'Please create a password (at least 8 characters with both letters and numbers).',
        });
        return;
      }

      const otpCode = String(crypto.randomInt(100000, 1000000));
      const verificationToken = createEmailVerificationToken(cleanEmail, otpCode);
      const canonicalUrl = getCanonicalCustomerUrl(req);

      const verificationBody =
        `Your OFFNOT ENERGY email verification code is:\n\n` +
        `${otpCode}\n\n` +
        `Enter this 6-digit code on the Waitlist page within 15 minutes to confirm your email address and activate your waitlist registration.\n\n` +
        `If you did not request this, you can safely ignore this email.`;

      const emailRes = await dispatchServerEmail({
        to: cleanEmail,
        subject: `${otpCode} is your OFFNOT ENERGY Verification Code`,
        html: `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;background:#ffffff;">
          <div style="display:inline-block;padding:4px 10px;border-radius:6px;background:#ecfdf5;color:#047857;font-size:11px;font-weight:700;letter-spacing:0.06em;margin-bottom:12px;">EMAIL VERIFICATION</div>
          <h2 style="color:#0f172a;margin:0 0 10px 0;">Verify Your Email Address</h2>
          <p style="color:#334155;font-size:14px;margin:0 0 12px 0;">Hello ${escapeHtml(cleanName)},</p>
          <p style="color:#334155;font-size:14px;line-height:1.6;margin:0 0 16px 0;">Please use the 6-digit verification code below to confirm your email address for the OFFNOT ENERGY Launch Waitlist:</p>
          <div style="margin:18px 0;padding:16px;border-radius:10px;background:#f8fafc;border:1px solid #cbd5e1;text-align:center;">
            <span style="font-family:ui-monospace,SFMono-Regular,monospace;font-size:30px;font-weight:800;letter-spacing:8px;color:#047857;">${otpCode}</span>
          </div>
          <p style="color:#475569;font-size:13px;line-height:1.5;margin:0 0 16px 0;">This code expires in <strong>15 minutes</strong>. Verifying ensures we only send store launch updates and receipts to your real inbox.</p>
          <p style="color:#64748b;font-size:12px;margin:0;">Store Link: <a href="${escapeHtml(canonicalUrl)}" style="color:#047857;">${escapeHtml(canonicalUrl)}</a></p>
          <hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;"/>
          <p style="color:#64748b;font-size:12px;margin:0;">OFFNOT ENERGY · Customer Service: ${OFFICIAL_SUPPORT_PHONE} · ${OFFICIAL_SUPPORT_EMAIL}</p>
        </div>`,
      });

      if (!emailRes.delivered) {
        const cleanErr = sanitizeEmailErrorForClient(emailRes.error || 'Email delivery failed.');
        console.error('[waitlist] Verification email delivery failed:', {
          provider: emailRes.provider,
          error: emailRes.error,
        });

        res.status(502).json({
          ok: false,
          error: 'EMAIL_DELIVERY_FAILED',
          message: `Unable to deliver verification email to ${cleanEmail} right now. ${cleanErr}`,
          provider: emailRes.provider,
          fallbackPreviewText: verificationBody ? undefined : undefined,
        });
        return;
      }

      res.json({
        ok: true,
        email: cleanEmail,
        verificationToken,
        expiresInMinutes: 15,
        provider: emailRes.provider,
      });
    } catch (err) {
      res.status(500).json({
        error: 'VERIFICATION_SEND_ERROR',
        message: err instanceof Error ? err.message : 'Unable to send email verification code.',
      });
    }
  });

  // 4B. Pre-Launch Waitlist Step 2: Verify 6-Digit Email Code, Create Verified Waitlist User & Send Welcome Mail
  app.post('/api/waitlist/register', async (req: Request, res: Response) => {
    try {
      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({
          error: 'SUPABASE_NOT_CONFIGURED',
          message: 'Database configuration is required to join the launch waitlist.',
        });
        return;
      }

      const {
        name,
        email,
        phone,
        accountType,
        password,
        verificationCode,
        verificationToken,
        referralCode,
        marketingOptIn,
        ageConfirmed,
      } = (req.body ?? {}) as {
        name?: string;
        email?: string;
        phone?: string;
        accountType?: string;
        password?: string;
        verificationCode?: string;
        verificationToken?: string;
        referralCode?: string;
        marketingOptIn?: boolean;
        ageConfirmed?: boolean;
      };

      const cleanName = typeof name === 'string' ? name.replace(/[\r\n]+/g, ' ').trim().slice(0, 120) : '';
      const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase().slice(0, 160) : '';
      const cleanPhone = typeof phone === 'string' ? phone.replace(/[^\d+\-\s()]/g, '').trim().slice(0, 32) : '';
      const digits = normalizePhoneE164Digits(cleanPhone);
      const cleanType = accountType === 'installer' ? 'installer' : 'end_user';
      const cleanMarketingOptIn = marketingOptIn === true;

      if (ageConfirmed !== true) {
        res.status(400).json({
          error: 'AGE_CONFIRMATION_REQUIRED',
          message: 'You must confirm that you are at least 18 years old to register.',
        });
        return;
      }

      if (cleanName.length < 2) {
        res.status(400).json({ error: 'INVALID_NAME', message: 'Please enter your full name.' });
        return;
      }
      const emailDomainCheck = await verifyEmailDomainDeliverable(cleanEmail);
      if (!emailDomainCheck.valid) {
        res.status(400).json({
          error: 'INVALID_EMAIL',
          message: emailDomainCheck.reason || 'Please enter a valid email address.',
        });
        return;
      }
      if (isOfficialStaffEmail(cleanEmail)) {
        res.status(400).json({
          error: 'STAFF_EMAIL_RESERVED',
          message: 'This email address cannot join the customer waitlist. Please sign in on the Login page.',
        });
        return;
      }
      if (digits.length < 10 || digits.length > 15) {
        res.status(400).json({
          error: 'INVALID_PHONE',
          message: 'Please enter a valid phone / WhatsApp number (10–15 digits).',
        });
        return;
      }

      const cleanReferralInput = normalizeReferralCodeInput(referralCode);
      let resolvedReferral: ResolvedReferralValidationResult['referral'] | null = null;
      let referralWarning: string | undefined;
      if (cleanReferralInput) {
        const phase4Helpers = createPhase4Helpers({
          ...deps,
          getCanonicalUrl: getCanonicalCustomerUrl,
        });
        const refCheck = await phase4Helpers.resolveValidReferralCode(cleanReferralInput, {
          customerEmail: cleanEmail,
          customerPhone: cleanPhone,
        });
        if (refCheck.valid && refCheck.referral) {
          resolvedReferral = refCheck.referral;
        } else {
          // Non-blocking safeguard: invalid referral codes never block registration
          referralWarning =
            refCheck.message || 'Entered referral code was not recognized and was ignored.';
        }
      }

      // Enforce verified email ownership via 6-digit OTP verification token
      const otpCheck = verifyEmailVerificationToken(
        verificationToken || '',
        cleanEmail,
        verificationCode || ''
      );
      if (!otpCheck.ok) {
        res.status(400).json({
          error: 'INVALID_VERIFICATION_CODE',
          message: otpCheck.reason || 'Email verification is required before joining the waitlist.',
        });
        return;
      }

      const launchState = await readLaunchSettingsRow();
      const nowIso = new Date().toISOString();
      const targetWaitlistStatus = launchState.storeStatus === 'LIVE' ? 'ACTIVE' : 'WAITLIST';

      let existingProfRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(
        `profiles?select=id,waitlist_status&email=ilike.${encodeURIComponent(cleanEmail)}&limit=1`
      );
      if (!existingProfRes.ok && isSchemaCacheMissingColumnError(existingProfRes, 'waitlist_status')) {
        existingProfRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(
          `profiles?select=id&email=ilike.${encodeURIComponent(cleanEmail)}&limit=1`
        );
      }
      const existingProf =
        existingProfRes.ok && Array.isArray(existingProfRes.data) ? existingProfRes.data[0] : null;

      if (existingProf?.waitlist_status === 'ACTIVE' && launchState.storeStatus !== 'LIVE') {
        res.status(409).json({
          error: 'ALREADY_REGISTERED',
          message: 'An account with this email already exists. Please click Login to sign in.',
        });
        return;
      }

      const validPassword =
        typeof password === 'string' &&
        password.length >= 8 &&
        /[A-Za-z]/.test(password) &&
        /\d/.test(password);

      // Ensure auth user if doesn't exist yet (email_confirm is true ONLY after OTP verification succeeded above)
      let authUserId: string | null = null;
      const existingAuth = await findSupabaseAuthUserByEmail(cleanEmail);
      if (existingAuth?.id) {
        authUserId = existingAuth.id;
        await fetch(`${sb.url}/auth/v1/admin/users/${encodeURIComponent(existingAuth.id)}`, {
          method: 'PUT',
          headers: buildSupabaseAdminHeaders(sb.secretKey),
          body: JSON.stringify({ email_confirm: true }),
        }).catch(() => undefined);
      } else {
        if (!validPassword) {
          res.status(400).json({
            error: 'INVALID_PASSWORD',
            message: 'Please create a password (at least 8 characters with both letters and numbers).',
          });
          return;
        }
        const createAuthRes = await fetch(`${sb.url}/auth/v1/admin/users`, {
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
              account_type: cleanType,
              installer_network_joined: cleanType === 'installer',
              waitlist_status: targetWaitlistStatus,
              email_verified_at: nowIso,
              marketing_opt_in: cleanMarketingOptIn,
              ...(cleanMarketingOptIn ? { marketing_opt_in_at: nowIso } : {}),
              age_confirmed_18_plus: true,
              age_confirmed_at: nowIso,
            },
          }),
        });
        if (!createAuthRes.ok) {
          const authErrJson = (await createAuthRes.json().catch(() => ({}))) as {
            msg?: string;
            message?: string;
            error_description?: string;
          };
          res.status(400).json({
            error: 'AUTH_CREATE_FAILED',
            message:
              authErrJson.msg ||
              authErrJson.message ||
              authErrJson.error_description ||
              'Unable to register waitlist account password. Please try again.',
          });
          return;
        }
        const created = (await createAuthRes.json().catch(() => ({}))) as { id?: string };
        if (created.id) authUserId = created.id;
      }

      let profileId = existingProf?.id ? String(existingProf.id) : '';

      const regSource = resolvedReferral
        ? resolvedReferral.referralOwnerType === 'customer'
          ? 'CUSTOMER_REFERRAL'
          : 'STAFF_ASSISTED'
        : 'SELF_REGISTRATION';

      if (profileId) {
        const patchBody: Record<string, unknown> = {
          display_name: cleanName,
          phone: cleanPhone,
          account_type: cleanType,
          ...(authUserId ? { auth_user_id: authUserId } : {}),
          ...(existingProf?.waitlist_status !== 'ACTIVE' || launchState.storeStatus !== 'LIVE'
            ? { waitlist_status: targetWaitlistStatus, waitlist_joined_at: nowIso }
            : {}),
          ...(resolvedReferral
            ? {
                registration_source: regSource,
                referral_owner_type: resolvedReferral.referralOwnerType,
                referrer_profile_id: resolvedReferral.referrerProfileId || null,
                registered_by_staff_id:
                  resolvedReferral.referralOwnerType === 'staff'
                    ? resolvedReferral.staffProfileId || null
                    : null,
                registered_branch: resolvedReferral.branch,
                referral_code_used: resolvedReferral.referralCode,
                ...(resolvedReferral.referralOwnerType === 'staff'
                  ? { referral_code_id: resolvedReferral.referralCodeId }
                  : { customer_referral_code_id: resolvedReferral.referralCodeId }),
              }
            : {}),
          marketing_opt_in: cleanMarketingOptIn,
          ...(cleanMarketingOptIn ? { marketing_opt_in_at: nowIso, marketing_unsubscribed_at: null } : {}),
          age_confirmed_18_plus: true,
          age_confirmed_at: nowIso,
          updated_at: nowIso,
        };
        let pRes = await fetchSupabaseRest(`profiles?id=eq.${encodeURIComponent(profileId)}`, {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: patchBody,
        });
        if (!pRes.ok && isSchemaCacheMissingColumnError(pRes)) {
          delete patchBody.waitlist_status;
          delete patchBody.waitlist_joined_at;
          delete patchBody.marketing_opt_in;
          delete patchBody.marketing_opt_in_at;
          delete patchBody.marketing_unsubscribed_at;
          delete patchBody.age_confirmed_18_plus;
          delete patchBody.age_confirmed_at;
          delete patchBody.referral_owner_type;
          delete patchBody.referrer_profile_id;
          delete patchBody.referral_code_used;
          delete patchBody.referral_code_id;
          delete patchBody.customer_referral_code_id;
          delete patchBody.registration_source;
          delete patchBody.registered_by_staff_id;
          delete patchBody.registered_branch;
          await fetchSupabaseRest(`profiles?id=eq.${encodeURIComponent(profileId)}`, {
            method: 'PATCH',
            prefer: 'return=minimal',
            body: patchBody,
          });
        }
      } else {
        const insertBody: Record<string, unknown> = {
          ...(authUserId ? { auth_user_id: authUserId } : {}),
          display_name: cleanName,
          email: cleanEmail,
          phone: cleanPhone,
          account_type: cleanType,
          installer_network_joined: cleanType === 'installer',
          default_city: 'Ibadan',
          default_state: 'Oyo State',
          waitlist_status: targetWaitlistStatus,
          waitlist_joined_at: nowIso,
          registration_source: regSource,
          marketing_opt_in: cleanMarketingOptIn,
          ...(cleanMarketingOptIn ? { marketing_opt_in_at: nowIso } : {}),
          age_confirmed_18_plus: true,
          age_confirmed_at: nowIso,
          ...(resolvedReferral
            ? {
                referral_owner_type: resolvedReferral.referralOwnerType,
                referrer_profile_id: resolvedReferral.referrerProfileId || null,
                registered_by_staff_id:
                  resolvedReferral.referralOwnerType === 'staff'
                    ? resolvedReferral.staffProfileId || null
                    : null,
                registered_branch: resolvedReferral.branch,
                referral_code_used: resolvedReferral.referralCode,
                ...(resolvedReferral.referralOwnerType === 'staff'
                  ? { referral_code_id: resolvedReferral.referralCodeId }
                  : { customer_referral_code_id: resolvedReferral.referralCodeId }),
              }
            : {}),
        };
        let insRes = await fetchSupabaseRest<Array<{ id: string }>>('profiles?select=id', {
          method: 'POST',
          prefer: 'return=representation',
          body: insertBody,
        });
        if (!insRes.ok && isSchemaCacheMissingColumnError(insRes)) {
          delete insertBody.referral_owner_type;
          delete insertBody.referrer_profile_id;
          delete insertBody.registration_source;
          delete insertBody.registered_by_staff_id;
          delete insertBody.registered_branch;
          delete insertBody.referral_code_used;
          delete insertBody.referral_code_id;
          delete insertBody.customer_referral_code_id;
          delete insertBody.marketing_opt_in;
          delete insertBody.marketing_opt_in_at;
          delete insertBody.age_confirmed_18_plus;
          delete insertBody.age_confirmed_at;
          if (isSchemaCacheMissingColumnError(insRes, 'waitlist_status')) {
            delete insertBody.waitlist_status;
            delete insertBody.waitlist_joined_at;
          }
          insRes = await fetchSupabaseRest<Array<{ id: string }>>('profiles?select=id', {
            method: 'POST',
            prefer: 'return=representation',
            body: insertBody,
          });
        }
        if (insRes.ok && Array.isArray(insRes.data) && insRes.data[0]?.id) {
          profileId = String(insRes.data[0].id);
        }
      }

      if (profileId) {
        await fetchSupabaseRest('customers?on_conflict=profile_id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=minimal',
          body: {
            profile_id: profileId,
            full_name: cleanName,
            email: cleanEmail,
            phone: cleanPhone,
            phone_normalized: digits,
            account_type: cleanType,
            registration_source: regSource,
            ...(resolvedReferral
              ? {
                  referral_owner_type: resolvedReferral.referralOwnerType,
                  referrer_profile_id: resolvedReferral.referrerProfileId || null,
                  registered_by_staff_id:
                    resolvedReferral.referralOwnerType === 'staff'
                      ? resolvedReferral.staffProfileId || null
                      : null,
                  registered_branch: resolvedReferral.branch,
                  referral_code_used: resolvedReferral.referralCode,
                  ...(resolvedReferral.referralOwnerType === 'staff'
                    ? { referral_code_id: resolvedReferral.referralCodeId }
                    : { customer_referral_code_id: resolvedReferral.referralCodeId }),
                }
              : {}),
          },
        })
          .then((r) =>
            !r.ok && isSchemaCacheMissingColumnError(r)
              ? fetchSupabaseRest('customers?on_conflict=profile_id', {
                  method: 'POST',
                  prefer: 'resolution=merge-duplicates,return=minimal',
                  body: {
                    profile_id: profileId,
                    full_name: cleanName,
                    email: cleanEmail,
                    phone: cleanPhone,
                    account_type: cleanType,
                  },
                })
              : r
          )
          .catch(() => undefined);

        const existingAttrRes = await fetchSupabaseRest<Array<{ id: string }>>(
          `customer_registration_attributions?select=id&customer_profile_id=eq.${encodeURIComponent(profileId)}&activation_status=neq.DUPLICATE_ATTEMPT&limit=1`
        ).catch(() => ({ ok: false, data: null }));
        const hasExistingAttr =
          existingAttrRes.ok && Array.isArray(existingAttrRes.data) && existingAttrRes.data.length > 0;
        if (!hasExistingAttr) {
          const attrInsertBody: Record<string, unknown> = {
            id: `attr_${resolvedReferral ? 'ref' : 'self'}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
            customer_profile_id: profileId,
            customer_name: cleanName,
            customer_phone: cleanPhone,
            customer_phone_normalized: digits,
            customer_email: cleanEmail,
            customer_type: cleanType,
            staff_profile_id:
              resolvedReferral?.referralOwnerType === 'staff'
                ? resolvedReferral.staffProfileId || null
                : null,
            staff_name: resolvedReferral ? resolvedReferral.staffName : 'Self Registration',
            staff_email: resolvedReferral ? resolvedReferral.staffEmail : '',
            staff_role: resolvedReferral ? resolvedReferral.staffRole : '',
            branch: resolvedReferral ? resolvedReferral.branch : 'Online Waitlist',
            registration_source: regSource,
            referral_owner_type: resolvedReferral?.referralOwnerType || null,
            referrer_profile_id: resolvedReferral?.referrerProfileId || null,
            referral_code_used: resolvedReferral?.referralCode || null,
            referral_code_id:
              resolvedReferral?.referralOwnerType === 'staff'
                ? resolvedReferral.referralCodeId
                : null,
            customer_referral_code_id:
              resolvedReferral?.referralOwnerType === 'customer'
                ? resolvedReferral.referralCodeId
                : null,
            waitlist_status: targetWaitlistStatus,
            account_status: targetWaitlistStatus,
            activation_status: 'ACTIVATED',
            activated_at: nowIso,
            notes: resolvedReferral
              ? resolvedReferral.referralOwnerType === 'customer'
                ? `Verified waitlist registration via customer referral code ${resolvedReferral.referralCode}.`
                : `Verified waitlist registration via referral code ${resolvedReferral.referralCode}.`
              : referralWarning
                ? 'Verified waitlist self-registration (unrecognized referral code ignored).'
                : 'Verified waitlist self-registration (no referral code).',
          };
          await fetchSupabaseRest('customer_registration_attributions', {
            method: 'POST',
            prefer: 'return=minimal',
            body: attrInsertBody,
          })
            .then((r) => {
              if (!r.ok && isSchemaCacheMissingColumnError(r)) {
                delete attrInsertBody.referral_owner_type;
                delete attrInsertBody.referrer_profile_id;
                delete attrInsertBody.referral_code_used;
                delete attrInsertBody.referral_code_id;
                delete attrInsertBody.customer_referral_code_id;
                delete attrInsertBody.waitlist_status;
                delete attrInsertBody.account_status;
                return fetchSupabaseRest('customer_registration_attributions', {
                  method: 'POST',
                  prefer: 'return=minimal',
                  body: attrInsertBody,
                });
              }
              return r;
            })
            .catch(() => undefined);
        }

        if (!isOfficialStaffEmail(cleanEmail) && !isSuperAdminEmail(cleanEmail)) {
          await createPhase4Helpers({ ...deps, getCanonicalUrl: getCanonicalCustomerUrl })
            .ensureCustomerReferralCode({
              customerProfileId: profileId,
              customerEmail: cleanEmail,
              customerName: cleanName,
            })
            .catch(() => undefined);
        }
      }

      const canonicalUrl = getCanonicalCustomerUrl(req);
      const welcomeSubject = 'Welcome to OFFNOT ENERGY Official Online Store Waitlist';
      const welcomeMessage =
        `Thank you for verifying your email and registering with OFFNOT ENERGY! Your waitlist account is confirmed ` +
        `(Target launch date: ${launchState.scheduledLaunchDate}). When our online store officially launches, ` +
        `we will notify you by Email and SMS so you can sign in and shop genuine inverters, batteries, solar panels, ` +
        `and pay-small-small instalment plans up to 1 year. Customer Service: ${OFFICIAL_SUPPORT_PHONE}.`;

      const [emailResult, smsResult] = await Promise.all([
        dispatchServerEmail({
          to: cleanEmail,
          subject: welcomeSubject,
          html: buildBrandedLaunchEmailHtml({
            recipientName: cleanName,
            headline: 'Welcome to the OFFNOT ENERGY Launch Waitlist!',
            bodyText: welcomeMessage,
            ctaLabel: 'Bookmark Official Store',
            ctaUrl: canonicalUrl,
            escapeHtml,
          }),
        }),
        dispatchServerSms({
          phoneDigits: digits,
          recipientName: cleanName,
          message: `Welcome to OFFNOT ENERGY, ${cleanName}! Your email is verified and you are on our launch waitlist. Support: ${OFFICIAL_SUPPORT_PHONE}`,
        }),
      ]);

      await Promise.allSettled([
        safeInsertNotificationJob({
          userId: profileId || null,
          recipientEmail: cleanEmail,
          recipientPhone: cleanPhone,
          recipientName: cleanName,
          channel: 'email',
          campaignKey: `waitlist_welcome:${cleanEmail}`,
          status: emailResult.status,
          provider: emailResult.provider,
          errorMessage: emailResult.error || '',
          attempts: 1,
          sentAt: emailResult.delivered ? nowIso : null,
        }),
        safeInsertNotificationJob({
          userId: profileId || null,
          recipientEmail: cleanEmail,
          recipientPhone: cleanPhone,
          recipientName: cleanName,
          channel: 'sms',
          campaignKey: `waitlist_welcome_sms:${cleanEmail}`,
          status: smsResult.status,
          provider: smsResult.provider,
          errorMessage: smsResult.error || '',
          attempts: 1,
          sentAt: smsResult.delivered ? nowIso : null,
        }),
        profileId
          ? fetchSupabaseRest(`profiles?id=eq.${encodeURIComponent(profileId)}`, {
              method: 'PATCH',
              prefer: 'return=minimal',
              body: {
                launch_email_status: emailResult.status,
                launch_sms_status: smsResult.status,
              },
            }).catch(() => undefined)
          : Promise.resolve(null),
      ]);

      res.status(201).json({
        ok: true,
        profileId,
        emailVerified: true,
        waitlistStatus: targetWaitlistStatus,
        alreadyExisted: Boolean(existingProf),
        accountCreatedWithPassword: Boolean(authUserId && !existingAuth && password),
        ...(referralWarning ? { referralWarning } : {}),
        emailDelivery: emailResult,
        smsDelivery: smsResult,
      });
    } catch (err) {
      res.status(500).json({
        error: 'WAITLIST_REGISTER_ERROR',
        message: err instanceof Error ? err.message : 'Unable to register on waitlist right now.',
      });
    }
  });

  // 4C. Pre-Launch Auth Sign-Up Sync (bridges AuthPage sign-ups immediately into Waitlist & Profiles)
  app.post('/api/waitlist/sync-signup', async (req: Request, res: Response) => {
    try {
      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.json({ ok: false, skipped: true });
        return;
      }
      const { authUserId, email, name, phone, accountType, referralCode, marketingOptIn, ageConfirmed } = (req.body ?? {}) as {
        authUserId?: string;
        email?: string;
        name?: string;
        phone?: string;
        accountType?: string;
        referralCode?: string;
        marketingOptIn?: boolean;
        ageConfirmed?: boolean;
      };
      const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase().slice(0, 160) : '';
      if (!isValidEmail(cleanEmail) || isOfficialStaffEmail(cleanEmail)) {
        res.status(400).json({ ok: false, error: 'INVALID_EMAIL' });
        return;
      }

      // Verify user exists in Supabase Auth so arbitrary unauthenticated requests cannot inject rows
      const verifiedAuth =
        (authUserId ? await findSupabaseAuthUserById(authUserId) : null) ||
        (await findSupabaseAuthUserByEmail(cleanEmail));
      if (!verifiedAuth || String(verifiedAuth.email || '').trim().toLowerCase() !== cleanEmail) {
        res.status(404).json({ ok: false, error: 'AUTH_USER_NOT_FOUND' });
        return;
      }

      // Do not register active staff accounts on waitlist
      const staffCheck = await fetchSupabaseRest<Array<{ email?: string; active?: boolean }>>(
        `admin_users?select=email,active&email=ilike.${encodeURIComponent(cleanEmail)}&limit=1`
      );
      if (staffCheck.ok && Array.isArray(staffCheck.data) && staffCheck.data[0]?.active !== false && staffCheck.data[0]) {
        res.json({ ok: true, skippedStaff: true });
        return;
      }

      const launchState = await readLaunchSettingsRow();
      const targetWaitlistStatus = launchState.storeStatus === 'LIVE' ? 'ACTIVE' : 'WAITLIST';
      const nowIso = new Date().toISOString();

      const meta = (verifiedAuth as { user_metadata?: Record<string, unknown> }).user_metadata || {};
      const cleanName =
        (typeof name === 'string' && name.replace(/[\r\n]+/g, ' ').trim().slice(0, 120)) ||
        String(meta.display_name || meta.full_name || cleanEmail.split('@')[0] || 'OFFNOT Customer').slice(0, 120);
      const cleanPhone =
        (typeof phone === 'string' && phone.replace(/[^\d+\-\s()]/g, '').trim().slice(0, 32)) ||
        String(meta.phone || '').slice(0, 32);
      const cleanType =
        accountType === 'installer' || meta.account_type === 'installer' ? 'installer' : 'end_user';
      const cleanMarketingOptIn =
        typeof marketingOptIn === 'boolean' ? marketingOptIn : meta.marketing_opt_in === true;
      const cleanAgeConfirmed =
        typeof ageConfirmed === 'boolean' ? ageConfirmed : meta.age_confirmed_18_plus === true;

      const cleanReferralInput = normalizeReferralCodeInput(referralCode ?? meta.referral_code);
      let resolvedReferral: ResolvedReferralValidationResult['referral'] | null = null;
      let referralWarning: string | undefined;
      if (cleanReferralInput) {
        const phase4Helpers = createPhase4Helpers({
          ...deps,
          getCanonicalUrl: getCanonicalCustomerUrl,
        });
        const refCheck = await phase4Helpers.resolveValidReferralCode(cleanReferralInput, {
          customerEmail: cleanEmail,
          customerPhone: cleanPhone,
        });
        if (refCheck.valid && refCheck.referral) {
          resolvedReferral = refCheck.referral;
        } else {
          referralWarning =
            refCheck.message || 'Entered referral code was not recognized and was ignored.';
        }
      }

      const regSource = resolvedReferral
        ? resolvedReferral.referralOwnerType === 'customer'
          ? 'CUSTOMER_REFERRAL'
          : 'STAFF_ASSISTED'
        : 'SELF_REGISTRATION';

      let existingProfRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(
        `profiles?select=id,auth_user_id,waitlist_status,waitlist_joined_at&email=ilike.${encodeURIComponent(cleanEmail)}&limit=1`
      );
      if (!existingProfRes.ok && isSchemaCacheMissingColumnError(existingProfRes)) {
        existingProfRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(
          `profiles?select=id,auth_user_id&email=ilike.${encodeURIComponent(cleanEmail)}&limit=1`
        );
      }
      const existingProf =
        existingProfRes.ok && Array.isArray(existingProfRes.data) ? existingProfRes.data[0] : null;
      let profileId = existingProf?.id ? String(existingProf.id) : '';

      if (profileId) {
        if (existingProf?.waitlist_status !== 'ACTIVE' && launchState.storeStatus !== 'LIVE') {
          const patchBody: Record<string, unknown> = {
            auth_user_id: existingProf?.auth_user_id || verifiedAuth.id,
            display_name: cleanName,
            phone: cleanPhone || undefined,
            account_type: cleanType,
            waitlist_status: targetWaitlistStatus,
            waitlist_joined_at: existingProf?.waitlist_joined_at || nowIso,
            ...(resolvedReferral
              ? {
                  registration_source: regSource,
                  referral_owner_type: resolvedReferral.referralOwnerType,
                  referrer_profile_id: resolvedReferral.referrerProfileId || null,
                  registered_by_staff_id:
                    resolvedReferral.referralOwnerType === 'staff'
                      ? resolvedReferral.staffProfileId || null
                      : null,
                  registered_branch: resolvedReferral.branch,
                  referral_code_used: resolvedReferral.referralCode,
                  ...(resolvedReferral.referralOwnerType === 'staff'
                    ? { referral_code_id: resolvedReferral.referralCodeId }
                    : { customer_referral_code_id: resolvedReferral.referralCodeId }),
                }
              : {}),
            ...(cleanMarketingOptIn
              ? { marketing_opt_in: true, marketing_opt_in_at: nowIso, marketing_unsubscribed_at: null }
              : { marketing_opt_in: false }),
            ...(cleanAgeConfirmed ? { age_confirmed_18_plus: true, age_confirmed_at: nowIso } : {}),
            updated_at: nowIso,
          };
          const pRes = await fetchSupabaseRest(`profiles?id=eq.${encodeURIComponent(profileId)}`, {
            method: 'PATCH',
            prefer: 'return=minimal',
            body: patchBody,
          });
          if (!pRes.ok && isSchemaCacheMissingColumnError(pRes)) {
            await fetchSupabaseRest(`profiles?id=eq.${encodeURIComponent(profileId)}`, {
              method: 'PATCH',
              prefer: 'return=minimal',
              body: {
                auth_user_id: existingProf?.auth_user_id || verifiedAuth.id,
                display_name: cleanName,
                ...(cleanPhone ? { phone: cleanPhone } : {}),
                account_type: cleanType,
                updated_at: nowIso,
              },
            });
          }
        }
      } else {
        const insertBody: Record<string, unknown> = {
          auth_user_id: verifiedAuth.id,
          display_name: cleanName,
          email: cleanEmail,
          phone: cleanPhone,
          account_type: cleanType,
          installer_network_joined: cleanType === 'installer',
          default_city: 'Ibadan',
          default_state: 'Oyo State',
          waitlist_status: targetWaitlistStatus,
          waitlist_joined_at: nowIso,
          registration_source: regSource,
          marketing_opt_in: cleanMarketingOptIn,
          ...(cleanMarketingOptIn ? { marketing_opt_in_at: nowIso } : {}),
          ...(cleanAgeConfirmed ? { age_confirmed_18_plus: true, age_confirmed_at: nowIso } : {}),
          ...(resolvedReferral
            ? {
                referral_owner_type: resolvedReferral.referralOwnerType,
                referrer_profile_id: resolvedReferral.referrerProfileId || null,
                registered_by_staff_id:
                  resolvedReferral.referralOwnerType === 'staff'
                    ? resolvedReferral.staffProfileId || null
                    : null,
                registered_branch: resolvedReferral.branch,
                referral_code_used: resolvedReferral.referralCode,
                ...(resolvedReferral.referralOwnerType === 'staff'
                  ? { referral_code_id: resolvedReferral.referralCodeId }
                  : { customer_referral_code_id: resolvedReferral.referralCodeId }),
              }
            : {}),
        };
        let insRes = await fetchSupabaseRest<Array<{ id: string }>>('profiles?select=id', {
          method: 'POST',
          prefer: 'return=representation',
          body: insertBody,
        });
        if (!insRes.ok && isSchemaCacheMissingColumnError(insRes)) {
          delete insertBody.referral_owner_type;
          delete insertBody.referrer_profile_id;
          delete insertBody.registration_source;
          delete insertBody.registered_by_staff_id;
          delete insertBody.registered_branch;
          delete insertBody.referral_code_used;
          delete insertBody.referral_code_id;
          delete insertBody.customer_referral_code_id;
          delete insertBody.marketing_opt_in;
          delete insertBody.marketing_opt_in_at;
          delete insertBody.age_confirmed_18_plus;
          delete insertBody.age_confirmed_at;
          if (isSchemaCacheMissingColumnError(insRes, 'waitlist_status')) {
            delete insertBody.waitlist_status;
            delete insertBody.waitlist_joined_at;
          }
          insRes = await fetchSupabaseRest<Array<{ id: string }>>('profiles?select=id', {
            method: 'POST',
            prefer: 'return=representation',
            body: insertBody,
          });
        }
        if (insRes.ok && Array.isArray(insRes.data) && insRes.data[0]?.id) {
          profileId = String(insRes.data[0].id);
        }
      }

      if (profileId) {
        const cleanDigits = normalizePhoneE164Digits(cleanPhone);
        await fetchSupabaseRest('customers?on_conflict=profile_id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=minimal',
          body: {
            profile_id: profileId,
            full_name: cleanName,
            email: cleanEmail,
            phone: cleanPhone,
            ...(cleanDigits ? { phone_normalized: cleanDigits } : {}),
            account_type: cleanType,
            registration_source: regSource,
            ...(resolvedReferral
              ? {
                  referral_owner_type: resolvedReferral.referralOwnerType,
                  referrer_profile_id: resolvedReferral.referrerProfileId || null,
                  registered_by_staff_id:
                    resolvedReferral.referralOwnerType === 'staff'
                      ? resolvedReferral.staffProfileId || null
                      : null,
                  registered_branch: resolvedReferral.branch,
                  referral_code_used: resolvedReferral.referralCode,
                  ...(resolvedReferral.referralOwnerType === 'staff'
                    ? { referral_code_id: resolvedReferral.referralCodeId }
                    : { customer_referral_code_id: resolvedReferral.referralCodeId }),
                }
              : {}),
          },
        })
          .then((r) =>
            !r.ok && isSchemaCacheMissingColumnError(r)
              ? fetchSupabaseRest('customers?on_conflict=profile_id', {
                  method: 'POST',
                  prefer: 'resolution=merge-duplicates,return=minimal',
                  body: {
                    profile_id: profileId,
                    full_name: cleanName,
                    email: cleanEmail,
                    phone: cleanPhone,
                    account_type: cleanType,
                  },
                })
              : r
          )
          .catch(() => undefined);

        const existingAttrRes = await fetchSupabaseRest<Array<{ id: string }>>(
          `customer_registration_attributions?select=id&customer_profile_id=eq.${encodeURIComponent(profileId)}&activation_status=neq.DUPLICATE_ATTEMPT&limit=1`
        ).catch(() => ({ ok: false, data: null }));
        const hasExistingAttr =
          existingAttrRes.ok && Array.isArray(existingAttrRes.data) && existingAttrRes.data.length > 0;
        if (!hasExistingAttr && (cleanDigits || resolvedReferral)) {
          const attrInsertBody: Record<string, unknown> = {
            id: `attr_${resolvedReferral ? 'ref' : 'self'}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
            customer_profile_id: profileId,
            customer_name: cleanName,
            customer_phone: cleanPhone || 'Not provided',
            customer_phone_normalized: cleanDigits || cleanEmail,
            customer_email: cleanEmail,
            customer_type: cleanType,
            staff_profile_id:
              resolvedReferral?.referralOwnerType === 'staff'
                ? resolvedReferral.staffProfileId || null
                : null,
            staff_name: resolvedReferral ? resolvedReferral.staffName : 'Self Registration',
            staff_email: resolvedReferral ? resolvedReferral.staffEmail : '',
            staff_role: resolvedReferral ? resolvedReferral.staffRole : '',
            branch: resolvedReferral ? resolvedReferral.branch : 'Online Waitlist',
            registration_source: regSource,
            referral_owner_type: resolvedReferral?.referralOwnerType || null,
            referrer_profile_id: resolvedReferral?.referrerProfileId || null,
            referral_code_used: resolvedReferral?.referralCode || null,
            referral_code_id:
              resolvedReferral?.referralOwnerType === 'staff'
                ? resolvedReferral.referralCodeId
                : null,
            customer_referral_code_id:
              resolvedReferral?.referralOwnerType === 'customer'
                ? resolvedReferral.referralCodeId
                : null,
            waitlist_status: targetWaitlistStatus,
            account_status: targetWaitlistStatus,
            activation_status: 'ACTIVATED',
            activated_at: nowIso,
            notes: resolvedReferral
              ? resolvedReferral.referralOwnerType === 'customer'
                ? `Auth sign-up attributed to customer referral code ${resolvedReferral.referralCode}.`
                : `Auth sign-up attributed to staff referral code ${resolvedReferral.referralCode}.`
              : referralWarning
                ? 'Self sign-up waitlist sync (unrecognized referral code ignored).'
                : 'Self sign-up waitlist sync (no referral code).',
          };
          await fetchSupabaseRest('customer_registration_attributions', {
            method: 'POST',
            prefer: 'return=minimal',
            body: attrInsertBody,
          })
            .then((r) => {
              if (!r.ok && isSchemaCacheMissingColumnError(r)) {
                delete attrInsertBody.referral_owner_type;
                delete attrInsertBody.referrer_profile_id;
                delete attrInsertBody.referral_code_used;
                delete attrInsertBody.referral_code_id;
                delete attrInsertBody.customer_referral_code_id;
                delete attrInsertBody.waitlist_status;
                delete attrInsertBody.account_status;
                return fetchSupabaseRest('customer_registration_attributions', {
                  method: 'POST',
                  prefer: 'return=minimal',
                  body: attrInsertBody,
                });
              }
              return r;
            })
            .catch(() => undefined);
        }

        if (!isOfficialStaffEmail(cleanEmail) && !isSuperAdminEmail(cleanEmail)) {
          await createPhase4Helpers({ ...deps, getCanonicalUrl: getCanonicalCustomerUrl })
            .ensureCustomerReferralCode({
              customerProfileId: profileId,
              customerEmail: cleanEmail,
              customerName: cleanName,
            })
            .catch(() => undefined);
        }
      }

      res.status(200).json({
        ok: true,
        profileId,
        waitlistStatus: targetWaitlistStatus,
        registrationSource: regSource,
        referralCodeUsed: resolvedReferral?.referralCode || null,
        ...(referralWarning ? { referralWarning } : {}),
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: 'WAITLIST_SYNC_ERROR',
        message: err instanceof Error ? err.message : 'Unable to sync waitlist sign-up.',
      });
    }
  });

  // 5. Management Launch Overview (Waitlist list, jobs, audit logs, provider readiness)
  app.get('/api/admin/launch/overview', async (req: Request, res: Response) => {
    try {
      try {
        await requireManagementStaff(req);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unauthorized';
        res
          .status(msg.startsWith('FORBIDDEN:') ? 403 : 401)
          .json({ error: msg.startsWith('FORBIDDEN:') ? 'FORBIDDEN' : 'UNAUTHORIZED', message: msg.replace(/^(UNAUTHORIZED|FORBIDDEN):/, '') });
        return;
      }

      const [state, rawProfilesRes, authUsers, adminsRes, jobsRes, auditRes] = await Promise.all([
        readLaunchSettingsRow(),
        fetchSupabaseRest<Array<Record<string, unknown>>>(
          'profiles?select=id,auth_user_id,display_name,email,phone,account_type,waitlist_status,waitlist_joined_at,launch_notified_at,launch_sms_status,launch_email_status,created_at&order=created_at.desc&limit=500'
        ),
        listAllSupabaseAuthUsers(5),
        fetchSupabaseRest<Array<{ email?: string; profile_id?: string; active?: boolean }>>(
          'admin_users?select=email,profile_id,active&limit=500'
        ),
        fetchSupabaseRest<Array<Record<string, unknown>>>(
          'launch_notification_jobs?select=*&order=created_at.desc&limit=300'
        ),
        fetchSupabaseRest<Array<Record<string, unknown>>>(
          'launch_audit_logs?select=*&order=created_at.desc&limit=50'
        ),
      ]);

      // Missing-column fallback if migration 202612120001 has not been run in Supabase SQL Editor yet
      let profilesRes = rawProfilesRes;
      if (!profilesRes.ok && isSchemaCacheMissingColumnError(profilesRes)) {
        profilesRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(
          'profiles?select=id,auth_user_id,display_name,email,phone,account_type,created_at&order=created_at.desc&limit=500'
        );
      }

      const activeStaffEmails = new Set(
        (adminsRes.ok && Array.isArray(adminsRes.data) ? adminsRes.data : [])
          .filter((a) => a.active !== false && a.email)
          .map((a) => String(a.email).trim().toLowerCase())
      );

      const rawProfiles = (profilesRes.ok && Array.isArray(profilesRes.data) ? profilesRes.data : []).filter(
        (p) => {
          const email = String(p.email || '').trim().toLowerCase();
          return email && !isOfficialStaffEmail(email) && !activeStaffEmails.has(email);
        }
      );

      const authByEmail = new Map<string, SupabaseAuthAdminUser>();
      const authById = new Map<string, SupabaseAuthAdminUser>();
      for (const au of authUsers) {
        const email = String(au.email || '').trim().toLowerCase();
        if (email) authByEmail.set(email, au);
        if (au.id) authById.set(au.id, au);
      }

      const profileEmailsSeen = new Set<string>();
      const profileAuthIdsSeen = new Set<string>();
      for (const p of rawProfiles) {
        const email = String(p.email || '').trim().toLowerCase();
        if (email) profileEmailsSeen.add(email);
        if (p.auth_user_id) profileAuthIdsSeen.add(String(p.auth_user_id));
      }

      // Auto-sync any customer Supabase Auth user (e.g. just signed up on AuthPage) that does not yet have a profiles row
      const unsyncedAuthCustomers = authUsers.filter((au) => {
        const email = String(au.email || '').trim().toLowerCase();
        if (!email || isOfficialStaffEmail(email) || activeStaffEmails.has(email)) return false;
        if (profileEmailsSeen.has(email) || (au.id && profileAuthIdsSeen.has(au.id))) return false;
        const metaStatus = String(au.user_metadata?.waitlist_status || '').toUpperCase();
        return metaStatus === 'WAITLIST' || state.storeStatus !== 'LIVE';
      });

      const synthesizedProfiles: Array<Record<string, unknown>> = [];
      for (const au of unsyncedAuthCustomers.slice(0, 50)) {
        const email = String(au.email || '').trim().toLowerCase();
        const meta = au.user_metadata || {};
        const displayName = String(
          meta.display_name || meta.full_name || email.split('@')[0] || 'OFFNOT Customer'
        ).slice(0, 120);
        const phone = String(meta.phone || '').slice(0, 32);
        const accountType = meta.account_type === 'installer' ? 'installer' : 'end_user';
        const waitlistStatus =
          String(meta.waitlist_status || '') === 'WAITLIST' || state.storeStatus !== 'LIVE'
            ? 'WAITLIST'
            : 'ACTIVE';
        const joinedAt = au.created_at || new Date().toISOString();

        let createdProfileId = '';
        const insertBody: Record<string, unknown> = {
          auth_user_id: au.id,
          display_name: displayName,
          email,
          phone,
          account_type: accountType,
          installer_network_joined: accountType === 'installer',
          default_city: 'Ibadan',
          default_state: 'Oyo State',
          waitlist_status: waitlistStatus,
          waitlist_joined_at: joinedAt,
        };
        let insRes = await fetchSupabaseRest<Array<{ id: string }>>('profiles?select=id', {
          method: 'POST',
          prefer: 'return=representation',
          body: insertBody,
        });
        if (!insRes.ok && isSchemaCacheMissingColumnError(insRes)) {
          delete insertBody.waitlist_status;
          delete insertBody.waitlist_joined_at;
          insRes = await fetchSupabaseRest<Array<{ id: string }>>('profiles?select=id', {
            method: 'POST',
            prefer: 'return=representation',
            body: insertBody,
          });
        }
        if (insRes.ok && Array.isArray(insRes.data) && insRes.data[0]?.id) {
          createdProfileId = String(insRes.data[0].id);
        }

        synthesizedProfiles.push({
          id: createdProfileId || au.id,
          auth_user_id: au.id,
          display_name: displayName,
          email,
          phone,
          account_type: accountType,
          waitlist_status: waitlistStatus,
          waitlist_joined_at: joinedAt,
          launch_email_status: 'PENDING',
          launch_sms_status: 'PENDING',
          created_at: joinedAt,
        });
      }

      const enrichedProfiles: Array<Record<string, unknown>> = rawProfiles.map((p) => {
        const email = String(p.email || '').trim().toLowerCase();
        const linkedAuth =
          (p.auth_user_id ? authById.get(String(p.auth_user_id)) : undefined) || authByEmail.get(email);
        const metaStatus = String(linkedAuth?.user_metadata?.waitlist_status || '').toUpperCase();
        const derivedStatus =
          p.waitlist_status ||
          (metaStatus === 'WAITLIST'
            ? 'WAITLIST'
            : !p.waitlist_status && state.storeStatus !== 'LIVE'
              ? 'WAITLIST'
              : 'ACTIVE');
        return {
          ...p,
          waitlist_status: derivedStatus,
          waitlist_joined_at: p.waitlist_joined_at || (derivedStatus === 'WAITLIST' ? p.created_at : null),
          launch_email_status: p.launch_email_status || 'PENDING',
          launch_sms_status: p.launch_sms_status || 'PENDING',
        };
      });

      const allCustomerProfiles: Array<Record<string, unknown>> = [
        ...synthesizedProfiles,
        ...enrichedProfiles,
      ].sort((a, b) =>
        String(b.waitlist_joined_at || b.created_at || '').localeCompare(
          String(a.waitlist_joined_at || a.created_at || '')
        )
      );

      const waitlistUsers = allCustomerProfiles.filter(
        (p) => p.waitlist_status === 'WAITLIST' || Boolean(p.waitlist_joined_at)
      );

      const hasResend = Boolean(sanitizeResendApiKey(process.env.RESEND_API_KEY));
      const hasSmtp = Boolean(getSmtpServerConfig());

      res.json({
        ok: true,
        launchState: {
          storeStatus: state.storeStatus,
          scheduledLaunchDate: state.scheduledLaunchDate,
          scheduledLaunchTime: state.scheduledLaunchTime,
          scheduledLaunchEnabled: state.scheduledLaunchEnabled,
          launchAnnouncement: state.launchAnnouncement,
          publishedAt: state.publishedAt,
        },
        readiness: {
          emailConfigured: isServerEmailConfigured(),
          resendConfigured: hasResend,
          smtpConfigured: hasSmtp,
          smsConfigured: Boolean(
            process.env.TERMII_API_KEY?.trim() ||
              process.env.SMS_WEBHOOK_URL?.trim() ||
              process.env.WHATSAPP_WEBHOOK_URL?.trim()
          ),
          canonicalUrl: getCanonicalCustomerUrl(req),
        },
        waitlistUsers,
        pendingWaitlistCount: allCustomerProfiles.filter((p) => p.waitlist_status === 'WAITLIST').length,
        notificationJobs: jobsRes.ok && Array.isArray(jobsRes.data) ? jobsRes.data : [],
        auditLogs: auditRes.ok && Array.isArray(auditRes.data) ? auditRes.data : [],
      });
    } catch (err) {
      res.status(500).json({
        error: 'LAUNCH_OVERVIEW_ERROR',
        message: err instanceof Error ? err.message : 'Unable to load store launch overview.',
      });
    }
  });

  // 6. Save Launch Settings (Scheduled Date, Time, Enabled Flag, Announcement) — NEVER auto-publishes
  app.post('/api/admin/launch/settings', async (req: Request, res: Response) => {
    try {
      let actor: Awaited<ReturnType<typeof requireManagementStaff>>;
      try {
        actor = await requireManagementStaff(req);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unauthorized';
        res
          .status(msg.startsWith('FORBIDDEN:') ? 403 : 401)
          .json({ error: msg.startsWith('FORBIDDEN:') ? 'FORBIDDEN' : 'UNAUTHORIZED', message: msg.replace(/^(UNAUTHORIZED|FORBIDDEN):/, '') });
        return;
      }

      const {
        scheduledLaunchDate,
        scheduledLaunchTime,
        scheduledLaunchEnabled,
        launchAnnouncement,
      } = (req.body ?? {}) as {
        scheduledLaunchDate?: string;
        scheduledLaunchTime?: string;
        scheduledLaunchEnabled?: boolean;
        launchAnnouncement?: string;
      };

      const cleanDate =
        typeof scheduledLaunchDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(scheduledLaunchDate.trim())
          ? scheduledLaunchDate.trim()
          : '2026-12-20';
      const cleanTime =
        typeof scheduledLaunchTime === 'string' && /^\d{2}:\d{2}$/.test(scheduledLaunchTime.trim())
          ? scheduledLaunchTime.trim()
          : '09:00';
      const cleanAnnouncement =
        typeof launchAnnouncement === 'string' && launchAnnouncement.trim()
          ? launchAnnouncement.trim().slice(0, 2000)
          : 'Welcome to the official OFFNOT ENERGY online solar store!';
      const enabledFlag = Boolean(scheduledLaunchEnabled);

      const current = await readLaunchSettingsRow();
      const nowIso = new Date().toISOString();
      const nextHero = {
        ...current.hero,
        _launchConfig: {
          storeStatus: current.storeStatus,
          scheduledLaunchDate: cleanDate,
          scheduledLaunchTime: cleanTime,
          scheduledLaunchEnabled: enabledFlag,
          launchAnnouncement: cleanAnnouncement,
          publishedAt: current.publishedAt,
        },
      };

      const patchPayload: Record<string, unknown> = {
        scheduled_launch_date: cleanDate,
        scheduled_launch_time: cleanTime,
        scheduled_launch_enabled: enabledFlag,
        launch_announcement: cleanAnnouncement,
        hero_config: nextHero,
        updated_at: nowIso,
      };
      let saveRes = await fetchSupabaseRest('store_settings?id=eq.storeConfig', {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: patchPayload,
      });
      if (!saveRes.ok && isSchemaCacheMissingColumnError(saveRes)) {
        saveRes = await fetchSupabaseRest('store_settings?id=eq.storeConfig', {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: { hero_config: nextHero, updated_at: nowIso },
        });
      }
      if (!saveRes.ok) {
        res.status(500).json({ error: 'SAVE_LAUNCH_FAILED', message: saveRes.message || 'Unable to save launch settings.' });
        return;
      }

      await safeInsertLaunchAuditLog({
        action: 'UPDATE_LAUNCH_SETTINGS',
        previousStatus: current.storeStatus,
        newStatus: current.storeStatus,
        scheduledLaunchDate: cleanDate,
        scheduledLaunchTime: cleanTime,
        scheduledLaunchEnabled: enabledFlag,
        announcement: cleanAnnouncement,
        actorProfileId: actor.profileId,
        actorEmail: actor.email,
        actorRole: actor.role,
        notes: `Updated planned launch schedule (${cleanDate} ${cleanTime}, scheduleActive=${enabledFlag})`,
      });

      res.json({
        ok: true,
        storeStatus: current.storeStatus,
        scheduledLaunchDate: cleanDate,
        scheduledLaunchTime: cleanTime,
        scheduledLaunchEnabled: enabledFlag,
        launchAnnouncement: cleanAnnouncement,
      });
    } catch (err) {
      res.status(500).json({
        error: 'LAUNCH_SETTINGS_ERROR',
        message: err instanceof Error ? err.message : 'Unable to save launch settings.',
      });
    }
  });

  // 7. One-Click Official Publish Store ("PUBLISH STORE")
  app.post('/api/admin/launch/publish', async (req: Request, res: Response) => {
    try {
      let actor: Awaited<ReturnType<typeof requireManagementStaff>>;
      try {
        actor = await requireManagementStaff(req);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unauthorized';
        res
          .status(msg.startsWith('FORBIDDEN:') ? 403 : 401)
          .json({ error: msg.startsWith('FORBIDDEN:') ? 'FORBIDDEN' : 'UNAUTHORIZED', message: msg.replace(/^(UNAUTHORIZED|FORBIDDEN):/, '') });
        return;
      }

      const { announcement } = (req.body ?? {}) as { announcement?: string };
      const current = await readLaunchSettingsRow();
      const nowIso = new Date().toISOString();
      const canonicalUrl = getCanonicalCustomerUrl(req);
      const effectiveAnnouncement =
        typeof announcement === 'string' && announcement.trim()
          ? announcement.trim().slice(0, 2000)
          : current.launchAnnouncement;

      const nextHero = {
        ...current.hero,
        _launchConfig: {
          storeStatus: 'LIVE',
          scheduledLaunchDate: current.scheduledLaunchDate,
          scheduledLaunchTime: current.scheduledLaunchTime,
          scheduledLaunchEnabled: current.scheduledLaunchEnabled,
          launchAnnouncement: effectiveAnnouncement,
          publishedAt: nowIso,
        },
      };

      const livePatch: Record<string, unknown> = {
        store_status: 'LIVE',
        launch_announcement: effectiveAnnouncement,
        published_at: nowIso,
        published_by: 'OFFNOT ENERGY',
        hero_config: nextHero,
        updated_at: nowIso,
      };
      let storeRes = await fetchSupabaseRest('store_settings?id=eq.storeConfig', {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: livePatch,
      });
      if (!storeRes.ok && isSchemaCacheMissingColumnError(storeRes)) {
        storeRes = await fetchSupabaseRest('store_settings?id=eq.storeConfig', {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: { hero_config: nextHero, updated_at: nowIso },
        });
      }
      if (!storeRes.ok) {
        res.status(500).json({ error: 'PUBLISH_FAILED', message: storeRes.message || 'Unable to set store status to LIVE.' });
        return;
      }

      // Fetch waitlisted users (profiles + any unprofiled Auth sign-ups) before flipping them to ACTIVE
      const [rawWaitlistRes, authUsers, staffAdminsRes] = await Promise.all([
        fetchSupabaseRest<Array<Record<string, unknown>>>(
          'profiles?select=id,auth_user_id,display_name,email,phone,waitlist_status,launch_notified_at,marketing_opt_in,marketing_unsubscribed_at&waitlist_status=eq.WAITLIST'
        ),
        listAllSupabaseAuthUsers(5),
        fetchSupabaseRest<Array<{ email?: string; active?: boolean }>>(
          'admin_users?select=email,active&limit=500'
        ),
      ]);
      let waitlistRes = rawWaitlistRes;
      if (!waitlistRes.ok && isSchemaCacheMissingColumnError(waitlistRes)) {
        waitlistRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(
          'profiles?select=id,auth_user_id,display_name,email,phone,waitlist_status,launch_notified_at&waitlist_status=eq.WAITLIST'
        );
      }
      if (!waitlistRes.ok && isSchemaCacheMissingColumnError(waitlistRes)) {
        waitlistRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(
          'profiles?select=id,auth_user_id,display_name,email,phone&limit=500'
        );
      }

      const activeStaffEmailSet = new Set(
        (staffAdminsRes.ok && Array.isArray(staffAdminsRes.data) ? staffAdminsRes.data : [])
          .filter((a) => a.active !== false && a.email)
          .map((a) => String(a.email).trim().toLowerCase())
      );

      const waitlistedMap = new Map<string, Record<string, unknown>>();
      for (const c of waitlistRes.ok && Array.isArray(waitlistRes.data) ? waitlistRes.data : []) {
        const email = String(c.email || '').trim().toLowerCase();
        if (!email || isOfficialStaffEmail(email) || activeStaffEmailSet.has(email)) continue;
        waitlistedMap.set(email, c);
      }

      // Also include any auth.users still holding waitlist_status='WAITLIST' in metadata without a profiles row
      for (const au of authUsers) {
        const email = String(au.email || '').trim().toLowerCase();
        if (!email || isOfficialStaffEmail(email) || activeStaffEmailsMatch(email, activeStaffEmailSet)) continue;
        if (waitlistedMap.has(email)) continue;
        if (String(au.user_metadata?.waitlist_status || '').toUpperCase() !== 'WAITLIST') continue;
        const meta = au.user_metadata || {};
        const dName = String(meta.display_name || meta.full_name || email.split('@')[0] || 'Valued Customer').slice(0, 120);
        const dPhone = String(meta.phone || '').slice(0, 32);
        const ins = await fetchSupabaseRest<Array<Record<string, unknown>>>('profiles?select=id,display_name,email,phone', {
          method: 'POST',
          prefer: 'return=representation',
          body: {
            auth_user_id: au.id,
            display_name: dName,
            email,
            phone: dPhone,
            account_type: meta.account_type === 'installer' ? 'installer' : 'end_user',
            default_city: 'Ibadan',
            default_state: 'Oyo State',
          },
        });
        const profRow = ins.ok && Array.isArray(ins.data) && ins.data[0] ? ins.data[0] : null;
        if (profRow) {
          waitlistedMap.set(email, profRow);
        }
      }

      const waitlisted = Array.from(waitlistedMap.values());

      if (waitlisted.length > 0) {
        await fetchSupabaseRest('profiles?waitlist_status=eq.WAITLIST', {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: { waitlist_status: 'ACTIVE', updated_at: nowIso },
        }).catch(() => undefined);
      }

      const campaignKey = 'official_store_launch_v1';
      let emailSent = 0;
      let emailQueued = 0;
      let emailFailed = 0;
      let smsSent = 0;
      let smsQueued = 0;
      let smsFailed = 0;

      // Prevent duplicate launch blasts by checking existing launch_notified_at OR existing SENT jobs
      const sentJobsRes = await fetchSupabaseRest<Array<{ recipient_email?: string; channel?: string; status?: string }>>(
        `launch_notification_jobs?select=recipient_email,channel,status&campaign_key=eq.${encodeURIComponent(campaignKey)}&status=eq.SENT`
      );
      const alreadySentSet = new Set(
        (sentJobsRes.data || []).map((j) => `${j.channel}:${(j.recipient_email || '').toLowerCase()}`)
      );

      for (const customer of waitlisted) {
        if (customer.launch_notified_at) continue;
        const profId = String(customer.id || '');
        const cEmail = String(customer.email || '').trim().toLowerCase();
        if (isOfficialStaffEmail(cEmail) || activeStaffEmailSet.has(cEmail)) continue;
        const cName = String(customer.display_name || 'Valued Customer');
        const cPhone = String(customer.phone || '').trim();
        const digits = normalizePhoneE164Digits(cPhone);

        const emailBody =
          `${effectiveAnnouncement}\n\nYour registered OFFNOT ENERGY account is ready — simply sign in with your email (${cEmail}) to shop inverters, batteries, solar panels, complete packages, and flexible 1–12 month or 1–52 week plans.`;

        let emailRes = { delivered: false, status: 'QUEUED' as 'SENT' | 'QUEUED' | 'FAILED', provider: 'skipped', error: '' };
        const optedInForPromo =
          customer.marketing_opt_in === true && !customer.marketing_unsubscribed_at;
        if (cEmail && isValidEmail(cEmail) && optedInForPromo && !alreadySentSet.has(`email:${cEmail}`)) {
          const unsubUrl = buildMarketingUnsubscribeUrl(cEmail, req);
          const sent = await dispatchServerEmail({
            to: cEmail,
            subject: 'OFFNOT ENERGY Online Store Is Now LIVE!',
            listUnsubscribeUrl: unsubUrl,
            html: buildBrandedLaunchEmailHtml({
              recipientName: cName,
              headline: 'OFFNOT ENERGY Online Store Is Now LIVE!',
              bodyText: emailBody,
              ctaLabel: 'Visit OFFNOT ENERGY Store',
              ctaUrl: canonicalUrl,
              unsubscribeUrl: unsubUrl,
              escapeHtml,
            }),
          });
          emailRes = {
            delivered: sent.delivered,
            status: sent.status,
            provider: sent.provider,
            error: sent.error || '',
          };
          if (sent.status === 'SENT') emailSent += 1;
          else if (sent.status === 'QUEUED') emailQueued += 1;
          else emailFailed += 1;

          await safeInsertNotificationJob({
            userId: profId,
            recipientEmail: cEmail,
            recipientPhone: cPhone,
            recipientName: cName,
            channel: 'email',
            campaignKey,
            status: sent.status,
            provider: sent.provider,
            errorMessage: sent.error || '',
            attempts: 1,
            sentAt: sent.delivered ? nowIso : null,
          });
        }

        let smsRes = { delivered: false, status: 'QUEUED' as 'SENT' | 'QUEUED' | 'FAILED', provider: 'skipped', error: '' };
        if (digits.length >= 10 && !alreadySentSet.has(`sms:${cEmail}`)) {
          const smsOut = await dispatchServerSms({
            phoneDigits: digits,
            recipientName: cName,
            message: `OFFNOT ENERGY IS LIVE! Shop genuine solar systems, inverters & pay-small-small (1-12m / 1-52w) now at ${canonicalUrl}. Support: ${OFFICIAL_SUPPORT_PHONE}`,
          });
          smsRes = {
            delivered: smsOut.delivered,
            status: smsOut.status,
            provider: smsOut.provider,
            error: smsOut.error || '',
          };
          if (smsOut.status === 'SENT') smsSent += 1;
          else if (smsOut.status === 'QUEUED') smsQueued += 1;
          else smsFailed += 1;

          await safeInsertNotificationJob({
            userId: profId,
            recipientEmail: cEmail,
            recipientPhone: cPhone,
            recipientName: cName,
            channel: 'sms',
            campaignKey,
            status: smsOut.status,
            provider: smsOut.provider,
            errorMessage: smsOut.error || '',
            attempts: 1,
            sentAt: smsOut.delivered ? nowIso : null,
          });
        }

        if (isValidUuidServer(profId)) {
          await Promise.allSettled([
            fetchSupabaseRest(`profiles?id=eq.${encodeURIComponent(profId)}`, {
              method: 'PATCH',
              prefer: 'return=minimal',
              body: {
                ...(emailRes.delivered || smsRes.delivered ? { launch_notified_at: nowIso } : {}),
                launch_email_status: emailRes.status,
                launch_sms_status: smsRes.status,
              },
            }),
            fetchSupabaseRest('notifications', {
              method: 'POST',
              prefer: 'return=minimal',
              body: {
                id: `notif_launch_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
                user_id: profId,
                recipient_email: cEmail,
                recipient_phone: cPhone,
                type: 'STORE_LAUNCH_LIVE',
                title: 'OFFNOT ENERGY Store Is Now LIVE!',
                message: `${effectiveAnnouncement} Visit: ${canonicalUrl}`,
                channel: 'in_app',
                status: 'LOGGED',
                is_read: false,
              },
            }),
          ]);
        }
      }

      await Promise.allSettled([
        safeInsertLaunchAuditLog({
          action: 'PUBLISH_STORE_LIVE',
          previousStatus: current.storeStatus,
          newStatus: 'LIVE',
          scheduledLaunchDate: current.scheduledLaunchDate,
          scheduledLaunchTime: current.scheduledLaunchTime,
          scheduledLaunchEnabled: current.scheduledLaunchEnabled,
          announcement: effectiveAnnouncement,
          waitlistCount: waitlisted.length,
          emailsSent: emailSent,
          smsSent,
          actorProfileId: actor.profileId,
          actorEmail: actor.email,
          actorRole: actor.role,
          notes: `Published OFFNOT ENERGY online store LIVE at ${canonicalUrl}. Activated ${waitlisted.length} waitlisted account(s). Email(sent=${emailSent}, queued=${emailQueued}, failed=${emailFailed}) SMS(sent=${smsSent}, queued=${smsQueued}, failed=${smsFailed}).`,
        }),
        fetchSupabaseRest('audit_logs', {
          method: 'POST',
          prefer: 'return=minimal',
          body: {
            id: `aud_launch_${Date.now()}`,
            action: 'PUBLISH_STORE_LIVE',
            actor_uid: actor.profileId,
            actor_email: actor.email,
            actor_role: actor.role,
            target_type: 'store_settings',
            target_id: 'storeConfig',
            details: `Store published LIVE; ${waitlisted.length} waitlist profiles activated.`,
          },
        }),
      ]);

      res.json({
        ok: true,
        storeStatus: 'LIVE',
        publishedAt: nowIso,
        canonicalUrl,
        activatedCount: waitlisted.length,
        emailSent,
        emailQueued,
        emailFailed,
        smsSent,
        smsQueued,
        smsFailed,
      });
    } catch (err) {
      res.status(500).json({
        error: 'PUBLISH_STORE_ERROR',
        message: err instanceof Error ? err.message : 'Unable to publish store.',
      });
    }
  });

  // 8. Pause Store or Return to Pre-Launch
  app.post('/api/admin/launch/pause', async (req: Request, res: Response) => {
    try {
      let actor: Awaited<ReturnType<typeof requireManagementStaff>>;
      try {
        actor = await requireManagementStaff(req);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unauthorized';
        res
          .status(msg.startsWith('FORBIDDEN:') ? 403 : 401)
          .json({ error: msg.startsWith('FORBIDDEN:') ? 'FORBIDDEN' : 'UNAUTHORIZED', message: msg.replace(/^(UNAUTHORIZED|FORBIDDEN):/, '') });
        return;
      }

      const { targetStatus, reason } = (req.body ?? {}) as {
        targetStatus?: 'PAUSED' | 'PRE-LAUNCH';
        reason?: string;
      };
      const nextStatus = targetStatus === 'PRE-LAUNCH' ? 'PRE-LAUNCH' : 'PAUSED';
      const current = await readLaunchSettingsRow();
      const nowIso = new Date().toISOString();

      const nextHero = {
        ...current.hero,
        _launchConfig: {
          storeStatus: nextStatus,
          scheduledLaunchDate: current.scheduledLaunchDate,
          scheduledLaunchTime: current.scheduledLaunchTime,
          scheduledLaunchEnabled: current.scheduledLaunchEnabled,
          launchAnnouncement: current.launchAnnouncement,
          publishedAt: current.publishedAt,
        },
      };

      const patchBody: Record<string, unknown> = {
        store_status: nextStatus,
        hero_config: nextHero,
        updated_at: nowIso,
      };
      let resUpdate = await fetchSupabaseRest('store_settings?id=eq.storeConfig', {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: patchBody,
      });
      if (!resUpdate.ok && isSchemaCacheMissingColumnError(resUpdate)) {
        resUpdate = await fetchSupabaseRest('store_settings?id=eq.storeConfig', {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: { hero_config: nextHero, updated_at: nowIso },
        });
      }

      await safeInsertLaunchAuditLog({
        action: nextStatus === 'PRE-LAUNCH' ? 'SET_PRE_LAUNCH' : 'PAUSE_STORE',
        previousStatus: current.storeStatus,
        newStatus: nextStatus,
        actorProfileId: actor.profileId,
        actorEmail: actor.email,
        actorRole: actor.role,
        notes: (reason || `Management changed store status from ${current.storeStatus} to ${nextStatus}`).slice(0, 400),
      });

      res.json({ ok: true, storeStatus: nextStatus });
    } catch (err) {
      res.status(500).json({
        error: 'PAUSE_STORE_ERROR',
        message: err instanceof Error ? err.message : 'Unable to pause store.',
      });
    }
  });

  // 9. Retry Queued / Failed Launch Notification Jobs
  app.post('/api/admin/launch/retry-notifications', async (req: Request, res: Response) => {
    try {
      try {
        await requireManagementStaff(req);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unauthorized';
        res
          .status(msg.startsWith('FORBIDDEN:') ? 403 : 401)
          .json({ error: msg.startsWith('FORBIDDEN:') ? 'FORBIDDEN' : 'UNAUTHORIZED', message: msg.replace(/^(UNAUTHORIZED|FORBIDDEN):/, '') });
        return;
      }

      const jobsRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(
        'launch_notification_jobs?select=*&status=in.(QUEUED,FAILED)&order=created_at.asc&limit=200'
      );
      const jobs = jobsRes.ok && Array.isArray(jobsRes.data) ? jobsRes.data : [];
      const canonicalUrl = getCanonicalCustomerUrl(req);
      const state = await readLaunchSettingsRow();
      const nowIso = new Date().toISOString();

      let retriedSent = 0;
      let stillPending = 0;

      for (const job of jobs) {
        const jobId = String(job.id);
        const channel = String(job.channel || 'email');
        const cEmail = String(job.recipient_email || '');
        const cPhone = String(job.recipient_phone || '');
        const cName = String(job.recipient_name || 'Valued Customer');
        const attempts = (Number(job.attempts) || 0) + 1;

        if (channel === 'email' && isValidEmail(cEmail)) {
          const unsubUrl = buildMarketingUnsubscribeUrl(cEmail, req);
          const sent = await dispatchServerEmail({
            to: cEmail,
            subject:
              state.storeStatus === 'LIVE'
                ? 'OFFNOT ENERGY Online Store Is Now LIVE!'
                : 'OFFNOT ENERGY Launch Waitlist Confirmation',
            listUnsubscribeUrl: unsubUrl,
            html: buildBrandedLaunchEmailHtml({
              recipientName: cName,
              headline:
                state.storeStatus === 'LIVE'
                  ? 'OFFNOT ENERGY Online Store Is Now LIVE!'
                  : 'Welcome to OFFNOT ENERGY Waitlist',
              bodyText: state.launchAnnouncement,
              ctaLabel: 'Visit OFFNOT ENERGY Store',
              ctaUrl: canonicalUrl,
              unsubscribeUrl: unsubUrl,
              escapeHtml,
            }),
          });
          if (sent.delivered) retriedSent += 1;
          else stillPending += 1;
          await fetchSupabaseRest(`launch_notification_jobs?id=eq.${encodeURIComponent(jobId)}`, {
            method: 'PATCH',
            prefer: 'return=minimal',
            body: {
              status: sent.status,
              provider: sent.provider,
              error_message: sent.error || '',
              attempts,
              ...(sent.delivered ? { sent_at: nowIso } : {}),
              updated_at: nowIso,
            },
          });
        } else if (channel === 'sms' && cPhone) {
          const digits = normalizePhoneE164Digits(cPhone);
          const sent = await dispatchServerSms({
            phoneDigits: digits,
            recipientName: cName,
            message:
              state.storeStatus === 'LIVE'
                ? `OFFNOT ENERGY IS LIVE! Shop solar & pay-small-small now at ${canonicalUrl}. Support: ${OFFICIAL_SUPPORT_PHONE}`
                : `Welcome to OFFNOT ENERGY Waitlist! We will notify you once we go LIVE. Support: ${OFFICIAL_SUPPORT_PHONE}`,
          });
          if (sent.delivered) retriedSent += 1;
          else stillPending += 1;
          await fetchSupabaseRest(`launch_notification_jobs?id=eq.${encodeURIComponent(jobId)}`, {
            method: 'PATCH',
            prefer: 'return=minimal',
            body: {
              status: sent.status,
              provider: sent.provider,
              error_message: sent.error || '',
              attempts,
              ...(sent.delivered ? { sent_at: nowIso } : {}),
              updated_at: nowIso,
            },
          });
        }
      }

      res.json({ ok: true, retriedTotal: jobs.length, retriedSent, stillPending });
    } catch (err) {
      res.status(500).json({
        error: 'RETRY_NOTIFICATIONS_ERROR',
        message: err instanceof Error ? err.message : 'Unable to retry notifications.',
      });
    }
  });

  // Helper: safely release or consume reserved inventory for an order (idempotent via orders.inventory_state)
  async function transitionOrderInventory(
    orderId: string,
    mode: 'RELEASE' | 'CONSUME'
  ): Promise<{
    ok: boolean;
    skipped?: boolean;
    itemsProcessed: number;
    migrationPending?: boolean;
    message?: string;
  }> {
    const targetState = mode === 'RELEASE' ? 'RELEASED' : 'CONSUMED';
    const rpcName =
      mode === 'RELEASE' ? 'rpc/release_product_inventory' : 'rpc/consume_reserved_inventory';

    let ordRes = await fetchSupabaseRest<
      Array<{ id: string; order_type?: string; inventory_state?: string | null }>
    >(
      `orders?select=id,order_type,inventory_state&id=eq.${encodeURIComponent(orderId)}&limit=1`
    );
    let hasInventoryStateCol = true;
    if (!ordRes.ok && isSchemaCacheMissingColumnError(ordRes, 'inventory_state')) {
      hasInventoryStateCol = false;
      ordRes = await fetchSupabaseRest<Array<{ id: string; order_type?: string }>>(
        `orders?select=id,order_type&id=eq.${encodeURIComponent(orderId)}&limit=1`
      );
    }
    const ord = ordRes.ok && Array.isArray(ordRes.data) ? ordRes.data[0] : null;
    if (!ord) {
      return { ok: false, itemsProcessed: 0, message: 'Order not found for inventory transition.' };
    }
    if (hasInventoryStateCol && String(ord.inventory_state || '').toUpperCase() === targetState) {
      return { ok: true, skipped: true, itemsProcessed: 0 };
    }
    if (ord.order_type === 'package_order') {
      if (hasInventoryStateCol) {
        await fetchSupabaseRest(`orders?id=eq.${encodeURIComponent(orderId)}`, {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: { inventory_state: targetState, inventory_state_updated_at: new Date().toISOString() },
        }).catch(() => undefined);
      }
      return { ok: true, itemsProcessed: 0 };
    }

    const itemsRes = await fetchSupabaseRest<Array<{ product_id?: string | null; quantity?: number }>>(
      `order_items?select=product_id,quantity&order_id=eq.${encodeURIComponent(orderId)}`
    );
    const items = (itemsRes.ok && Array.isArray(itemsRes.data) ? itemsRes.data : []).filter(
      (it) => typeof it.product_id === 'string' && it.product_id.trim().length > 0 && Number(it.quantity) > 0
    );

    let itemsProcessed = 0;
    let allSucceeded = true;
    let migrationPending = false;
    let lastError = '';

    for (const it of items) {
      const pid = String(it.product_id).trim();
      const qty = Math.min(100, Math.max(1, Math.round(Number(it.quantity) || 0)));
      const rpcRes = await fetchSupabaseRest<boolean>(rpcName, {
        method: 'POST',
        body: { p_product_id: pid, p_quantity: qty },
      });
      if (!rpcRes.ok) {
        const msg = `${rpcRes.code || ''} ${rpcRes.message || ''}`;
        if (/PGRST202|42883|could not find the function|does not exist/i.test(msg)) {
          migrationPending = true;
          allSucceeded = false;
          lastError = `SQL RPC ${rpcName} is not deployed yet.`;
          break;
        }
        allSucceeded = false;
        lastError = rpcRes.message || `Failed to run ${rpcName}.`;
        continue;
      }
      itemsProcessed += 1;
    }

    if (allSucceeded && hasInventoryStateCol) {
      await fetchSupabaseRest(`orders?id=eq.${encodeURIComponent(orderId)}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: { inventory_state: targetState, inventory_state_updated_at: new Date().toISOString() },
      }).catch(() => undefined);
    }

    return {
      ok: allSucceeded,
      itemsProcessed,
      ...(migrationPending ? { migrationPending: true } : {}),
      ...(lastError ? { message: lastError } : {}),
    };
  }

  // 4. Customer Self-Service Order Cancellation (unpaid orders only, releases reserved stock server-side)
  app.post('/api/orders/cancel', async (req: Request, res: Response) => {
    try {
      let caller: { uid: string; email: string; emailVerified: boolean; displayName?: string };
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }

      const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';
      if (!orderId) {
        res.status(400).json({ error: 'INVALID_ORDER_ID', message: 'Order ID is required.' });
        return;
      }

      const idToken = (req.headers.authorization || '').slice(7).trim();
      const lookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken);
      const profileId = lookup.profile?.id || '';
      if (!profileId || lookup.profile?.disabled === true) {
        res.status(403).json({ error: 'FORBIDDEN', message: 'Active account profile required.' });
        return;
      }

      const ordRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(
        `orders?select=*&id=eq.${encodeURIComponent(orderId)}&limit=1`
      );
      const orderRow = ordRes.ok && Array.isArray(ordRes.data) ? ordRes.data[0] : null;
      if (!orderRow) {
        res.status(404).json({ error: 'ORDER_NOT_FOUND', message: 'Order not found.' });
        return;
      }
      if (String(orderRow.user_id || '') !== profileId) {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'You may only cancel your own orders.',
        });
        return;
      }

      const currentStatus = String(orderRow.order_status || '').toUpperCase();
      if (currentStatus === 'CANCELLED') {
        const rel = await transitionOrderInventory(orderId, 'RELEASE');
        res.json({
          ok: true,
          idempotent: true,
          orderId,
          orderNumber: String(orderRow.order_number || orderId),
          orderStatus: 'CANCELLED',
          inventoryReleased: rel,
        });
        return;
      }
      if (
        currentStatus === 'COMPLETED' ||
        currentStatus === 'REFUNDED' ||
        currentStatus === 'SCHEDULED_FOR_INSTALLATION' ||
        currentStatus === 'FULLY_PAID_AWAITING_DELIVERY'
      ) {
        res.status(409).json({
          error: 'ORDER_NOT_CANCELLABLE',
          message: `Order ${String(orderRow.order_number || orderId)} cannot be cancelled in status ${currentStatus}.`,
        });
        return;
      }

      const paidNgn = Math.round(Number(orderRow.amount_paid_ngn) || 0);
      const payStatus = String(orderRow.payment_status || 'UNPAID').toUpperCase();
      const txRes = await fetchSupabaseRest<Array<{ id: string; status?: string }>>(
        `payment_transactions?select=id,status&order_id=eq.${encodeURIComponent(orderId)}`
      );
      const hasNonFailedPayment = (txRes.ok && Array.isArray(txRes.data) ? txRes.data : []).some(
        (t) => String(t.status || '').toUpperCase() !== 'FAILED'
      );
      if (paidNgn > 0 || payStatus !== 'UNPAID' || hasNonFailedPayment) {
        res.status(409).json({
          error: 'PAYMENT_RECORDED',
          message: `Order ${String(orderRow.order_number || orderId)} cannot be cancelled because a payment or transfer proof is already recorded. Use "Request Refund" instead.`,
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const patchRes = await fetchSupabaseRest(`orders?id=eq.${encodeURIComponent(orderId)}&user_id=eq.${encodeURIComponent(profileId)}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: { order_status: 'CANCELLED', updated_at: nowIso },
      });
      if (!patchRes.ok) {
        res.status(500).json({
          error: 'CANCEL_ORDER_FAILED',
          message: patchRes.message || 'Unable to cancel order.',
        });
        return;
      }

      await fetchSupabaseRest(`delivery_records?order_id=eq.${encodeURIComponent(orderId)}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: { status: 'CANCELLED', updated_at: nowIso },
      }).catch(() => undefined);

      const inventoryReleased = await transitionOrderInventory(orderId, 'RELEASE');

      await fetchSupabaseRest('audit_logs', {
        method: 'POST',
        prefer: 'return=minimal',
        body: {
          id: `aud_cancel_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
          action: 'CUSTOMER_CANCEL_ORDER',
          actor_uid: profileId,
          actor_email: caller.email || '',
          actor_role: 'customer',
          target_type: 'order',
          target_id: orderId,
          details: `Customer cancelled unpaid order ${String(orderRow.order_number || orderId)}${
            inventoryReleased.migrationPending
              ? ' (stock release pending SQL migration)'
              : inventoryReleased.skipped
                ? ' (stock already released)'
                : ` (released ${inventoryReleased.itemsProcessed} item(s))`
          }`,
        },
      }).catch(() => undefined);

      res.json({
        ok: true,
        orderId,
        orderNumber: String(orderRow.order_number || orderId),
        orderStatus: 'CANCELLED',
        inventoryReleased,
      });
    } catch (err) {
      res.status(500).json({
        error: 'CANCEL_ORDER_ERROR',
        message: err instanceof Error ? err.message : 'Unable to cancel order.',
      });
    }
  });

  // 5. Authorized Staff: Mark Order Delivered / Completed & consume reserved inventory
  const ORDER_COMPLETION_ROLES = [
    'super_admin',
    'ceo',
    'managing_director',
    'manager',
    'sales_staff',
    'sales_rep',
    'accounts_staff',
  ] as const;

  app.post('/api/admin/orders/complete', async (req: Request, res: Response) => {
    try {
      let caller: { uid: string; email: string; emailVerified: boolean; displayName?: string };
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }

      const idToken = (req.headers.authorization || '').slice(7).trim();
      const lookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken);
      const role = String(lookup.adminUser?.role || '').toLowerCase();
      const activeStaff = Boolean(
        lookup.adminUser?.active === true &&
          lookup.profile?.disabled !== true &&
          ORDER_COMPLETION_ROLES.includes(role as (typeof ORDER_COMPLETION_ROLES)[number])
      );
      if (!activeStaff) {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Only authorized staff may mark orders as delivered or completed.',
        });
        return;
      }

      const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';
      if (!orderId) {
        res.status(400).json({ error: 'INVALID_ORDER_ID', message: 'Order ID is required.' });
        return;
      }

      const ordRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(
        `orders?select=*&id=eq.${encodeURIComponent(orderId)}&limit=1`
      );
      const orderRow = ordRes.ok && Array.isArray(ordRes.data) ? ordRes.data[0] : null;
      if (!orderRow) {
        res.status(404).json({ error: 'ORDER_NOT_FOUND', message: 'Order record not found.' });
        return;
      }

      const outstandingNgn = Math.round(Number(orderRow.outstanding_balance_ngn) || 0);
      const overrideApplied = Boolean(orderRow.override_applied);
      if (outstandingNgn > 0 && !overrideApplied) {
        res.status(400).json({
          error: 'OUTSTANDING_BALANCE',
          message: 'Cannot mark completed before full payment or Super Admin override.',
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const patchRes = await fetchSupabaseRest(`orders?id=eq.${encodeURIComponent(orderId)}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: {
          delivery_authorized: true,
          order_status: 'COMPLETED',
          updated_at: nowIso,
        },
      });
      if (!patchRes.ok) {
        res.status(500).json({
          error: 'COMPLETE_ORDER_FAILED',
          message: patchRes.message || 'Unable to mark order completed.',
        });
        return;
      }

      await Promise.allSettled([
        fetchSupabaseRest(`delivery_records?order_id=eq.${encodeURIComponent(orderId)}`, {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: { status: 'DELIVERED', delivered_at: nowIso, updated_at: nowIso },
        }),
        fetchSupabaseRest(`installation_bookings?order_id=eq.${encodeURIComponent(orderId)}`, {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: { status: 'COMPLETED', completed_at: nowIso, updated_at: nowIso },
        }),
      ]);

      const inventoryConsumed = await transitionOrderInventory(orderId, 'CONSUME');

      await fetchSupabaseRest('audit_logs', {
        method: 'POST',
        prefer: 'return=minimal',
        body: {
          id: `aud_comp_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
          action: 'COMPLETE_ORDER',
          actor_uid: lookup.profile?.id || caller.uid,
          actor_email: caller.email || lookup.adminUser?.email || '',
          actor_role: role,
          target_type: 'order',
          target_id: orderId,
          details: `Order ${String(orderRow.order_number || orderId)} marked COMPLETED / DELIVERED${
            inventoryConsumed.migrationPending
              ? ' (reserved stock consumption pending SQL migration)'
              : inventoryConsumed.skipped
                ? ' (reserved stock already cleared)'
                : ` (consumed reserved stock for ${inventoryConsumed.itemsProcessed} item(s))`
          }.`,
        },
      }).catch(() => undefined);

      res.json({
        ok: true,
        orderId,
        orderNumber: String(orderRow.order_number || orderId),
        orderStatus: 'COMPLETED',
        inventoryConsumed,
      });
    } catch (err) {
      res.status(500).json({
        error: 'COMPLETE_ORDER_ERROR',
        message: err instanceof Error ? err.message : 'Unable to complete order.',
      });
    }
  });
}

function activeStaffEmailsMatch(email: string, staffSet: Set<string>): boolean {
  return staffSet.has(email.trim().toLowerCase());
}
