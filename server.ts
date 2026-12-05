import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

// Prevent duplicate transaction replay within server runtime
const processedReferences = new Set<string>();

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
  try {
    return await verifyFirebaseIdToken(idToken);
  } catch (err) {
    throw new Error(
      `UNAUTHORIZED:${err instanceof Error ? err.message : 'Invalid authentication token.'}`
    );
  }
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

async function isAnyActiveStaffFromToken(uid: string, email: string, emailVerified: boolean, idToken: string): Promise<boolean> {
  if (email.toLowerCase() === 'francisgabriel932@gmail.com' && emailVerified) {
    return true;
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
  /^\/(?:\.env.*|\.git(?:\/|$).*|\.aistudio(?:\/|$).*|\.gmp_cache(?:\/|$).*|server\.ts|package\.json|package-lock\.json|bun\.lock|tsconfig\.json|vite\.config\.ts|eslint\.config\.js|firestore\.rules(?:\.test\.ts)?|DRAFT_firestore\.rules|firebase-blueprint\.json|firebase-applet-config\.json|security_spec\.md|walkthrough\.md|metadata\.json)$/i;

async function createServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const cspDirectives = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "script-src 'self' 'unsafe-inline'" +
      (isProduction ? '' : " 'unsafe-eval'") +
      ' https://apis.google.com https://*.googleapis.com https://*.gstatic.com https://js.paystack.co https://checkout.flutterwave.com',
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https:",
    "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com https://www.googleapis.com https://api.paystack.co https://api.flutterwave.com https://api.resend.com https://maps.googleapis.com https://*.gstatic.com wss://*.firebaseio.com",
    "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com https://checkout.paystack.com https://checkout.flutterwave.com",
    "worker-src 'self' blob:",
    "form-action 'self' https://checkout.paystack.com https://checkout.flutterwave.com",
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
  app.use((req, res, next) => {
    let decodedPath = req.path;
    try {
      decodedPath = decodeURIComponent(req.path);
    } catch {
      res.status(400).json({ error: 'INVALID_PATH' });
      return;
    }
    const isHiddenDotfile =
      /\/\.[^/]+/.test(decodedPath) && !decodedPath.startsWith('/.well-known/');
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
  app.use('/api/payments', createRateLimiter('payments', 20, 60_000));
  app.use('/api/notifications', createRateLimiter('notifications', 25, 60_000));
  app.use('/api', createRateLimiter('api', 120, 60_000));

  app.use(express.json({ limit: '1mb' }));

  // Health Check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'offnot-energy-platform', timestamp: new Date().toISOString() });
  });

  // Safe Public Gateway Configuration Status (never exposes secret keys)
  app.get('/api/payments/config', (_req: Request, res: Response) => {
    const paystackSecret = Boolean(process.env.PAYSTACK_SECRET_KEY?.trim());
    const paystackPublic = process.env.VITE_PAYSTACK_PUBLIC_KEY?.trim() || '';
    const flutterwaveSecret = Boolean(process.env.FLUTTERWAVE_SECRET_KEY?.trim());
    const flutterwavePublic = process.env.VITE_FLUTTERWAVE_PUBLIC_KEY?.trim() || '';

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
      mapsConfigured: Boolean(process.env.VITE_GOOGLE_MAPS_API_KEY?.trim()),
      mode: paystackSecret && paystackPublic.startsWith('pk_live_') ? 'live' : 'sandbox',
    });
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

      const reference = `OFFNOT-PSK-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const amountKobo = Math.round(amountNgn * 100);
      const safeCallbackUrl = resolveSafeSameOriginCallback(callbackUrl, req);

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
            orderId: orderId.trim(),
            uid: caller.uid,
            orderNumber: typeof orderNumber === 'string' ? orderNumber.slice(0, 40) : '',
            instalmentNumber: typeof instalmentNumber === 'number' ? instalmentNumber : 1,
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
      try {
        await verifyCallerFromRequest(req);
      } catch (authErr) {
        const msg = authErr instanceof Error ? authErr.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }

      const { reference, expectedAmountNgn } = req.body ?? {};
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
      if (payload.data.status !== 'success' || payload.data.currency !== 'NGN' || payload.data.amount < expectedKobo) {
        res.status(402).json({
          error: 'PAYMENT_NOT_CONFIRMED',
          message: `Gateway returned status "${payload.data.status}" for ${payload.data.currency} ${(payload.data.amount / 100).toLocaleString()}.`,
        });
        return;
      }

      processedReferences.add(`psk:${reference}`);

      res.json({
        verified: true,
        reference: payload.data.reference,
        amountNgn: payload.data.amount / 100,
        channel: payload.data.channel || 'card',
        paidAt: payload.data.paid_at || new Date().toISOString(),
        gatewayResponse: payload.data.gateway_response || 'Approved',
      });
    } catch (error) {
      console.error('Paystack verify error:', error instanceof Error ? error.message : 'Unexpected error');
      res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to verify Paystack transaction.' });
    }
  });

  // Flutterwave Server-Side Verification (Authenticated)
  app.post('/api/payments/flutterwave/verify', async (req: Request, res: Response) => {
    try {
      try {
        await verifyCallerFromRequest(req);
      } catch (authErr) {
        const msg = authErr instanceof Error ? authErr.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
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

      processedReferences.add(keyRef);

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

      const resendKey = process.env.RESEND_API_KEY?.trim();
      const fromEmail = process.env.NOTIFICATION_FROM_EMAIL?.trim() || 'OFFNOT ENERGY <onboarding@resend.dev>';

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

      const provider: WhatsAppStoreConfig['whatsAppProvider'] =
        ov.whatsAppProvider === 'termii' || ov.whatsAppProvider === 'webhook'
          ? ov.whatsAppProvider
          : ov.whatsAppProvider === 'meta_cloud'
            ? 'meta_cloud'
            : storedConfig.whatsAppProvider;
      const autoEnabled =
        typeof ov.autoWhatsAppWelcome === 'boolean'
          ? ov.autoWhatsAppWelcome
          : storedConfig.autoWhatsAppWelcome;
      const phoneNumberId =
        typeof ov.whatsAppPhoneNumberId === 'string' && ov.whatsAppPhoneNumberId.trim()
          ? ov.whatsAppPhoneNumberId.trim()
          : storedConfig.whatsAppPhoneNumberId ||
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
        process.env.NOTIFICATION_FROM_EMAIL?.trim() || 'OFFNOT ENERGY <onboarding@resend.dev>';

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
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir, { dotfiles: 'deny', etag: true }));
    app.get('*', (_req: Request, res: Response) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`OFFNOT ENERGY server listening on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start OFFNOT ENERGY server:', err instanceof Error ? err.message : 'Unexpected error');
  process.exit(1);
});
