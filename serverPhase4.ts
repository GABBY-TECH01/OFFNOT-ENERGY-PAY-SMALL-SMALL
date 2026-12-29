import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { isManagementStaffRole } from './src/shared/staffIdentity.ts';

export interface Phase4ServerDeps {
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
      phone_normalized?: string | null;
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
  normalizePhoneE164Digits: (raw: string) => string;
  getCanonicalUrl: (req?: Request) => string;
}

const LAGOS_OFFSET_MS = 60 * 60 * 1000; // Africa/Lagos = UTC+01:00 (no DST)
const DAY_MS = 24 * 60 * 60 * 1000;
export const REFERRAL_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const SHORT_REFERRAL_CODE_REGEX = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}$/;
export const LEGACY_REFERRAL_CODE_REGEX = /^OFF-[A-Z0-9]{2,6}-[A-Z0-9]{4,10}$/;
export const REFERRAL_CODE_FORMAT_REGEX = /^(?:[A-Z0-9]{5}|OFF-[A-Z0-9]{2,6}-[A-Z0-9]{4,10})$/;

export function normalizeReferralCodeInput(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function buildStaffReferralPrefix(role: string): string {
  switch (String(role || '').toLowerCase()) {
    case 'ad_hoc_staff':
      return 'ADH';
    case 'sales_rep':
    case 'sales_staff':
      return 'SLS';
    case 'technician':
      return 'TCH';
    case 'accounts_staff':
      return 'ACC';
    case 'manager':
      return 'MGR';
    case 'ceo':
      return 'CEO';
    case 'managing_director':
      return 'MDX';
    case 'super_admin':
      return 'SUP';
    default:
      return 'STF';
  }
}

export function generateShortReferralCode(length = 5): string {
  let code = '';
  for (let i = 0; i < length; i++) {
    code += REFERRAL_ALPHABET[crypto.randomInt(0, REFERRAL_ALPHABET.length)];
  }
  return code;
}

export function generateCandidateStaffReferralCode(_role?: string): string {
  return generateShortReferralCode(5);
}

export function generateCandidateCustomerReferralCode(): string {
  return generateShortReferralCode(5);
}

export function isSalesRole(role: string | null | undefined): boolean {
  const normalized = String(role || '').toLowerCase();
  return normalized === 'sales_rep' || normalized === 'sales_staff';
}

export type LagosDateRangePreset =
  | 'today'
  | 'yesterday'
  | 'last7days'
  | 'thismonth'
  | 'custom'
  | 'all';

export interface LagosDateBoundaries {
  preset: LagosDateRangePreset;
  startIso: string | null;
  endExclusiveIso: string | null;
  todayStartIso: string;
  weekStartIso: string;
  monthStartIso: string;
  lagosTodayYmd: string;
}

function toLagosYmd(utcMs: number): { year: number; month: number; day: number; dayOfWeek: number; ymd: string } {
  const lagosDate = new Date(utcMs + LAGOS_OFFSET_MS);
  const year = lagosDate.getUTCFullYear();
  const month = lagosDate.getUTCMonth() + 1;
  const day = lagosDate.getUTCDate();
  const dayOfWeek = lagosDate.getUTCDay(); // 0=Sun..6=Sat
  const ymd = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { year, month, day, dayOfWeek, ymd };
}

function lagosMidnightUtcMs(year: number, month: number, day: number): number {
  return Date.UTC(year, month - 1, day, 0, 0, 0, 0) - LAGOS_OFFSET_MS;
}

function parseYmdToLagosMidnightMs(ymd: string | undefined): number | null {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd.trim())) return null;
  const [y, m, d] = ymd.trim().split('-').map(Number);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d) || m < 1 || m > 12 || d < 1 || d > 31) {
    return null;
  }
  const candidate = new Date(Date.UTC(y, m - 1, d));
  if (
    candidate.getUTCFullYear() !== y ||
    candidate.getUTCMonth() + 1 !== m ||
    candidate.getUTCDate() !== d
  ) {
    return null;
  }
  return lagosMidnightUtcMs(y, m, d);
}

export function getLagosDateBoundaries(
  presetRaw: string | undefined,
  customStart?: string,
  customEnd?: string,
  nowDate: Date = new Date()
): LagosDateBoundaries {
  const nowMs = nowDate.getTime();
  const { year, month, day, dayOfWeek, ymd: lagosTodayYmd } = toLagosYmd(nowMs);
  const todayStartMs = lagosMidnightUtcMs(year, month, day);
  const tomorrowStartMs = todayStartMs + DAY_MS;

  // Monday-based Lagos week start
  const mondayOffsetDays = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
  const weekStartMs = todayStartMs - mondayOffsetDays * DAY_MS;
  const monthStartMs = lagosMidnightUtcMs(year, month, 1);

  const normalizedPreset = String(presetRaw || 'all').toLowerCase();
  const preset: LagosDateRangePreset =
    normalizedPreset === 'today' ||
    normalizedPreset === 'yesterday' ||
    normalizedPreset === 'last7days' ||
    normalizedPreset === 'thismonth' ||
    normalizedPreset === 'custom'
      ? normalizedPreset
      : 'all';

  let startIso: string | null = null;
  let endExclusiveIso: string | null = null;

  if (preset === 'today') {
    startIso = new Date(todayStartMs).toISOString();
    endExclusiveIso = new Date(tomorrowStartMs).toISOString();
  } else if (preset === 'yesterday') {
    startIso = new Date(todayStartMs - DAY_MS).toISOString();
    endExclusiveIso = new Date(todayStartMs).toISOString();
  } else if (preset === 'last7days') {
    startIso = new Date(todayStartMs - 6 * DAY_MS).toISOString();
    endExclusiveIso = new Date(tomorrowStartMs).toISOString();
  } else if (preset === 'thismonth') {
    startIso = new Date(monthStartMs).toISOString();
    endExclusiveIso = new Date(tomorrowStartMs).toISOString();
  } else if (preset === 'custom') {
    const startMs = parseYmdToLagosMidnightMs(customStart);
    const endMs = parseYmdToLagosMidnightMs(customEnd);
    if (startMs !== null) startIso = new Date(startMs).toISOString();
    if (endMs !== null) endExclusiveIso = new Date(endMs + DAY_MS).toISOString();
  }

  return {
    preset,
    startIso,
    endExclusiveIso,
    todayStartIso: new Date(todayStartMs).toISOString(),
    weekStartIso: new Date(weekStartMs).toISOString(),
    monthStartIso: new Date(monthStartMs).toISOString(),
    lagosTodayYmd,
  };
}

export function formatLagosYmd(isoOrDate: string | Date): string {
  const ms = isoOrDate instanceof Date ? isoOrDate.getTime() : Date.parse(isoOrDate);
  if (!Number.isFinite(ms)) return '';
  return toLagosYmd(ms).ymd;
}

export interface ProductChangeDiffItem {
  field: string;
  label: string;
  before: unknown;
  after: unknown;
}

const PRODUCT_FIELD_LABELS: Record<string, string> = {
  name: 'Product Name',
  model: 'Model Code',
  category: 'Category',
  description: 'Description',
  specs: 'Specifications',
  priceNgn: 'Retail Price (NGN)',
  installerPriceNgn: 'Installer Price (NGN)',
  stock: 'Stock Quantity',
  lowStockThreshold: 'Low Stock Threshold',
  warranty: 'Warranty',
  allowInstalment: 'Allow Instalment',
  requiresInstallation: 'Requires Installation',
  isBestSeller: 'Best Seller Flag',
  isPublished: 'Published Status',
  imageUrl: 'Primary Image',
  galleryImages: 'Gallery Images',
};

function canonicalCompareValue(val: unknown): string {
  if (Array.isArray(val)) return JSON.stringify(val);
  if (val && typeof val === 'object') return JSON.stringify(val);
  if (val === undefined || val === null) return '';
  return String(val);
}

export function computeProductDiff(
  existing: {
    name?: string;
    model?: string;
    category?: string;
    description?: string;
    specs?: string;
    priceNgn: number;
    installerPriceNgn?: number;
    stock: number;
    lowStockThreshold?: number;
    warranty?: string;
    allowInstalment?: boolean;
    requiresInstallation?: boolean;
    isBestSeller?: boolean;
    isPublished?: boolean;
    imageUrl?: string;
    galleryImages?: string[];
  },
  proposedInput: Record<string, unknown>
): {
  originalSnapshot: Record<string, unknown>;
  proposedChanges: Record<string, unknown>;
  diffs: ProductChangeDiffItem[];
} {
  const originalSnapshot: Record<string, unknown> = {
    name: String(existing.name || ''),
    model: String(existing.model || ''),
    category: String(existing.category || 'Hybrid Inverters'),
    description: String(existing.description || ''),
    specs: String(existing.specs || ''),
    priceNgn: Math.max(0, Math.round(Number(existing.priceNgn) || 0)),
    installerPriceNgn:
      typeof existing.installerPriceNgn === 'number' && Number.isFinite(existing.installerPriceNgn)
        ? Math.max(0, Math.round(existing.installerPriceNgn))
        : Math.max(0, Math.round(Number(existing.priceNgn) || 0)),
    stock: Math.max(0, Math.round(Number(existing.stock) || 0)),
    lowStockThreshold: Math.max(0, Math.round(Number(existing.lowStockThreshold ?? 3) || 0)),
    warranty: String(existing.warranty || ''),
    allowInstalment: existing.allowInstalment !== false,
    requiresInstallation: Boolean(existing.requiresInstallation),
    isBestSeller: Boolean(existing.isBestSeller),
    isPublished: existing.isPublished !== false,
    imageUrl: String(existing.imageUrl || ''),
    galleryImages: Array.isArray(existing.galleryImages) ? existing.galleryImages : [],
  };

  const normalizedProposed: Record<string, unknown> = {};
  if (typeof proposedInput.name === 'string') {
    normalizedProposed.name = proposedInput.name.trim().slice(0, 160);
  }
  if (typeof proposedInput.model === 'string') {
    normalizedProposed.model = proposedInput.model.trim().slice(0, 100);
  }
  if (typeof proposedInput.category === 'string' && proposedInput.category.trim()) {
    normalizedProposed.category = proposedInput.category.trim().slice(0, 80);
  }
  if (typeof proposedInput.description === 'string') {
    normalizedProposed.description = proposedInput.description.trim().slice(0, 2000);
  }
  if (typeof proposedInput.specs === 'string') {
    normalizedProposed.specs = proposedInput.specs.trim().slice(0, 2000);
  }
  if (proposedInput.priceNgn !== undefined && Number.isFinite(Number(proposedInput.priceNgn))) {
    normalizedProposed.priceNgn = Math.max(0, Math.round(Number(proposedInput.priceNgn)));
  }
  if (
    proposedInput.installerPriceNgn !== undefined &&
    Number.isFinite(Number(proposedInput.installerPriceNgn))
  ) {
    normalizedProposed.installerPriceNgn = Math.max(
      0,
      Math.round(Number(proposedInput.installerPriceNgn))
    );
  }
  if (proposedInput.stock !== undefined && Number.isFinite(Number(proposedInput.stock))) {
    normalizedProposed.stock = Math.max(0, Math.round(Number(proposedInput.stock)));
  }
  if (
    proposedInput.lowStockThreshold !== undefined &&
    Number.isFinite(Number(proposedInput.lowStockThreshold))
  ) {
    normalizedProposed.lowStockThreshold = Math.max(
      0,
      Math.round(Number(proposedInput.lowStockThreshold))
    );
  }
  if (typeof proposedInput.warranty === 'string') {
    normalizedProposed.warranty = proposedInput.warranty.trim().slice(0, 200);
  }
  if (typeof proposedInput.allowInstalment === 'boolean') {
    normalizedProposed.allowInstalment = proposedInput.allowInstalment;
  }
  if (typeof proposedInput.requiresInstallation === 'boolean') {
    normalizedProposed.requiresInstallation = proposedInput.requiresInstallation;
  }
  if (typeof proposedInput.isBestSeller === 'boolean') {
    normalizedProposed.isBestSeller = proposedInput.isBestSeller;
  }
  if (typeof proposedInput.isPublished === 'boolean') {
    normalizedProposed.isPublished = proposedInput.isPublished;
  }
  // Only include images in proposedChanges if explicitly modified by caller
  if (typeof proposedInput.imageUrl === 'string' && proposedInput.imageUrl.trim()) {
    normalizedProposed.imageUrl = proposedInput.imageUrl.trim();
  }
  if (Array.isArray(proposedInput.galleryImages)) {
    normalizedProposed.galleryImages = proposedInput.galleryImages
      .filter((u): u is string => typeof u === 'string' && Boolean(u.trim()))
      .map((u) => u.trim());
  }

  const proposedChanges: Record<string, unknown> = {};
  const diffs: ProductChangeDiffItem[] = [];

  for (const field of Object.keys(PRODUCT_FIELD_LABELS)) {
    if (!Object.prototype.hasOwnProperty.call(normalizedProposed, field)) continue;
    const beforeVal = originalSnapshot[field];
    const afterVal = normalizedProposed[field];
    if (canonicalCompareValue(beforeVal) !== canonicalCompareValue(afterVal)) {
      proposedChanges[field] = afterVal;
      diffs.push({
        field,
        label: PRODUCT_FIELD_LABELS[field],
        before: beforeVal,
        after: afterVal,
      });
    }
  }

  return { originalSnapshot, proposedChanges, diffs };
}

export interface ResolvedReferralValidationResult {
  valid: boolean;
  code?: 'INVALID_REFERRAL_CODE' | 'INACTIVE_REFERRAL_CODE' | 'SELF_REFERRAL_FORBIDDEN' | 'REFERRAL_SCHEMA_MISSING';
  message?: string;
  referral?: {
    referralOwnerType: 'staff' | 'customer';
    referrerProfileId: string | null;
    referralCodeId: string;
    referralCode: string;
    staffProfileId: string | null;
    staffEmail: string;
    staffName: string;
    staffRole: string;
    branch: string;
  };
}

interface StaffReferralCodeRow {
  id: string;
  staff_profile_id?: string | null;
  staff_email: string;
  staff_name?: string;
  staff_role?: string;
  branch?: string;
  referral_code: string;
  is_active: boolean;
  deactivated_at?: string | null;
  created_at?: string;
}

interface CustomerReferralCodeRow {
  id: string;
  customer_profile_id: string | null;
  customer_email: string | null;
  customer_name?: string;
  referral_code: string;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface ReferralDbDiagnostic {
  kind: 'TABLE_MISSING' | 'COLUMN_MISSING' | 'PERMISSION_DENIED' | 'CONSTRAINT_ERROR' | 'UNKNOWN';
  errorCode: string;
  dbCode?: string;
  status?: number;
  message: string;
}

export function createPhase4Helpers(deps: Phase4ServerDeps) {
  const { fetchSupabaseRest, isSchemaCacheMissingColumnError, normalizePhoneE164Digits } = deps;

  function classifyReferralDbError(
    res: { ok?: boolean; status?: number; code?: string; message?: string },
    tableName: string,
    ownerLabel: 'staff' | 'customer'
  ): ReferralDbDiagnostic {
    const dbCode = String(res.code || '').toUpperCase();
    const status = Number(res.status) || 0;
    const rawMsg = String(res.message || '').trim();
    const missingTableCode =
      ownerLabel === 'customer' ? 'CUSTOMER_REFERRAL_SCHEMA_MISSING' : 'REFERRAL_SCHEMA_MISSING';

    if (dbCode === 'PGRST205' || dbCode === '42P01' || status === 404) {
      return {
        kind: 'TABLE_MISSING',
        errorCode: missingTableCode,
        dbCode: dbCode || undefined,
        status: status || undefined,
        message:
          ownerLabel === 'customer'
            ? `Customer referral code table (${tableName}) is not provisioned yet. Please run the additive migration 202612180001_complete_additive_schema_and_referral_repair.sql.`
            : `Referral code table (${tableName}) is not provisioned yet. Please run the additive migration 202612180001_complete_additive_schema_and_referral_repair.sql.`,
      };
    }

    if (isSchemaCacheMissingColumnError(res) || dbCode === 'PGRST204' || dbCode === '42703') {
      return {
        kind: 'COLUMN_MISSING',
        errorCode: 'REFERRAL_COLUMN_MISSING',
        dbCode: dbCode || undefined,
        status: status || undefined,
        message: `Table ${tableName} exists but is missing required referral columns${rawMsg ? ` (${rawMsg})` : ''}. Run additive migration 202612180001_complete_additive_schema_and_referral_repair.sql and reload the PostgREST schema cache.`,
      };
    }

    if (dbCode === '42501' || status === 403) {
      return {
        kind: 'PERMISSION_DENIED',
        errorCode: 'REFERRAL_PERMISSION_DENIED',
        dbCode: dbCode || undefined,
        status: status || undefined,
        message: `Database permission or RLS policy blocked access to ${tableName}${rawMsg ? ` (${rawMsg})` : ''}. Verify service_role grants and RLS policies in migration 202612180001.`,
      };
    }

    if (dbCode === '23503' || dbCode === '23502' || dbCode === '23514') {
      return {
        kind: 'CONSTRAINT_ERROR',
        errorCode: 'REFERRAL_CONSTRAINT_ERROR',
        dbCode: dbCode || undefined,
        status: status || undefined,
        message: `Database constraint error while provisioning referral code in ${tableName}${rawMsg ? ` (${rawMsg})` : ''}.`,
      };
    }

    return {
      kind: 'UNKNOWN',
      errorCode: 'REFERRAL_PROVISION_FAILED',
      dbCode: dbCode || undefined,
      status: status || undefined,
      message: rawMsg || `Unable to access or provision ${tableName}.`,
    };
  }

  async function isReferralCodeTaken(candidate: string): Promise<boolean> {
    const clean = normalizeReferralCodeInput(candidate);
    if (!clean) return true;
    const encoded = encodeURIComponent(clean);
    const [staffCheck, custCheck] = await Promise.all([
      fetchSupabaseRest<Array<{ id: string }>>(
        `staff_referral_codes?select=id&referral_code=ilike.${encoded}&limit=1`
      ).catch(() => ({ ok: false, status: 500, data: null })),
      fetchSupabaseRest<Array<{ id: string }>>(
        `customer_referral_codes?select=id&referral_code=ilike.${encoded}&limit=1`
      ).catch(() => ({ ok: false, status: 500, data: null })),
    ]);
    if (staffCheck.ok && Array.isArray(staffCheck.data) && staffCheck.data.length > 0) {
      return true;
    }
    if (custCheck.ok && Array.isArray(custCheck.data) && custCheck.data.length > 0) {
      return true;
    }
    return false;
  }

  async function ensureStaffReferralCodeWithDiagnostic(params: {
    staffProfileId?: string | null;
    staffEmail: string;
    staffName: string;
    staffRole: string;
    branch?: string;
    createdBy?: string | null;
  }): Promise<{ row: StaffReferralCodeRow | null; diagnostic?: ReferralDbDiagnostic }> {
    const cleanEmail = params.staffEmail.trim().toLowerCase();
    if (!cleanEmail) {
      return {
        row: null,
        diagnostic: {
          kind: 'UNKNOWN',
          errorCode: 'INVALID_STAFF_EMAIL',
          message: 'Active staff email is required to load or provision a referral code.',
        },
      };
    }

    const safeEmailToken = cleanEmail.replace(/[(),*"\\]/g, '');
    const safeProfileIdToken = params.staffProfileId
      ? String(params.staffProfileId).replace(/[(),*"\\]/g, '')
      : '';
    const existingQuery = safeProfileIdToken
      ? `staff_referral_codes?select=*&or=(staff_profile_id.eq.${encodeURIComponent(safeProfileIdToken)},staff_email.ilike.${encodeURIComponent(`"${safeEmailToken}"`)})&limit=1`
      : `staff_referral_codes?select=*&staff_email.ilike.${encodeURIComponent(safeEmailToken)}&limit=1`;

    const existingRes = await fetchSupabaseRest<Array<StaffReferralCodeRow>>(existingQuery);
    if (!existingRes.ok) {
      return {
        row: null,
        diagnostic: classifyReferralDbError(existingRes, 'staff_referral_codes', 'staff'),
      };
    }

    const existing = Array.isArray(existingRes.data) ? existingRes.data[0] : null;
    if (existing) {
      // Non-destructively sync profile_id / staff_name / role / branch if missing or updated, NEVER altering referral_code
      const patchNeeded =
        (params.staffProfileId && existing.staff_profile_id !== params.staffProfileId) ||
        (params.staffName && existing.staff_name !== params.staffName) ||
        (params.staffRole && existing.staff_role !== params.staffRole) ||
        (params.branch && existing.branch !== params.branch);
      if (patchNeeded) {
        await fetchSupabaseRest(
          `staff_referral_codes?id=eq.${encodeURIComponent(existing.id)}`,
          {
            method: 'PATCH',
            prefer: 'return=minimal',
            body: {
              ...(params.staffProfileId ? { staff_profile_id: params.staffProfileId } : {}),
              staff_name: params.staffName,
              staff_role: params.staffRole,
              branch: params.branch || existing.branch || 'Head Office',
              updated_at: new Date().toISOString(),
            },
          }
        ).catch(() => undefined);
      }
      return {
        row: {
          ...existing,
          staff_profile_id: params.staffProfileId || existing.staff_profile_id || null,
          staff_name: params.staffName || existing.staff_name || cleanEmail.split('@')[0],
          staff_role: params.staffRole || existing.staff_role || 'ad_hoc_staff',
          branch: params.branch || existing.branch || 'Head Office',
        },
      };
    }

    // Generate collision-free unique 5-char referral code (checks both staff & customer tables; never overwrites existing codes)
    let lastError: ReferralDbDiagnostic | undefined;
    for (let attempt = 0; attempt < 15; attempt++) {
      const candidate = generateCandidateStaffReferralCode(params.staffRole);
      if (await isReferralCodeTaken(candidate)) {
        continue;
      }
      const insertRes = await fetchSupabaseRest<Array<StaffReferralCodeRow>>(
        'staff_referral_codes?select=*',
        {
          method: 'POST',
          prefer: 'return=representation',
          body: {
            staff_profile_id: params.staffProfileId || null,
            staff_email: cleanEmail,
            staff_name: params.staffName.trim().slice(0, 120) || cleanEmail.split('@')[0],
            staff_role: params.staffRole,
            branch: (params.branch || 'Head Office').trim().slice(0, 80),
            referral_code: candidate,
            is_active: true,
            created_by: params.createdBy || null,
          },
        }
      );
      if (insertRes.ok && Array.isArray(insertRes.data) && insertRes.data[0]) {
        return { row: insertRes.data[0] };
      }
      if (insertRes.status === 409) {
        // Re-check in case concurrent request already provisioned this staff member
        const retryExisting = await fetchSupabaseRest<Array<StaffReferralCodeRow>>(existingQuery);
        if (retryExisting.ok && Array.isArray(retryExisting.data) && retryExisting.data[0]) {
          return { row: retryExisting.data[0] };
        }
        continue;
      }
      lastError = classifyReferralDbError(insertRes, 'staff_referral_codes', 'staff');
      break;
    }
    return {
      row: null,
      diagnostic: lastError || {
        kind: 'UNKNOWN',
        errorCode: 'REFERRAL_PROVISION_FAILED',
        message: 'Unable to generate a unique staff referral code after multiple attempts.',
      },
    };
  }

  async function ensureStaffReferralCode(params: {
    staffProfileId?: string | null;
    staffEmail: string;
    staffName: string;
    staffRole: string;
    branch?: string;
    createdBy?: string | null;
  }): Promise<StaffReferralCodeRow | null> {
    const result = await ensureStaffReferralCodeWithDiagnostic(params);
    return result.row;
  }

  async function ensureCustomerReferralCodeWithDiagnostic(params: {
    customerProfileId: string;
    customerEmail: string;
    customerName: string;
  }): Promise<{ row: CustomerReferralCodeRow | null; diagnostic?: ReferralDbDiagnostic }> {
    const cleanProfileId = String(params.customerProfileId || '').trim();
    const cleanEmail = String(params.customerEmail || '').trim().toLowerCase();
    const cleanName = (params.customerName || cleanEmail.split('@')[0] || 'OFFNOT Customer')
      .trim()
      .slice(0, 120);
    if (!cleanProfileId) {
      return {
        row: null,
        diagnostic: {
          kind: 'UNKNOWN',
          errorCode: 'PROFILE_NOT_FOUND',
          message: 'Customer profile ID is required to load or provision a referral code.',
        },
      };
    }

    const safeProfileIdToken = cleanProfileId.replace(/[(),*"\\]/g, '');
    const safeEmailToken = cleanEmail.replace(/[(),*"\\]/g, '');
    const existingQuery = safeEmailToken
      ? `customer_referral_codes?select=*&or=(customer_profile_id.eq.${encodeURIComponent(safeProfileIdToken)},customer_email.ilike.${encodeURIComponent(`"${safeEmailToken}"`)})&limit=1`
      : `customer_referral_codes?select=*&customer_profile_id=eq.${encodeURIComponent(safeProfileIdToken)}&limit=1`;

    const existingRes = await fetchSupabaseRest<Array<CustomerReferralCodeRow>>(existingQuery);
    if (!existingRes.ok) {
      return {
        row: null,
        diagnostic: classifyReferralDbError(existingRes, 'customer_referral_codes', 'customer'),
      };
    }

    const existing = Array.isArray(existingRes.data) ? existingRes.data[0] : null;
    if (existing) {
      if (
        (cleanName && existing.customer_name !== cleanName) ||
        (cleanEmail && existing.customer_email !== cleanEmail)
      ) {
        await fetchSupabaseRest(`customer_referral_codes?id=eq.${encodeURIComponent(existing.id)}`, {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: {
            ...(cleanEmail ? { customer_email: cleanEmail } : {}),
            customer_name: cleanName,
            updated_at: new Date().toISOString(),
          },
        }).catch(() => undefined);
      }
      return {
        row: {
          ...existing,
          customer_name: cleanName || existing.customer_name,
          customer_email: cleanEmail || existing.customer_email,
        },
      };
    }

    let lastError: ReferralDbDiagnostic | undefined;
    for (let attempt = 0; attempt < 15; attempt++) {
      const candidate = generateCandidateCustomerReferralCode();
      if (await isReferralCodeTaken(candidate)) {
        continue;
      }
      const insertRes = await fetchSupabaseRest<Array<CustomerReferralCodeRow>>(
        'customer_referral_codes?select=*',
        {
          method: 'POST',
          prefer: 'return=representation',
          body: {
            customer_profile_id: cleanProfileId,
            customer_email: cleanEmail || null,
            customer_name: cleanName,
            referral_code: candidate,
            is_active: true,
          },
        }
      );
      if (insertRes.ok && Array.isArray(insertRes.data) && insertRes.data[0]) {
        return { row: insertRes.data[0] };
      }
      if (insertRes.status === 409) {
        const retryExisting = await fetchSupabaseRest<Array<CustomerReferralCodeRow>>(existingQuery);
        if (retryExisting.ok && Array.isArray(retryExisting.data) && retryExisting.data[0]) {
          return { row: retryExisting.data[0] };
        }
        continue;
      }
      lastError = classifyReferralDbError(insertRes, 'customer_referral_codes', 'customer');
      break;
    }
    return {
      row: null,
      diagnostic: lastError || {
        kind: 'UNKNOWN',
        errorCode: 'REFERRAL_PROVISION_FAILED',
        message: 'Unable to generate a unique customer referral code after multiple attempts.',
      },
    };
  }

  async function ensureCustomerReferralCode(params: {
    customerProfileId: string;
    customerEmail: string;
    customerName: string;
  }): Promise<CustomerReferralCodeRow | null> {
    const result = await ensureCustomerReferralCodeWithDiagnostic(params);
    return result.row;
  }

  async function resolveValidReferralCode(
    rawCode: unknown,
    context?: {
      customerEmail?: string | null;
      customerPhone?: string | null;
      customerProfileId?: string | null;
    }
  ): Promise<ResolvedReferralValidationResult> {
    const cleanCode = normalizeReferralCodeInput(rawCode);
    if (!cleanCode) {
      return {
        valid: false,
        code: 'INVALID_REFERRAL_CODE',
        message: 'Referral code cannot be blank.',
      };
    }

    if (!REFERRAL_CODE_FORMAT_REGEX.test(cleanCode)) {
      return {
        valid: false,
        code: 'INVALID_REFERRAL_CODE',
        message:
          'Invalid referral code format. Please enter a 5-character referral code (e.g., K4M9P) or a legacy OFF-... code, or leave the field blank.',
      };
    }

    const codeRes = await fetchSupabaseRest<Array<StaffReferralCodeRow>>(
      `staff_referral_codes?select=*&referral_code=ilike.${encodeURIComponent(cleanCode)}&limit=1`
    );
    const staffTableMissing = !codeRes.ok && (codeRes.code === 'PGRST205' || codeRes.status === 404);
    let staffRow = codeRes.ok && Array.isArray(codeRes.data) ? codeRes.data[0] : null;

    const custCodeResInitial = !staffRow
      ? await fetchSupabaseRest<Array<CustomerReferralCodeRow>>(
          `customer_referral_codes?select=*&referral_code=ilike.${encodeURIComponent(cleanCode)}&limit=1`
        )
      : null;
    const custTableMissing =
      Boolean(custCodeResInitial) &&
      !custCodeResInitial!.ok &&
      (custCodeResInitial!.code === 'PGRST205' || custCodeResInitial!.status === 404);
    let custRow =
      custCodeResInitial?.ok && Array.isArray(custCodeResInitial.data)
        ? custCodeResInitial.data[0]
        : null;

    // Backward-compatible lookup: if a legacy OFF-* code was shortened by Super Admin, resolve its target row via audit_logs
    if (!staffRow && !custRow && LEGACY_REFERRAL_CODE_REGEX.test(cleanCode)) {
      const aliasRes = await fetchSupabaseRest<
        Array<{ target_type?: string | null; target_id?: string | null; details?: string | null }>
      >(
        'audit_logs?select=target_type,target_id,details&action=eq.SHORTEN_REFERRAL_CODE&order=created_at.desc&limit=200'
      ).catch(() => ({ ok: false, status: 500, data: null }));

      const aliasRows = aliasRes.ok && Array.isArray(aliasRes.data) ? aliasRes.data : [];
      const exactPrefixPattern = `CODE ${cleanCode} -> `;
      const matchedAlias = aliasRows.find((entry) => {
        const det = String(entry.details || '');
        return det.toUpperCase().includes(exactPrefixPattern);
      });
      if (matchedAlias?.target_id && matchedAlias?.target_type === 'staff_referral_codes') {
        const staffAliasRes = await fetchSupabaseRest<Array<StaffReferralCodeRow>>(
          `staff_referral_codes?select=*&id=eq.${encodeURIComponent(matchedAlias.target_id)}&limit=1`
        ).catch(() => ({ ok: false, status: 500, data: null }));
        staffRow =
          staffAliasRes.ok && Array.isArray(staffAliasRes.data) ? staffAliasRes.data[0] : null;
      } else if (
        matchedAlias?.target_id &&
        matchedAlias?.target_type === 'customer_referral_codes'
      ) {
        const custAliasRes = await fetchSupabaseRest<Array<CustomerReferralCodeRow>>(
          `customer_referral_codes?select=*&id=eq.${encodeURIComponent(matchedAlias.target_id)}&limit=1`
        ).catch(() => ({ ok: false, status: 500, data: null }));
        custRow =
          custAliasRes.ok && Array.isArray(custAliasRes.data) ? custAliasRes.data[0] : null;
      }
    }

    const custEmail = String(context?.customerEmail || '').trim().toLowerCase();
    const custProfileId = String(context?.customerProfileId || '').trim();
    const custPhoneNorm = normalizePhoneE164Digits(String(context?.customerPhone || ''));

    if (staffRow) {
      if (!staffRow.is_active) {
        return {
          valid: false,
          code: 'INACTIVE_REFERRAL_CODE',
          message:
            'This staff referral code has been deactivated. Please leave the referral field blank or enter an active code.',
        };
      }

      // Verify linked staff member is still active and non-suspended
      const staffEmailLower = String(staffRow.staff_email || '').trim().toLowerCase();
      const [adminRes, staffProfRes] = await Promise.all([
        staffEmailLower
          ? fetchSupabaseRest<
              Array<{
                profile_id?: string | null;
                email: string;
                display_name?: string;
                role: string;
                branch?: string;
                active: boolean;
              }>
            >(`admin_users?select=profile_id,email,display_name,role,branch,active&email=ilike.${encodeURIComponent(staffEmailLower)}&limit=1`)
          : Promise.resolve({ ok: false, data: null }),
        staffRow.staff_profile_id
          ? fetchSupabaseRest<
              Array<{ id: string; email?: string | null; phone?: string | null; phone_normalized?: string | null; disabled?: boolean }>
            >(`profiles?select=id,email,phone,phone_normalized,disabled&id=eq.${encodeURIComponent(staffRow.staff_profile_id)}&limit=1`)
          : staffEmailLower
            ? fetchSupabaseRest<
                Array<{ id: string; email?: string | null; phone?: string | null; phone_normalized?: string | null; disabled?: boolean }>
              >(`profiles?select=id,email,phone,phone_normalized,disabled&email=ilike.${encodeURIComponent(staffEmailLower)}&limit=1`)
            : Promise.resolve({ ok: false, data: null }),
      ]);

      const adminRow = adminRes.ok && Array.isArray(adminRes.data) ? adminRes.data[0] : null;
      const staffProf = staffProfRes.ok && Array.isArray(staffProfRes.data) ? staffProfRes.data[0] : null;

      if (!adminRow || !adminRow.active || staffProf?.disabled === true) {
        return {
          valid: false,
          code: 'INACTIVE_REFERRAL_CODE',
          message:
            'This staff referral code belongs to an inactive staff account and cannot be used.',
        };
      }

      // Prevent self-referral using staff email, profile ID, or identical normalized phone
      const staffPhoneNorm = normalizePhoneE164Digits(
        String(staffProf?.phone_normalized || staffProf?.phone || '')
      );

      if (
        (custEmail && staffEmailLower && custEmail === staffEmailLower) ||
        (custProfileId &&
          ((staffRow.staff_profile_id && custProfileId === staffRow.staff_profile_id) ||
            (staffProf?.id && custProfileId === staffProf.id))) ||
        (custPhoneNorm && staffPhoneNorm && custPhoneNorm === staffPhoneNorm)
      ) {
        return {
          valid: false,
          code: 'SELF_REFERRAL_FORBIDDEN',
          message: 'Staff members cannot use their own referral code for personal self-registration.',
        };
      }

      const resolvedStaffProfileId =
        staffRow.staff_profile_id || staffProf?.id || adminRow.profile_id || null;
      return {
        valid: true,
        referral: {
          referralOwnerType: 'staff',
          referrerProfileId: resolvedStaffProfileId,
          referralCodeId: staffRow.id,
          referralCode: staffRow.referral_code,
          staffProfileId: resolvedStaffProfileId,
          staffEmail: staffEmailLower,
          staffName: staffRow.staff_name || adminRow.display_name || staffEmailLower.split('@')[0],
          staffRole: staffRow.staff_role || adminRow.role || 'ad_hoc_staff',
          branch: staffRow.branch || adminRow.branch || 'Head Office',
        },
      };
    }

    // Check customer_referral_codes (5-character, legacy OFF-CUS-XXXXX, or shortened-code alias)
    if (custRow) {
      if (!custRow.is_active) {
        return {
          valid: false,
          code: 'INACTIVE_REFERRAL_CODE',
          message: 'This customer referral code has been deactivated.',
        };
      }

      const ownerProfRes = custRow.customer_profile_id
        ? await fetchSupabaseRest<
            Array<{
              id: string;
              email?: string | null;
              display_name?: string | null;
              phone?: string | null;
              phone_normalized?: string | null;
              disabled?: boolean;
            }>
          >(
            `profiles?select=id,email,display_name,phone,phone_normalized,disabled&id=eq.${encodeURIComponent(custRow.customer_profile_id)}&limit=1`
          )
        : { ok: false, data: null };
      const ownerProf =
        ownerProfRes.ok && Array.isArray(ownerProfRes.data) ? ownerProfRes.data[0] : null;

      if (!ownerProf || ownerProf.disabled === true) {
        return {
          valid: false,
          code: 'INACTIVE_REFERRAL_CODE',
          message: 'This customer referral code belongs to an inactive account.',
        };
      }

      const ownerEmailLower = String(ownerProf.email || custRow.customer_email || '')
        .trim()
        .toLowerCase();
      const ownerPhoneNorm = normalizePhoneE164Digits(
        String(ownerProf.phone_normalized || ownerProf.phone || '')
      );

      if (
        (custEmail && ownerEmailLower && custEmail === ownerEmailLower) ||
        (custProfileId &&
          (custProfileId === custRow.customer_profile_id || custProfileId === ownerProf.id)) ||
        (custPhoneNorm && ownerPhoneNorm && custPhoneNorm === ownerPhoneNorm)
      ) {
        return {
          valid: false,
          code: 'SELF_REFERRAL_FORBIDDEN',
          message: 'You cannot use your own referral code for registration.',
        };
      }

      return {
        valid: true,
        referral: {
          referralOwnerType: 'customer',
          referrerProfileId: ownerProf.id,
          referralCodeId: custRow.id,
          referralCode: custRow.referral_code,
          staffProfileId: null,
          staffEmail: '',
          staffName: ownerProf.display_name || custRow.customer_name || 'OFFNOT Customer',
          staffRole: 'customer',
          branch: 'Customer Referral',
        },
      };
    }

    if (staffTableMissing && custTableMissing) {
      return {
        valid: false,
        code: 'REFERRAL_SCHEMA_MISSING',
        message: 'Referral system database table is not initialized yet.',
      };
    }

    return {
      valid: false,
      code: 'INVALID_REFERRAL_CODE',
      message:
        'Referral code not recognized. You can register without a referral code or verify the code.',
    };
  }

  return {
    isReferralCodeTaken,
    ensureStaffReferralCode,
    ensureStaffReferralCodeWithDiagnostic,
    ensureCustomerReferralCode,
    ensureCustomerReferralCodeWithDiagnostic,
    resolveValidReferralCode,
  };
}

export function registerPhase4Routes(app: Express, deps: Phase4ServerDeps) {
  const {
    getSupabaseServerConfig,
    fetchSupabaseRest,
    verifyCallerFromRequest,
    lookupSupabaseStaffAndProfile,
    isSchemaCacheMissingColumnError,
    normalizePhoneE164Digits,
    getCanonicalUrl,
  } = deps;

  const {
    isReferralCodeTaken,
    ensureStaffReferralCode,
    ensureStaffReferralCodeWithDiagnostic,
    ensureCustomerReferralCodeWithDiagnostic,
    resolveValidReferralCode,
  } = createPhase4Helpers(deps);

  async function requireActiveStaff(req: Request) {
    let caller: { uid: string; email: string; emailVerified: boolean; displayName?: string };
    try {
      caller = await verifyCallerFromRequest(req);
    } catch (authErr) {
      const msg = authErr instanceof Error ? authErr.message : 'Unauthorized';
      throw new Error(`UNAUTHORIZED:${msg.replace(/^UNAUTHORIZED:/, '')}`);
    }
    const idToken = (req.headers.authorization || '').slice(7).trim();
    const lookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken, {
      emailVerified: caller.emailVerified,
      displayName: caller.displayName,
    });
    const role = lookup.adminUser?.active && lookup.profile?.disabled !== true ? lookup.adminUser.role : '';
    if (!role) {
      throw new Error('FORBIDDEN:Active OFFNOT ENERGY staff authorization is required.');
    }
    return { caller, lookup, role };
  }

  async function requireManagementStaff(req: Request) {
    const auth = await requireActiveStaff(req);
    if (!isManagementStaffRole(auth.role)) {
      throw new Error('FORBIDDEN:Only OFFNOT ENERGY management (Super Admin, CEO, MD, Manager) can perform this action.');
    }
    return auth;
  }

  async function requireSuperAdmin(req: Request) {
    const auth = await requireActiveStaff(req);
    if (String(auth.role || '').toLowerCase() !== 'super_admin') {
      throw new Error('FORBIDDEN:Only the OFFNOT ENERGY Super Admin can perform this action.');
    }
    return auth;
  }

  function sendAuthError(res: Response, err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unauthorized';
    if (msg.startsWith('FORBIDDEN:')) {
      res.status(403).json({ error: 'FORBIDDEN', message: msg.slice('FORBIDDEN:'.length) });
      return;
    }
    res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
  }

  // 1. Public Pre-Submit Referral Code Validation
  app.post('/api/auth/validate-referral-code', async (req: Request, res: Response) => {
    try {
      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({ error: 'SUPABASE_NOT_CONFIGURED', message: 'Database unavailable.' });
        return;
      }
      const { referralCode, email, phone, customerEmail, customerPhone } = (req.body ?? {}) as {
        referralCode?: string;
        email?: string;
        phone?: string;
        customerEmail?: string;
        customerPhone?: string;
      };
      const cleaned = normalizeReferralCodeInput(referralCode);
      if (!cleaned) {
        res.json({ valid: true, optionalEmpty: true });
        return;
      }

      const result = await resolveValidReferralCode(cleaned, {
        customerEmail: customerEmail || email || null,
        customerPhone: customerPhone || phone || null,
      });
      if (!result.valid || !result.referral) {
        res.status(400).json({
          valid: false,
          error: result.code || 'INVALID_REFERRAL_CODE',
          message: result.message || 'Invalid referral code.',
        });
        return;
      }

      res.json({
        valid: true,
        referralCode: result.referral.referralCode,
        referralOwnerType: result.referral.referralOwnerType,
        staffName: result.referral.staffName,
        staffRole: result.referral.staffRole,
        branch: result.referral.branch,
      });
    } catch (err) {
      res.status(500).json({
        error: 'REFERRAL_VALIDATION_ERROR',
        message: err instanceof Error ? err.message : 'Unable to validate referral code.',
      });
    }
  });

  // 2. Authenticated Referral Application Fallback (covers LIVE store email/OAuth signups cleanly)
  app.post('/api/auth/apply-referral', async (req: Request, res: Response) => {
    try {
      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({ error: 'SUPABASE_NOT_CONFIGURED', message: 'Database unavailable.' });
        return;
      }
      let caller: { uid: string; email: string; emailVerified: boolean; displayName?: string };
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (err) {
        sendAuthError(res, err);
        return;
      }

      const idToken = (req.headers.authorization || '').slice(7).trim();
      const lookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken, {
        emailVerified: caller.emailVerified,
        displayName: caller.displayName,
      });
      if (lookup.adminUser?.active) {
        res.json({ ok: true, skippedStaff: true });
        return;
      }
      const profile = lookup.profile;
      if (!profile?.id) {
        res.status(404).json({ error: 'PROFILE_NOT_FOUND', message: 'Customer profile not initialized.' });
        return;
      }

      const { referralCode, name, phone, accountType } = (req.body ?? {}) as {
        referralCode?: string;
        name?: string;
        phone?: string;
        accountType?: string;
      };
      const cleanedCode = normalizeReferralCodeInput(referralCode);
      const cleanEmail = (profile.email || caller.email || '').trim().toLowerCase();
      const cleanName = (
        (typeof name === 'string' && name.trim()) ||
        profile.display_name ||
        caller.displayName ||
        cleanEmail.split('@')[0] ||
        'OFFNOT Customer'
      ).slice(0, 120);
      const cleanPhone = (
        (typeof phone === 'string' && phone.trim()) ||
        profile.phone ||
        ''
      ).slice(0, 32);
      const digits = normalizePhoneE164Digits(cleanPhone);
      const cleanType = accountType === 'installer' || profile.account_type === 'installer' ? 'installer' : 'end_user';

      let resolvedRef: ResolvedReferralValidationResult['referral'] | null = null;
      let referralWarning: string | undefined;
      if (cleanedCode) {
        const refCheck = await resolveValidReferralCode(cleanedCode, {
          customerEmail: cleanEmail,
          customerPhone: cleanPhone,
          customerProfileId: profile.id,
        });
        if (refCheck.valid && refCheck.referral) {
          resolvedRef = refCheck.referral;
        } else {
          // Non-blocking safeguard: invalid/unrecognized/self referral codes never block registration
          referralWarning =
            refCheck.message || 'Entered referral code was not recognized and was ignored.';
        }
      }

      const existingAttrRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(
        `customer_registration_attributions?select=*&customer_profile_id=eq.${encodeURIComponent(profile.id)}&limit=10`
      ).catch(() => ({ ok: false, data: null }));
      const existingAttr =
        existingAttrRes.ok && Array.isArray(existingAttrRes.data)
          ? existingAttrRes.data.find(
              (r) => String(r.activation_status || 'ACTIVATED') !== 'DUPLICATE_ATTEMPT'
            ) || null
          : null;
      if (existingAttr) {
        res.json({
          ok: true,
          alreadyAttributed: true,
          registrationSource: existingAttr.registration_source || 'SELF_REGISTRATION',
          referralCodeUsed: existingAttr.referral_code_used || null,
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const regSource = resolvedRef
        ? resolvedRef.referralOwnerType === 'customer'
          ? 'CUSTOMER_REFERRAL'
          : 'STAFF_ASSISTED'
        : 'SELF_REGISTRATION';
      const waitlistStatus = profile.waitlist_status === 'ACTIVE' ? 'ACTIVE' : 'WAITLIST';

      if (resolvedRef) {
        const profilePatch: Record<string, unknown> = {
          registration_source: regSource,
          referral_owner_type: resolvedRef.referralOwnerType,
          referrer_profile_id: resolvedRef.referrerProfileId || null,
          registered_by_staff_id:
            resolvedRef.referralOwnerType === 'staff' ? resolvedRef.staffProfileId || null : null,
          registered_branch: resolvedRef.branch,
          referral_code_used: resolvedRef.referralCode,
          referral_code_id:
            resolvedRef.referralOwnerType === 'staff' ? resolvedRef.referralCodeId : null,
          customer_referral_code_id:
            resolvedRef.referralOwnerType === 'customer' ? resolvedRef.referralCodeId : null,
          updated_at: nowIso,
        };
        const pPatchRes = await fetchSupabaseRest(
          `profiles?id=eq.${encodeURIComponent(profile.id)}`,
          { method: 'PATCH', prefer: 'return=minimal', body: profilePatch }
        );
        if (!pPatchRes.ok && isSchemaCacheMissingColumnError(pPatchRes)) {
          delete profilePatch.referral_owner_type;
          delete profilePatch.referrer_profile_id;
          delete profilePatch.customer_referral_code_id;
          await fetchSupabaseRest(`profiles?id=eq.${encodeURIComponent(profile.id)}`, {
            method: 'PATCH',
            prefer: 'return=minimal',
            body: profilePatch,
          }).catch(() => undefined);
        }

        const custPatch: Record<string, unknown> = {
          registration_source: regSource,
          referral_owner_type: resolvedRef.referralOwnerType,
          referrer_profile_id: resolvedRef.referrerProfileId || null,
          registered_by_staff_id:
            resolvedRef.referralOwnerType === 'staff' ? resolvedRef.staffProfileId || null : null,
          registered_branch: resolvedRef.branch,
          referral_code_used: resolvedRef.referralCode,
          referral_code_id:
            resolvedRef.referralOwnerType === 'staff' ? resolvedRef.referralCodeId : null,
          customer_referral_code_id:
            resolvedRef.referralOwnerType === 'customer' ? resolvedRef.referralCodeId : null,
          updated_at: nowIso,
        };
        const cPatchRes = await fetchSupabaseRest(
          `customers?profile_id=eq.${encodeURIComponent(profile.id)}`,
          { method: 'PATCH', prefer: 'return=minimal', body: custPatch }
        );
        if (!cPatchRes.ok && isSchemaCacheMissingColumnError(cPatchRes)) {
          delete custPatch.referral_owner_type;
          delete custPatch.referrer_profile_id;
          delete custPatch.customer_referral_code_id;
          await fetchSupabaseRest(`customers?profile_id=eq.${encodeURIComponent(profile.id)}`, {
            method: 'PATCH',
            prefer: 'return=minimal',
            body: custPatch,
          }).catch(() => undefined);
        }
      }

      const attrBody: Record<string, unknown> = {
        id: `attr_${resolvedRef ? 'ref' : 'self'}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
        customer_profile_id: profile.id,
        customer_name: cleanName,
        customer_phone: cleanPhone || 'Not provided',
        customer_phone_normalized: digits || cleanEmail,
        customer_email: cleanEmail,
        customer_type: cleanType,
        staff_profile_id:
          resolvedRef?.referralOwnerType === 'staff' ? resolvedRef.staffProfileId || null : null,
        staff_name: resolvedRef ? resolvedRef.staffName : 'Self Registration',
        staff_email: resolvedRef ? resolvedRef.staffEmail : '',
        staff_role: resolvedRef ? resolvedRef.staffRole : '',
        branch: resolvedRef ? resolvedRef.branch : 'Online Store',
        registration_source: regSource,
        referral_owner_type: resolvedRef?.referralOwnerType || null,
        referrer_profile_id: resolvedRef?.referrerProfileId || null,
        referral_code_used: resolvedRef?.referralCode || null,
        referral_code_id:
          resolvedRef?.referralOwnerType === 'staff' ? resolvedRef.referralCodeId : null,
        customer_referral_code_id:
          resolvedRef?.referralOwnerType === 'customer' ? resolvedRef.referralCodeId : null,
        waitlist_status: waitlistStatus,
        account_status: waitlistStatus,
        activation_status: 'ACTIVATED',
        activated_at: nowIso,
        notes: resolvedRef
          ? resolvedRef.referralOwnerType === 'customer'
            ? `Customer registered via customer referral code ${resolvedRef.referralCode}.`
            : `Customer registered with staff referral code ${resolvedRef.referralCode}.`
          : referralWarning
            ? `Self-registration (invalid referral ignored: ${referralWarning.slice(0, 120)}).`
            : 'Self-registration without referral code.',
      };

      const insRes = await fetchSupabaseRest('customer_registration_attributions', {
        method: 'POST',
        prefer: 'return=minimal',
        body: attrBody,
      });
      if (!insRes.ok && isSchemaCacheMissingColumnError(insRes)) {
        delete attrBody.referral_owner_type;
        delete attrBody.referrer_profile_id;
        delete attrBody.referral_code_used;
        delete attrBody.referral_code_id;
        delete attrBody.customer_referral_code_id;
        delete attrBody.waitlist_status;
        delete attrBody.account_status;
        await fetchSupabaseRest('customer_registration_attributions', {
          method: 'POST',
          prefer: 'return=minimal',
          body: attrBody,
        });
      }

      res.json({
        ok: true,
        referralApplied: Boolean(resolvedRef),
        registrationSource: regSource,
        referralOwnerType: resolvedRef?.referralOwnerType || null,
        referralCodeUsed: resolvedRef?.referralCode || null,
        ...(referralWarning ? { referralWarning } : {}),
      });
    } catch (err) {
      res.status(500).json({
        error: 'APPLY_REFERRAL_ERROR',
        message: err instanceof Error ? err.message : 'Unable to apply referral code.',
      });
    }
  });

  // 3. Staff Portal: My Referral Code & Personal Referral Stats (Africa/Lagos)
  app.get('/api/staff/my-referral-code', async (req: Request, res: Response) => {
    try {
      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({ error: 'SUPABASE_NOT_CONFIGURED', message: 'Database unavailable.' });
        return;
      }
      let auth: Awaited<ReturnType<typeof requireActiveStaff>>;
      try {
        auth = await requireActiveStaff(req);
      } catch (err) {
        sendAuthError(res, err);
        return;
      }

      const staffEmail = (auth.lookup.adminUser?.email || auth.caller.email || '').trim().toLowerCase();
      const staffName = (
        auth.lookup.adminUser?.display_name ||
        auth.lookup.profile?.display_name ||
        auth.caller.displayName ||
        staffEmail.split('@')[0]
      ).trim();
      const staffRole = auth.role;
      const staffBranch = auth.lookup.adminUser?.branch || 'Head Office';
      const staffProfileId = auth.lookup.profile?.id || null;

      const staffCodeResult = await ensureStaffReferralCodeWithDiagnostic({
        staffProfileId,
        staffEmail,
        staffName,
        staffRole,
        branch: staffBranch,
        createdBy: staffProfileId,
      });
      const codeRow = staffCodeResult.row;

      if (!codeRow) {
        const diag = staffCodeResult.diagnostic;
        const status =
          diag?.kind === 'PERMISSION_DENIED'
            ? 403
            : diag?.kind === 'TABLE_MISSING' || diag?.kind === 'COLUMN_MISSING'
              ? 503
              : 500;
        res.status(status).json({
          error: diag?.errorCode || 'REFERRAL_PROVISION_FAILED',
          diagnosticKind: diag?.kind || 'UNKNOWN',
          ...(diag?.dbCode ? { dbCode: diag.dbCode } : {}),
          message:
            diag?.message ||
            'Unable to load or provision staff referral code. Check Supabase referral schema and permissions.',
        });
        return;
      }

      const bounds = getLagosDateBoundaries('all');
      const safeStaffEmailToken = staffEmail.replace(/[(),*"\\]/g, '');
      const filterClause = staffProfileId
        ? `or=(staff_profile_id.eq.${encodeURIComponent(staffProfileId)},staff_email.ilike.${encodeURIComponent(`"${safeStaffEmailToken}"`)},referral_code_id.eq.${encodeURIComponent(codeRow.id)})`
        : `or=(staff_email.ilike.${encodeURIComponent(`"${safeStaffEmailToken}"`)},referral_code_id.eq.${encodeURIComponent(codeRow.id)})`;

      const attrRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(
        `customer_registration_attributions?select=id,activation_status,registration_source,created_at&${filterClause}&registration_source=eq.STAFF_ASSISTED&order=created_at.desc&limit=5000`
      );
      const attrs = attrRes.ok && Array.isArray(attrRes.data) ? attrRes.data : [];

      let todayCount = 0;
      let weekCount = 0;
      let monthCount = 0;
      let validTotalCount = 0;
      let lastReferralAt: string | null = null;
      const todayMs = Date.parse(bounds.todayStartIso);
      const weekMs = Date.parse(bounds.weekStartIso);
      const monthMs = Date.parse(bounds.monthStartIso);

      for (const a of attrs) {
        if (String(a.activation_status || 'ACTIVATED') === 'DUPLICATE_ATTEMPT') continue;
        validTotalCount += 1;
        const ts = typeof a.created_at === 'string' ? Date.parse(a.created_at) : NaN;
        if (!Number.isFinite(ts)) continue;
        if (!lastReferralAt) lastReferralAt = String(a.created_at);
        if (ts >= todayMs) todayCount += 1;
        if (ts >= weekMs) weekCount += 1;
        if (ts >= monthMs) monthCount += 1;
      }

      const baseOrigin = getCanonicalUrl(req);
      res.json({
        codeInfo: {
          id: codeRow.id,
          staffProfileId: codeRow.staff_profile_id || staffProfileId,
          staffEmail: codeRow.staff_email,
          staffName: codeRow.staff_name || staffName,
          staffRole: codeRow.staff_role || staffRole,
          branch: codeRow.branch || staffBranch,
          referralCode: codeRow.referral_code,
          isActive: Boolean(codeRow.is_active),
          deactivatedAt: codeRow.deactivated_at || null,
          createdAt: codeRow.created_at,
          shareUrl: `${baseOrigin}/?ref=${encodeURIComponent(codeRow.referral_code)}`,
        },
        todayCount,
        weekCount,
        monthCount,
        totalCount: validTotalCount,
        lastReferralAt,
      });
    } catch (err) {
      res.status(500).json({
        error: 'MY_REFERRAL_CODE_ERROR',
        message: err instanceof Error ? err.message : 'Unable to load referral code.',
      });
    }
  });

  // 3B. Customer Account: My Personal Referral Code & Referred Friends Summary
  app.get('/api/customer/my-referral-code', async (req: Request, res: Response) => {
    try {
      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({ error: 'SUPABASE_NOT_CONFIGURED', message: 'Database unavailable.' });
        return;
      }
      let caller: { uid: string; email: string; emailVerified: boolean; displayName?: string };
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (authErr) {
        const msg = authErr instanceof Error ? authErr.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }

      const idToken = (req.headers.authorization || '').slice(7).trim();
      const lookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken, {
        emailVerified: caller.emailVerified,
        displayName: caller.displayName,
      });

      const profile = lookup.profile;
      if (!profile?.id) {
        res.status(404).json({ error: 'PROFILE_NOT_FOUND', message: 'Customer profile not found yet.' });
        return;
      }
      if (profile.disabled === true) {
        res.status(403).json({ error: 'ACCOUNT_SUSPENDED', message: 'Account access is suspended.' });
        return;
      }

      const customerEmail = (profile.email || caller.email || '').trim().toLowerCase();
      const customerName = (
        profile.display_name ||
        caller.displayName ||
        customerEmail.split('@')[0] ||
        'OFFNOT Customer'
      ).trim();

      const custCodeResult = await ensureCustomerReferralCodeWithDiagnostic({
        customerProfileId: profile.id,
        customerEmail,
        customerName,
      });
      const codeRow = custCodeResult.row;

      if (!codeRow) {
        const diag = custCodeResult.diagnostic;
        const status =
          diag?.kind === 'PERMISSION_DENIED'
            ? 403
            : diag?.kind === 'TABLE_MISSING' || diag?.kind === 'COLUMN_MISSING'
              ? 503
              : 500;
        res.status(status).json({
          error: diag?.errorCode || 'CUSTOMER_REFERRAL_PROVISION_FAILED',
          diagnosticKind: diag?.kind || 'UNKNOWN',
          ...(diag?.dbCode ? { dbCode: diag.dbCode } : {}),
          message:
            diag?.message ||
            'Unable to load or provision customer referral code. Check Supabase referral schema and permissions.',
        });
        return;
      }

      const safeProfileToken = String(profile.id).replace(/[(),*"\\]/g, '');
      const safeRefCodeToken = String(codeRow.referral_code).replace(/[^A-Z0-9-]/gi, '');
      let attrRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(
        `customer_registration_attributions?select=id,customer_name,waitlist_status,activation_status,created_at&or=(referrer_profile_id.eq.${encodeURIComponent(safeProfileToken)},referral_code_used.ilike.${encodeURIComponent(safeRefCodeToken)})&order=created_at.desc&limit=500`
      );
      if (!attrRes.ok && isSchemaCacheMissingColumnError(attrRes)) {
        attrRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(
          `customer_registration_attributions?select=id,customer_name,activation_status,created_at&referral_code_used=ilike.${encodeURIComponent(safeRefCodeToken)}&order=created_at.desc&limit=500`
        );
      }
      const attrs = attrRes.ok && Array.isArray(attrRes.data) ? attrRes.data : [];

      const bounds = getLagosDateBoundaries('all');
      const monthMs = Date.parse(bounds.monthStartIso);
      let monthCount = 0;
      let lastReferralAt: string | null = null;
      const referrals: Array<{
        id: string;
        customerName: string;
        waitlistStatus: string;
        createdAt: string;
      }> = [];

      for (const a of attrs) {
        if (String(a.activation_status || 'ACTIVATED') === 'DUPLICATE_ATTEMPT') continue;
        const createdAt = typeof a.created_at === 'string' ? a.created_at : '';
        const ts = createdAt ? Date.parse(createdAt) : NaN;
        if (!lastReferralAt && createdAt) lastReferralAt = createdAt;
        if (Number.isFinite(ts) && ts >= monthMs) monthCount += 1;
        referrals.push({
          id: String(a.id || ''),
          customerName: String(a.customer_name || 'Customer'),
          waitlistStatus: String(a.waitlist_status || 'WAITLIST'),
          createdAt,
        });
      }

      const baseOrigin = getCanonicalUrl(req);
      res.json({
        codeInfo: {
          id: codeRow.id,
          customerProfileId: codeRow.customer_profile_id ?? null,
          customerEmail: codeRow.customer_email || customerEmail || null,
          customerName: codeRow.customer_name || customerName,
          referralCode: codeRow.referral_code,
          isActive: Boolean(codeRow.is_active),
          createdAt: codeRow.created_at,
          shareUrl: `${baseOrigin}/?ref=${encodeURIComponent(codeRow.referral_code)}`,
        },
        totalCount: referrals.length,
        monthCount,
        lastReferralAt,
        referrals,
      });
    } catch (err) {
      res.status(500).json({
        error: 'CUSTOMER_REFERRAL_CODE_ERROR',
        message: err instanceof Error ? err.message : 'Unable to load customer referral code.',
      });
    }
  });

  // 4. Management Only: Staff Referral Performance, Drill-Down & Ad-hoc Daily Report (Africa/Lagos)
  app.get('/api/admin/referral-performance', async (req: Request, res: Response) => {
    try {
      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({ error: 'SUPABASE_NOT_CONFIGURED', message: 'Database unavailable.' });
        return;
      }
      try {
        await requireManagementStaff(req);
      } catch (err) {
        sendAuthError(res, err);
        return;
      }

      const rangeParam = typeof req.query.range === 'string' ? req.query.range : 'all';
      const customStart = typeof req.query.startDate === 'string' ? req.query.startDate : undefined;
      const customEnd = typeof req.query.endDate === 'string' ? req.query.endDate : undefined;
      const filterStaffKey = typeof req.query.staffKey === 'string' ? req.query.staffKey.trim() : '';
      const filterRole = typeof req.query.role === 'string' ? req.query.role.trim().toLowerCase() : '';
      const bounds = getLagosDateBoundaries(rangeParam, customStart, customEnd);

      const [staffRes, codeRes, custCodeRes, attrRes] = await Promise.all([
        fetchSupabaseRest<
          Array<{
            id: string;
            profile_id?: string | null;
            email: string;
            display_name?: string;
            role: string;
            branch?: string;
            active: boolean;
          }>
        >('admin_users?select=id,profile_id,email,display_name,role,branch,active&order=display_name.asc&limit=1000'),
        fetchSupabaseRest<Array<StaffReferralCodeRow>>(
          'staff_referral_codes?select=*&order=created_at.asc&limit=1000'
        ),
        fetchSupabaseRest<Array<CustomerReferralCodeRow>>(
          'customer_referral_codes?select=*&order=created_at.desc&limit=1000'
        ),
        fetchSupabaseRest<Array<Record<string, unknown>>>(
          'customer_registration_attributions?select=*&order=created_at.desc&limit=5000'
        ),
      ]);

      const staffRows = staffRes.ok && Array.isArray(staffRes.data) ? staffRes.data : [];
      const codeRows = codeRes.ok && Array.isArray(codeRes.data) ? codeRes.data : [];
      const customerCodeRows = custCodeRes.ok && Array.isArray(custCodeRes.data) ? custCodeRes.data : [];
      const allAttrs = attrRes.ok && Array.isArray(attrRes.data) ? attrRes.data : [];
      const referralSchemaStatus = {
        staffReferralCodesOk: codeRes.ok,
        customerReferralCodesOk: custCodeRes.ok,
        attributionsOk: attrRes.ok,
        missingTables: [
          ...(!codeRes.ok && (codeRes.code === 'PGRST205' || codeRes.status === 404)
            ? ['staff_referral_codes']
            : []),
          ...(!custCodeRes.ok && (custCodeRes.code === 'PGRST205' || custCodeRes.status === 404)
            ? ['customer_referral_codes']
            : []),
          ...(!attrRes.ok && (attrRes.code === 'PGRST205' || attrRes.status === 404)
            ? ['customer_registration_attributions']
            : []),
        ],
      };

      // Guarantee every active staff member has a permanent referral code provisioned non-destructively
      const codeByEmail = new Map<string, StaffReferralCodeRow>();
      const codeByProfileId = new Map<string, StaffReferralCodeRow>();
      for (const c of codeRows) {
        if (c.staff_email) codeByEmail.set(c.staff_email.trim().toLowerCase(), c);
        if (c.staff_profile_id) codeByProfileId.set(c.staff_profile_id, c);
      }

      if (codeRes.ok) {
        for (const s of staffRows) {
          if (!s.active) continue;
          const emailLower = String(s.email || '').trim().toLowerCase();
          if (!emailLower) continue;
          const hasCode =
            codeByEmail.has(emailLower) ||
            (s.profile_id ? codeByProfileId.has(s.profile_id) : false);
          if (!hasCode) {
            const provisioned = await ensureStaffReferralCode({
              staffProfileId: s.profile_id || null,
              staffEmail: emailLower,
              staffName: s.display_name || emailLower.split('@')[0],
              staffRole: s.role,
              branch: s.branch || 'Head Office',
            });
            if (provisioned) {
              codeRows.push(provisioned);
              codeByEmail.set(emailLower, provisioned);
              if (provisioned.staff_profile_id) {
                codeByProfileId.set(provisioned.staff_profile_id, provisioned);
              }
            }
          }
        }
      }

      const todayMs = Date.parse(bounds.todayStartIso);
      const weekMs = Date.parse(bounds.weekStartIso);
      const monthMs = Date.parse(bounds.monthStartIso);
      const rangeStartMs = bounds.startIso ? Date.parse(bounds.startIso) : null;
      const rangeEndMs = bounds.endExclusiveIso ? Date.parse(bounds.endExclusiveIso) : null;

      type PerfAcc = {
        staffKey: string;
        staffProfileId: string | null;
        staffName: string;
        staffIdentifier: string;
        staffEmail: string;
        staffRole: string;
        branch: string;
        referralCodeId: string | null;
        referralCode: string;
        codeActive: boolean;
        totalReferrals: number;
        todayReferrals: number;
        weekReferrals: number;
        monthReferrals: number;
        rangeReferrals: number;
        lastReferralDate: string | null;
      };

      const perfMap = new Map<string, PerfAcc>();

      const resolveStaffKey = (email?: string | null, profileId?: string | null, code?: string | null) => {
        const cleanEmail = String(email || '').trim().toLowerCase();
        if (cleanEmail) return cleanEmail;
        if (profileId) return `pid:${profileId}`;
        if (code) return `code:${code}`;
        return '';
      };

      for (const s of staffRows) {
        const emailLower = String(s.email || '').trim().toLowerCase();
        const codeRow =
          (s.profile_id ? codeByProfileId.get(s.profile_id) : undefined) ||
          codeByEmail.get(emailLower) ||
          null;
        const staffKey = resolveStaffKey(emailLower, s.profile_id, codeRow?.referral_code);
        if (!staffKey) continue;
        perfMap.set(staffKey, {
          staffKey,
          staffProfileId: s.profile_id || codeRow?.staff_profile_id || null,
          staffName: (s.display_name || codeRow?.staff_name || emailLower.split('@')[0] || 'Staff').trim(),
          staffIdentifier: (s.profile_id || s.id || emailLower).slice(0, 12),
          staffEmail: emailLower,
          staffRole: s.role,
          branch: s.branch || codeRow?.branch || 'Head Office',
          referralCodeId: codeRow?.id || null,
          referralCode: codeRow?.referral_code || 'PENDING_SCHEMA',
          codeActive: codeRow ? Boolean(codeRow.is_active && s.active) : false,
          totalReferrals: 0,
          todayReferrals: 0,
          weekReferrals: 0,
          monthReferrals: 0,
          rangeReferrals: 0,
          lastReferralDate: null,
        });
      }

      for (const c of codeRows) {
        const emailLower = String(c.staff_email || '').trim().toLowerCase();
        const key = resolveStaffKey(emailLower, c.staff_profile_id, c.referral_code);
        if (!key || perfMap.has(key)) continue;
        perfMap.set(key, {
          staffKey: key,
          staffProfileId: c.staff_profile_id || null,
          staffName: (c.staff_name || emailLower.split('@')[0] || 'Staff').trim(),
          staffIdentifier: (c.staff_profile_id || c.id).slice(0, 12),
          staffEmail: emailLower,
          staffRole: c.staff_role || 'ad_hoc_staff',
          branch: c.branch || 'Head Office',
          referralCodeId: c.id,
          referralCode: c.referral_code,
          codeActive: Boolean(c.is_active),
          totalReferrals: 0,
          todayReferrals: 0,
          weekReferrals: 0,
          monthReferrals: 0,
          rangeReferrals: 0,
          lastReferralDate: null,
        });
      }

      let validSelfRegistrations = 0;
      let validStaffReferralsTotal = 0;
      let validCustomerReferralsTotal = 0;
      let validStaffReferralsInRange = 0;
      let validCustomerReferralsInRange = 0;
      let validSelfRegistrationsInRange = 0;
      const adhocDailyMap = new Map<
        string,
        {
          dateYmd: string;
          staffKey: string;
          staffName: string;
          referralCode: string;
          branch: string;
          count: number;
          waitlistCount: number;
          activeCount: number;
        }
      >();
      const filteredAttributions: Array<Record<string, unknown>> = [];

      for (const a of allAttrs) {
        const status = String(a.activation_status || 'ACTIVATED');
        if (status === 'DUPLICATE_ATTEMPT') continue;

        const regSource = String(a.registration_source || 'SELF_REGISTRATION');
        const createdIso = String(a.created_at || '');
        const createdMs = Date.parse(createdIso);
        const inRange =
          !Number.isFinite(createdMs)
            ? bounds.preset === 'all'
            : (rangeStartMs === null || createdMs >= rangeStartMs) &&
              (rangeEndMs === null || createdMs < rangeEndMs);

        if (regSource === 'CUSTOMER_REFERRAL') {
          validCustomerReferralsTotal += 1;
          if (inRange) validCustomerReferralsInRange += 1;
          continue;
        }

        if (regSource !== 'STAFF_ASSISTED') {
          validSelfRegistrations += 1;
          if (inRange) validSelfRegistrationsInRange += 1;
          continue;
        }

        validStaffReferralsTotal += 1;
        if (inRange) validStaffReferralsInRange += 1;

        const emailLower = String(a.staff_email || '').trim().toLowerCase();
        const staffProfId = a.staff_profile_id ? String(a.staff_profile_id) : null;
        const codeUsed = a.referral_code_used ? String(a.referral_code_used) : null;
        const key = resolveStaffKey(emailLower, staffProfId, codeUsed);
        if (key && !perfMap.has(key)) {
          perfMap.set(key, {
            staffKey: key,
            staffProfileId: staffProfId,
            staffName: String(a.staff_name || emailLower || 'Staff'),
            staffIdentifier: (staffProfId || key).slice(0, 12),
            staffEmail: emailLower,
            staffRole: String(a.staff_role || 'ad_hoc_staff'),
            branch: String(a.branch || 'Head Office'),
            referralCodeId: a.referral_code_id ? String(a.referral_code_id) : null,
            referralCode: codeUsed || 'DIRECT_STAFF',
            codeActive: true,
            totalReferrals: 0,
            todayReferrals: 0,
            weekReferrals: 0,
            monthReferrals: 0,
            rangeReferrals: 0,
            lastReferralDate: null,
          });
        }
        const entry = key ? perfMap.get(key) : undefined;
        if (entry) {
          entry.totalReferrals += 1;
          if (Number.isFinite(createdMs)) {
            if (createdMs >= todayMs) entry.todayReferrals += 1;
            if (createdMs >= weekMs) entry.weekReferrals += 1;
            if (createdMs >= monthMs) entry.monthReferrals += 1;
            if (inRange) entry.rangeReferrals += 1;
            if (!entry.lastReferralDate || createdMs > Date.parse(entry.lastReferralDate)) {
              entry.lastReferralDate = createdIso;
            }
          } else if (inRange) {
            entry.rangeReferrals += 1;
          }

          if (inRange && entry.staffRole === 'ad_hoc_staff') {
            const ymd = formatLagosYmd(createdIso) || bounds.lagosTodayYmd;
            const dailyKey = `${ymd}|${entry.staffKey}`;
            const existingDaily = adhocDailyMap.get(dailyKey) || {
              dateYmd: ymd,
              staffKey: entry.staffKey,
              staffName: entry.staffName,
              referralCode: entry.referralCode,
              branch: entry.branch,
              count: 0,
              waitlistCount: 0,
              activeCount: 0,
            };
            existingDaily.count += 1;
            if (String(a.waitlist_status || '') === 'WAITLIST') {
              existingDaily.waitlistCount += 1;
            } else {
              existingDaily.activeCount += 1;
            }
            adhocDailyMap.set(dailyKey, existingDaily);
          }
        }

        const matchesStaffFilter =
          !filterStaffKey ||
          key === filterStaffKey.toLowerCase() ||
          staffProfId === filterStaffKey ||
          (codeUsed && codeUsed.toUpperCase() === filterStaffKey.toUpperCase());
        const matchesRoleFilter =
          !filterRole || String(entry?.staffRole || a.staff_role || '').toLowerCase() === filterRole;

        if (inRange && matchesStaffFilter && matchesRoleFilter) {
          filteredAttributions.push({
            id: a.id,
            customerProfileId: a.customer_profile_id || null,
            customerName: a.customer_name,
            customerEmail: a.customer_email || null,
            customerPhone: a.customer_phone,
            customerType: a.customer_type || 'end_user',
            staffProfileId: staffProfId,
            staffName: entry?.staffName || a.staff_name || 'OFFNOT Staff',
            staffEmail: emailLower,
            staffRole: entry?.staffRole || a.staff_role || '',
            branch: entry?.branch || a.branch || 'Head Office',
            referralCodeUsed: codeUsed || entry?.referralCode || '',
            registrationSource: regSource,
            waitlistStatus: a.waitlist_status || 'WAITLIST',
            accountStatus: a.account_status || a.waitlist_status || 'WAITLIST',
            activationStatus: status,
            createdAt: a.created_at,
          });
        }
      }

      const staffPerformance = Array.from(perfMap.values())
        .filter((row) => !filterRole || row.staffRole.toLowerCase() === filterRole)
        .sort((a, b) => {
          if (b.rangeReferrals !== a.rangeReferrals) return b.rangeReferrals - a.rangeReferrals;
          if (b.totalReferrals !== a.totalReferrals) return b.totalReferrals - a.totalReferrals;
          return a.staffName.localeCompare(b.staffName);
        });

      const activeCodesCount = staffPerformance.filter((r) => r.codeActive).length;
      const activeCustomerCodesCount = customerCodeRows.filter((c) => Boolean(c.is_active)).length;
      const adhocTodayCount = staffPerformance
        .filter((r) => r.staffRole === 'ad_hoc_staff')
        .reduce((acc, r) => acc + r.todayReferrals, 0);
      const topPerformer = staffPerformance[0]?.totalReferrals ? staffPerformance[0] : null;

      // Aggregate real customer referral code attribution metrics (zero fabricated data)
      type CustPerfAcc = {
        referralCodeId: string;
        referralCode: string;
        customerProfileId: string | null;
        customerName: string;
        customerEmail: string | null;
        codeActive: boolean;
        totalReferrals: number;
        monthReferrals: number;
        rangeReferrals: number;
        lastReferralDate: string | null;
      };
      const custPerfById = new Map<string, CustPerfAcc>();
      const custPerfByCode = new Map<string, CustPerfAcc>();
      for (const cc of customerCodeRows) {
        const acc: CustPerfAcc = {
          referralCodeId: cc.id,
          referralCode: cc.referral_code,
          customerProfileId: cc.customer_profile_id || null,
          customerName: (cc.customer_name || cc.customer_email || 'OFFNOT Customer').trim(),
          customerEmail: cc.customer_email || null,
          codeActive: Boolean(cc.is_active),
          totalReferrals: 0,
          monthReferrals: 0,
          rangeReferrals: 0,
          lastReferralDate: null,
        };
        custPerfById.set(cc.id, acc);
        custPerfByCode.set(String(cc.referral_code || '').toUpperCase(), acc);
      }

      for (const a of allAttrs) {
        if (String(a.activation_status || 'ACTIVATED') === 'DUPLICATE_ATTEMPT') continue;
        if (String(a.registration_source || '') !== 'CUSTOMER_REFERRAL') continue;
        const codeId = a.customer_referral_code_id ? String(a.customer_referral_code_id) : '';
        const codeUpper = String(a.referral_code_used || '').trim().toUpperCase();
        const target =
          (codeId ? custPerfById.get(codeId) : undefined) ||
          (codeUpper ? custPerfByCode.get(codeUpper) : undefined);
        if (!target) continue;
        const createdIso = String(a.created_at || '');
        const createdMs = Date.parse(createdIso);
        const inRange =
          !Number.isFinite(createdMs)
            ? bounds.preset === 'all'
            : (rangeStartMs === null || createdMs >= rangeStartMs) &&
              (rangeEndMs === null || createdMs < rangeEndMs);
        target.totalReferrals += 1;
        if (Number.isFinite(createdMs)) {
          if (createdMs >= monthMs) target.monthReferrals += 1;
          if (inRange) target.rangeReferrals += 1;
          if (!target.lastReferralDate || createdMs > Date.parse(target.lastReferralDate)) {
            target.lastReferralDate = createdIso;
          }
        } else if (inRange) {
          target.rangeReferrals += 1;
        }
      }

      const customerReferralPerformance = Array.from(custPerfById.values()).sort((a, b) => {
        if (b.totalReferrals !== a.totalReferrals) return b.totalReferrals - a.totalReferrals;
        return a.customerName.localeCompare(b.customerName);
      });

      res.json({
        timezone: 'Africa/Lagos',
        bounds,
        referralSchemaStatus,
        summary: {
          totalRegistrations:
            validStaffReferralsTotal + validCustomerReferralsTotal + validSelfRegistrations,
          totalStaffReferrals: validStaffReferralsTotal,
          totalCustomerReferrals: validCustomerReferralsTotal,
          totalSelfRegistrations: validSelfRegistrations,
          rangeStaffReferrals: validStaffReferralsInRange,
          rangeCustomerReferrals: validCustomerReferralsInRange,
          rangeSelfRegistrations: validSelfRegistrationsInRange,
          adhocTodayCount,
          activeStaffCodesCount: activeCodesCount,
          totalStaffCodesCount: codeRows.length,
          totalCustomerCodesCount: customerCodeRows.length,
          activeCustomerCodesCount,
          topPerformer: topPerformer
            ? {
                staffName: topPerformer.staffName,
                staffRole: topPerformer.staffRole,
                referralCode: topPerformer.referralCode,
                totalReferrals: topPerformer.totalReferrals,
                rangeReferrals: topPerformer.rangeReferrals,
              }
            : null,
        },
        staffPerformance,
        customerReferralPerformance,
        adhocDailyComparison: Array.from(adhocDailyMap.values()).sort((a, b) =>
          a.dateYmd !== b.dateYmd ? b.dateYmd.localeCompare(a.dateYmd) : b.count - a.count
        ),
        drilldownAttributions: filteredAttributions,
      });
    } catch (err) {
      res.status(500).json({
        error: 'REFERRAL_PERFORMANCE_ERROR',
        message: err instanceof Error ? err.message : 'Unable to load staff referral performance.',
      });
    }
  });

  // 5. Management Only: Activate or Deactivate a Staff Referral Code (preserves history)
  app.post('/api/admin/referral-codes/toggle', async (req: Request, res: Response) => {
    try {
      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({ error: 'SUPABASE_NOT_CONFIGURED', message: 'Database unavailable.' });
        return;
      }
      let auth: Awaited<ReturnType<typeof requireManagementStaff>>;
      try {
        auth = await requireManagementStaff(req);
      } catch (err) {
        sendAuthError(res, err);
        return;
      }

      const { referralCodeId, staffEmail, isActive, reason } = (req.body ?? {}) as {
        referralCodeId?: string;
        staffEmail?: string;
        isActive?: boolean;
        reason?: string;
      };
      if (typeof isActive !== 'boolean' || (!referralCodeId && !staffEmail)) {
        res.status(400).json({
          error: 'INVALID_REQUEST',
          message: 'referralCodeId (or staffEmail) and isActive boolean are required.',
        });
        return;
      }

      const lookupPath = referralCodeId
        ? `staff_referral_codes?select=*&id=eq.${encodeURIComponent(referralCodeId)}&limit=1`
        : `staff_referral_codes?select=*&staff_email=ilike.${encodeURIComponent(String(staffEmail).trim().toLowerCase())}&limit=1`;
      const existingRes = await fetchSupabaseRest<Array<StaffReferralCodeRow>>(lookupPath);
      const existing =
        existingRes.ok && Array.isArray(existingRes.data) ? existingRes.data[0] : null;
      if (!existing) {
        res.status(404).json({ error: 'REFERRAL_CODE_NOT_FOUND', message: 'Referral code record not found.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const patchRes = await fetchSupabaseRest(
        `staff_referral_codes?id=eq.${encodeURIComponent(existing.id)}`,
        {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: {
            is_active: isActive,
            deactivated_at: isActive ? null : nowIso,
            deactivated_by: isActive ? null : auth.lookup.profile?.id || null,
            updated_at: nowIso,
          },
        }
      );
      if (!patchRes.ok) {
        res.status(500).json({
          error: 'TOGGLE_REFERRAL_FAILED',
          message: patchRes.message || 'Unable to update referral code status.',
        });
        return;
      }

      await fetchSupabaseRest('audit_logs', {
        method: 'POST',
        prefer: 'return=minimal',
        body: {
          id: `aud_ref_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          action: isActive ? 'ACTIVATE_STAFF_REFERRAL_CODE' : 'DEACTIVATE_STAFF_REFERRAL_CODE',
          actor_uid: auth.lookup.profile?.id || auth.caller.uid,
          actor_email: auth.caller.email,
          actor_role: auth.role,
          target_type: 'staff_referral_codes',
          target_id: existing.id,
          details: `${isActive ? 'Activated' : 'Deactivated'} referral code ${existing.referral_code} (${existing.staff_email}).`,
          reason: (reason || '').trim().slice(0, 300),
        },
      }).catch(() => undefined);

      res.json({ ok: true, id: existing.id, referralCode: existing.referral_code, isActive });
    } catch (err) {
      res.status(500).json({
        error: 'TOGGLE_REFERRAL_ERROR',
        message: err instanceof Error ? err.message : 'Unable to toggle referral code.',
      });
    }
  });

  // 5B. Super Admin Only: Safely Shorten an Existing Staff or Customer Referral Code to 5 Characters
  // Preserves row ID (so customer_registration_attributions FKs remain intact) and logs old -> new mapping in audit_logs for backward compatibility.
  app.post('/api/admin/referral-codes/shorten', async (req: Request, res: Response) => {
    try {
      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({ error: 'SUPABASE_NOT_CONFIGURED', message: 'Database unavailable.' });
        return;
      }
      let auth: Awaited<ReturnType<typeof requireSuperAdmin>>;
      try {
        auth = await requireSuperAdmin(req);
      } catch (err) {
        sendAuthError(res, err);
        return;
      }

      const body = (req.body ?? {}) as {
        ownerType?: unknown;
        referralCodeId?: unknown;
        staffEmail?: unknown;
        preferredCode?: unknown;
        reason?: unknown;
      };

      const ownerTypeRaw =
        typeof body.ownerType === 'string' ? body.ownerType.trim().toLowerCase() : 'staff';
      if (ownerTypeRaw !== 'staff' && ownerTypeRaw !== 'customer') {
        res.status(400).json({
          error: 'INVALID_OWNER_TYPE',
          message: 'ownerType must be either "staff" or "customer".',
        });
        return;
      }
      const ownerType: 'staff' | 'customer' = ownerTypeRaw;
      const tableName = ownerType === 'customer' ? 'customer_referral_codes' : 'staff_referral_codes';

      const referralCodeId =
        typeof body.referralCodeId === 'string' ? body.referralCodeId.trim() : '';
      const staffEmail =
        typeof body.staffEmail === 'string'
          ? body.staffEmail.trim().toLowerCase().replace(/[(),*"\\]/g, '')
          : '';
      const preferredCodeRaw =
        typeof body.preferredCode === 'string' ? normalizeReferralCodeInput(body.preferredCode) : '';
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : '';

      if (preferredCodeRaw && !SHORT_REFERRAL_CODE_REGEX.test(preferredCodeRaw)) {
        res.status(400).json({
          error: 'INVALID_SHORT_CODE',
          message:
            'Preferred code must be exactly 5 uppercase letters or numbers with no dashes and no ambiguous characters (0, O, 1, I).',
        });
        return;
      }

      if (!referralCodeId && !(ownerType === 'staff' && staffEmail)) {
        res.status(400).json({
          error: 'INVALID_REQUEST',
          message:
            ownerType === 'customer'
              ? 'referralCodeId is required to shorten a customer referral code.'
              : 'referralCodeId or staffEmail is required to shorten a staff referral code.',
        });
        return;
      }

      const lookupPath = referralCodeId
        ? `${tableName}?select=*&id=eq.${encodeURIComponent(referralCodeId)}&limit=1`
        : `${tableName}?select=*&staff_email=ilike.${encodeURIComponent(staffEmail)}&limit=1`;

      const existingRes = await fetchSupabaseRest<
        Array<StaffReferralCodeRow & CustomerReferralCodeRow>
      >(lookupPath);
      if (!existingRes.ok) {
        res.status(500).json({
          error: 'REFERRAL_LOOKUP_FAILED',
          message: existingRes.message || 'Unable to look up referral code record.',
        });
        return;
      }
      const existing = Array.isArray(existingRes.data) ? existingRes.data[0] : null;
      if (!existing) {
        res.status(404).json({
          error: 'REFERRAL_CODE_NOT_FOUND',
          message: 'Referral code record not found.',
        });
        return;
      }

      const previousCode = normalizeReferralCodeInput(existing.referral_code);
      const baseOrigin = getCanonicalUrl(req);

      // Idempotent guard: if already a valid 5-char code and no explicit preferredCode requested, keep it unchanged
      if (!preferredCodeRaw && SHORT_REFERRAL_CODE_REGEX.test(previousCode)) {
        res.json({
          ok: true,
          alreadyShort: true,
          id: existing.id,
          ownerType,
          previousCode,
          referralCode: previousCode,
          shareUrl: `${baseOrigin}/?ref=${encodeURIComponent(previousCode)}`,
        });
        return;
      }

      // If Super Admin explicitly supplied the same code already assigned, return idempotently
      if (preferredCodeRaw && preferredCodeRaw === previousCode) {
        res.json({
          ok: true,
          alreadyShort: true,
          id: existing.id,
          ownerType,
          previousCode,
          referralCode: previousCode,
          shareUrl: `${baseOrigin}/?ref=${encodeURIComponent(previousCode)}`,
        });
        return;
      }

      let nextCode = '';
      if (preferredCodeRaw) {
        if (await isReferralCodeTaken(preferredCodeRaw)) {
          res.status(409).json({
            error: 'REFERRAL_CODE_TAKEN',
            message: `Referral code ${preferredCodeRaw} is already assigned to another staff or customer account.`,
          });
          return;
        }
        nextCode = preferredCodeRaw;
      } else {
        // Prefer the legacy code's own trailing 5-char segment (e.g., OFF-SUP-87YC3 -> 87YC3) if valid & free
        const parts = previousCode.split('-');
        const legacySuffix = parts.length >= 2 ? parts[parts.length - 1] : '';
        if (
          SHORT_REFERRAL_CODE_REGEX.test(legacySuffix) &&
          !(await isReferralCodeTaken(legacySuffix))
        ) {
          nextCode = legacySuffix;
        } else {
          for (let attempt = 0; attempt < 15; attempt++) {
            const candidate = generateShortReferralCode(5);
            if (!(await isReferralCodeTaken(candidate))) {
              nextCode = candidate;
              break;
            }
          }
        }
      }

      if (!nextCode) {
        res.status(500).json({
          error: 'SHORT_CODE_GENERATION_FAILED',
          message: 'Unable to generate a unique 5-character referral code. Please try again.',
        });
        return;
      }

      const nowIso = new Date().toISOString();
      let updatedCode = nextCode;
      let patchOk = false;
      let lastPatchError = '';

      for (let retry = 0; retry < (preferredCodeRaw ? 1 : 5); retry++) {
        const patchRes = await fetchSupabaseRest<Array<{ id: string; referral_code: string }>>(
          `${tableName}?id=eq.${encodeURIComponent(existing.id)}&select=id,referral_code`,
          {
            method: 'PATCH',
            prefer: 'return=representation',
            body: {
              referral_code: updatedCode,
              updated_at: nowIso,
            },
          }
        );
        if (patchRes.ok) {
          patchOk = true;
          if (Array.isArray(patchRes.data) && patchRes.data[0]?.referral_code) {
            updatedCode = patchRes.data[0].referral_code;
          }
          break;
        }
        if (patchRes.status === 409 && !preferredCodeRaw) {
          // Concurrent collision: pick a fresh random 5-char code
          let fresh = '';
          for (let attempt = 0; attempt < 15; attempt++) {
            const candidate = generateShortReferralCode(5);
            if (!(await isReferralCodeTaken(candidate))) {
              fresh = candidate;
              break;
            }
          }
          if (fresh) {
            updatedCode = fresh;
            continue;
          }
        }
        lastPatchError = patchRes.message || 'Unable to update referral code.';
        if (patchRes.status === 409) {
          res.status(409).json({
            error: 'REFERRAL_CODE_TAKEN',
            message: `Referral code ${updatedCode} is already in use. Please try again.`,
          });
          return;
        }
        break;
      }

      if (!patchOk) {
        res.status(500).json({
          error: 'SHORTEN_REFERRAL_FAILED',
          message: lastPatchError || 'Unable to shorten referral code.',
        });
        return;
      }

      const ownerEmail =
        ownerType === 'customer'
          ? String(existing.customer_email || '')
          : String(existing.staff_email || '');
      await fetchSupabaseRest('audit_logs', {
        method: 'POST',
        prefer: 'return=minimal',
        body: {
          id: `aud_ref_short_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          action: 'SHORTEN_REFERRAL_CODE',
          actor_uid: auth.lookup.profile?.id || auth.caller.uid,
          actor_email: auth.caller.email,
          actor_role: auth.role,
          target_type: tableName,
          target_id: existing.id,
          details: `Shortened ${ownerType} referral code ${previousCode} -> ${updatedCode} (${ownerEmail || existing.id}).`,
          reason: reason || 'Super Admin shortened legacy referral code to 5 characters',
        },
      }).catch(() => undefined);

      res.json({
        ok: true,
        alreadyShort: false,
        id: existing.id,
        ownerType,
        previousCode,
        referralCode: updatedCode,
        shareUrl: `${baseOrigin}/?ref=${encodeURIComponent(updatedCode)}`,
      });
    } catch (err) {
      res.status(500).json({
        error: 'SHORTEN_REFERRAL_ERROR',
        message: err instanceof Error ? err.message : 'Unable to shorten referral code.',
      });
    }
  });

  // 6. Product Change Requests: List (Sales Rep sees own; Management sees all)
  app.get('/api/staff/product-change-requests', async (req: Request, res: Response) => {
    try {
      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({ error: 'SUPABASE_NOT_CONFIGURED', message: 'Database unavailable.' });
        return;
      }
      let auth: Awaited<ReturnType<typeof requireActiveStaff>>;
      try {
        auth = await requireActiveStaff(req);
      } catch (err) {
        sendAuthError(res, err);
        return;
      }

      const isMgmt = isManagementStaffRole(auth.role);
      if (!isMgmt && !isSalesRole(auth.role)) {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Only Sales Representatives and Management can view product change requests.',
        });
        return;
      }

      const statusParam = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';
      const validStatus =
        statusParam === 'PENDING' || statusParam === 'APPROVED' || statusParam === 'REJECTED'
          ? statusParam
          : '';

      const emailLower = (auth.lookup.adminUser?.email || auth.caller.email || '').trim().toLowerCase();
      const filters: string[] = [];
      if (!isMgmt) {
        filters.push(`requested_by_email=ilike.${encodeURIComponent(emailLower)}`);
      }
      if (validStatus) {
        filters.push(`status=eq.${encodeURIComponent(validStatus)}`);
      }
      const filterStr = filters.length > 0 ? `&${filters.join('&')}` : '';

      const listRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(
        `product_change_requests?select=*${filterStr}&order=created_at.desc&limit=500`
      );
      if (!listRes.ok && (listRes.code === 'PGRST205' || listRes.status === 404)) {
        res.json({ requests: [], pendingCount: 0, migrationRequired: true });
        return;
      }
      if (!listRes.ok) {
        res.status(500).json({
          error: 'FETCH_REQUESTS_FAILED',
          message: listRes.message || 'Unable to load product change requests.',
        });
        return;
      }

      const requests = (listRes.data || []).map((r) => {
        const orig =
          r.original_snapshot && typeof r.original_snapshot === 'object'
            ? (r.original_snapshot as Record<string, unknown>)
            : {};
        const prop =
          r.proposed_changes && typeof r.proposed_changes === 'object'
            ? (r.proposed_changes as Record<string, unknown>)
            : {};
        const diffs: ProductChangeDiffItem[] = Object.keys(prop).map((field) => ({
          field,
          label: PRODUCT_FIELD_LABELS[field] || field,
          before: orig[field],
          after: prop[field],
        }));
        return {
          id: String(r.id),
          productId: r.product_id ? String(r.product_id) : null,
          productName: String(r.product_name || orig.name || ''),
          productModel: r.product_model ? String(r.product_model) : String(orig.model || ''),
          requestedByProfileId: r.requested_by_profile_id ? String(r.requested_by_profile_id) : null,
          requestedByEmail: String(r.requested_by_email || ''),
          requestedByName: String(r.requested_by_name || ''),
          requestedByRole: String(r.requested_by_role || 'sales_rep'),
          reason: String(r.reason || ''),
          originalSnapshot: orig,
          proposedChanges: prop,
          diffs,
          baseUpdatedAt: r.base_updated_at ? String(r.base_updated_at) : null,
          status: String(r.status || 'PENDING') as 'PENDING' | 'APPROVED' | 'REJECTED',
          reviewedByProfileId: r.reviewed_by_profile_id ? String(r.reviewed_by_profile_id) : null,
          reviewedByEmail: r.reviewed_by_email ? String(r.reviewed_by_email) : null,
          reviewedByName: r.reviewed_by_name ? String(r.reviewed_by_name) : null,
          reviewedByRole: r.reviewed_by_role ? String(r.reviewed_by_role) : null,
          rejectionReason: r.rejection_reason ? String(r.rejection_reason) : null,
          reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
          createdAt: r.created_at ? String(r.created_at) : undefined,
          updatedAt: r.updated_at ? String(r.updated_at) : undefined,
        };
      });

      const pendingCount = requests.filter((x) => x.status === 'PENDING').length;
      res.json({ requests, pendingCount, migrationRequired: false });
    } catch (err) {
      res.status(500).json({
        error: 'PRODUCT_CHANGE_REQUESTS_ERROR',
        message: err instanceof Error ? err.message : 'Unable to fetch product change requests.',
      });
    }
  });

  // 7. Submit Product Update Proposal (Sales Rep / Sales Staff)
  app.post('/api/staff/product-change-requests', async (req: Request, res: Response) => {
    try {
      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({ error: 'SUPABASE_NOT_CONFIGURED', message: 'Database unavailable.' });
        return;
      }
      let auth: Awaited<ReturnType<typeof requireActiveStaff>>;
      try {
        auth = await requireActiveStaff(req);
      } catch (err) {
        sendAuthError(res, err);
        return;
      }

      if (!isSalesRole(auth.role) && !isManagementStaffRole(auth.role)) {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Only Sales Representatives or Management can submit product change requests.',
        });
        return;
      }

      const { productId, reason, proposed } = (req.body ?? {}) as {
        productId?: string;
        reason?: string;
        proposed?: Record<string, unknown>;
      };
      const cleanProductId = typeof productId === 'string' ? productId.trim() : '';
      const cleanReason = typeof reason === 'string' ? reason.trim().slice(0, 1000) : '';
      if (!cleanProductId) {
        res.status(400).json({ error: 'INVALID_PRODUCT', message: 'Product ID is required.' });
        return;
      }
      if (cleanReason.length < 3) {
        res.status(400).json({
          error: 'REASON_REQUIRED',
          message: 'Please provide a clear reason for this product or price update proposal.',
        });
        return;
      }
      if (!proposed || typeof proposed !== 'object') {
        res.status(400).json({ error: 'INVALID_PROPOSAL', message: 'Proposed changes payload is required.' });
        return;
      }

      const prodRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(
        `products?select=*,inventory(stock_quantity,low_stock_threshold)&id=eq.${encodeURIComponent(cleanProductId)}&limit=1`
      );
      const prodRow = prodRes.ok && Array.isArray(prodRes.data) ? prodRes.data[0] : null;
      if (!prodRow) {
        res.status(404).json({
          error: 'PRODUCT_NOT_FOUND',
          message: 'This product was not found in the live catalog.',
        });
        return;
      }

      const invRaw = prodRow.inventory;
      const invObj = Array.isArray(invRaw)
        ? (invRaw[0] as Record<string, unknown> | undefined)
        : (invRaw as Record<string, unknown> | null | undefined);

      const { originalSnapshot, proposedChanges, diffs } = computeProductDiff(
        {
          name: String(prodRow.name || ''),
          model: String(prodRow.model || ''),
          category: String(prodRow.category || 'Hybrid Inverters'),
          description: String(prodRow.description || ''),
          specs: String(prodRow.specs || ''),
          priceNgn: Number(prodRow.price_ngn) || 0,
          installerPriceNgn:
            prodRow.installer_price_ngn !== null && prodRow.installer_price_ngn !== undefined
              ? Number(prodRow.installer_price_ngn)
              : undefined,
          stock: invObj ? Number(invObj.stock_quantity) || 0 : Number(prodRow.stock) || 0,
          lowStockThreshold: invObj ? Number(invObj.low_stock_threshold) || 3 : 3,
          warranty: prodRow.warranty ? String(prodRow.warranty) : '',
          allowInstalment: prodRow.allow_instalment !== false,
          requiresInstallation: Boolean(prodRow.requires_installation),
          isBestSeller: Boolean(prodRow.is_best_seller),
          isPublished: prodRow.is_published !== false,
          imageUrl: prodRow.image_url ? String(prodRow.image_url) : '',
          galleryImages: Array.isArray(prodRow.gallery_images)
            ? (prodRow.gallery_images as string[])
            : [],
        },
        proposed
      );

      if (diffs.length === 0) {
        res.status(400).json({
          error: 'NO_CHANGES_DETECTED',
          message: 'No field differences were detected against the current live product.',
        });
        return;
      }

      const requesterEmail = (auth.lookup.adminUser?.email || auth.caller.email || '').trim().toLowerCase();
      const requesterName = (
        auth.lookup.adminUser?.display_name ||
        auth.lookup.profile?.display_name ||
        auth.caller.displayName ||
        requesterEmail.split('@')[0]
      ).trim();
      const requestId = `pcr_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

      const insertRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(
        'product_change_requests?select=*',
        {
          method: 'POST',
          prefer: 'return=representation',
          body: {
            id: requestId,
            product_id: cleanProductId,
            product_name: String(prodRow.name || ''),
            product_model: String(prodRow.model || ''),
            requested_by_profile_id: auth.lookup.profile?.id || null,
            requested_by_email: requesterEmail,
            requested_by_name: requesterName,
            requested_by_role: auth.role,
            reason: cleanReason,
            original_snapshot: originalSnapshot,
            proposed_changes: proposedChanges,
            base_updated_at: prodRow.updated_at ? String(prodRow.updated_at) : null,
            status: 'PENDING',
          },
        }
      );

      if (!insertRes.ok) {
        res.status(insertRes.code === 'PGRST205' ? 503 : 500).json({
          error: insertRes.code || 'CHANGE_REQUEST_SAVE_FAILED',
          message:
            insertRes.code === 'PGRST205'
              ? 'Product change request table is not provisioned yet. Please run the additive SQL migration.'
              : insertRes.message || 'Unable to submit product change request.',
        });
        return;
      }

      // Notify management staff in-app + write audit log
      const mgmtRes = await fetchSupabaseRest<
        Array<{ profile_id?: string | null; email: string }>
      >(
        `admin_users?select=profile_id,email&active=eq.true&role=in.(super_admin,ceo,managing_director,manager)&limit=30`
      ).catch(() => ({ ok: false, data: null }));

      const mgmtTargets = mgmtRes.ok && Array.isArray(mgmtRes.data) ? mgmtRes.data : [];
      const diffSummary = diffs.map((d) => `${d.label}`).join(', ');
      await Promise.allSettled([
        fetchSupabaseRest('audit_logs', {
          method: 'POST',
          prefer: 'return=minimal',
          body: {
            id: `aud_pcr_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
            action: 'SUBMIT_PRODUCT_CHANGE_REQUEST',
            actor_uid: auth.lookup.profile?.id || auth.caller.uid,
            actor_email: requesterEmail,
            actor_role: auth.role,
            target_type: 'product_change_requests',
            target_id: requestId,
            details: `${requesterName} proposed updates to ${prodRow.name}: ${diffSummary}`,
            reason: cleanReason,
          },
        }),
        ...mgmtTargets
          .filter((m) => Boolean(m.profile_id))
          .map((m, idx) =>
            fetchSupabaseRest('notifications', {
              method: 'POST',
              prefer: 'return=minimal',
              body: {
                id: `notif_pcr_${Date.now()}_${idx}_${crypto.randomBytes(2).toString('hex')}`,
                user_id: m.profile_id,
                recipient_email: m.email,
                type: 'PRODUCT_CHANGE_REQUEST_PENDING',
                title: `Product Approval Needed: ${prodRow.name}`,
                message: `${requesterName} (${auth.role}) requested approval to update ${diffSummary}. Reason: ${cleanReason}`,
                channel: 'in_app',
                status: 'LOGGED',
              },
            })
          ),
      ]);

      res.status(201).json({
        ok: true,
        request: {
          id: requestId,
          productId: cleanProductId,
          productName: String(prodRow.name || ''),
          status: 'PENDING',
          diffs,
          proposedChanges,
        },
      });
    } catch (err) {
      res.status(500).json({
        error: 'SUBMIT_CHANGE_REQUEST_ERROR',
        message: err instanceof Error ? err.message : 'Unable to submit product change request.',
      });
    }
  });

  const TERMINAL_ORDER_STATUSES = new Set(['COMPLETED', 'CANCELLED', 'REJECTED', 'REFUNDED']);

  async function queryCatalogOrderImpact(
    targetType: 'product' | 'package',
    targetId: string
  ): Promise<{
    totalOrders: number;
    activeOrders: number;
    activeInstalmentOrders: number;
    sampleOrderNumbers: string[];
  }> {
    const cleanId = targetId.trim();
    if (!cleanId) {
      return { totalOrders: 0, activeOrders: 0, activeInstalmentOrders: 0, sampleOrderNumbers: [] };
    }

    type ImpactOrderRow = {
      id: string;
      order_number?: string;
      order_status?: string;
      payment_plan?: string;
      payment_status?: string;
      outstanding_balance_ngn?: number;
    };

    let orderRows: ImpactOrderRow[] = [];
    if (targetType === 'product') {
      const itemsRes = await fetchSupabaseRest<Array<{ order_id?: string | null }>>(
        `order_items?select=order_id&product_id=eq.${encodeURIComponent(cleanId)}&limit=1000`
      );
      const uniqueOrderIds = Array.from(
        new Set(
          (itemsRes.ok && Array.isArray(itemsRes.data) ? itemsRes.data : [])
            .map((r) => String(r.order_id || '').trim())
            .filter(Boolean)
        )
      );
      if (uniqueOrderIds.length > 0) {
        // Chunk IN query to stay well under URL length limits
        const seen = new Set<string>();
        for (let i = 0; i < uniqueOrderIds.length; i += 80) {
          const chunk = uniqueOrderIds.slice(i, i + 80);
          const idsCsv = chunk.map((id) => `"${id.replace(/"/g, '')}"`).join(',');
          const ordRes = await fetchSupabaseRest<ImpactOrderRow[]>(
            `orders?select=id,order_number,order_status,payment_plan,payment_status,outstanding_balance_ngn&id=in.(${encodeURIComponent(
              idsCsv
            )})`
          );
          if (ordRes.ok && Array.isArray(ordRes.data)) {
            for (const row of ordRes.data) {
              if (row?.id && !seen.has(row.id)) {
                seen.add(row.id);
                orderRows.push(row);
              }
            }
          }
        }
      }
    } else {
      const ordRes = await fetchSupabaseRest<ImpactOrderRow[]>(
        `orders?select=id,order_number,order_status,payment_plan,payment_status,outstanding_balance_ngn&package_id=eq.${encodeURIComponent(
          cleanId
        )}&limit=1000`
      );
      orderRows = ordRes.ok && Array.isArray(ordRes.data) ? ordRes.data : [];
    }

    const active = orderRows.filter(
      (r) => !TERMINAL_ORDER_STATUSES.has(String(r.order_status || '').toUpperCase())
    );
    const activeInstalment = active.filter(
      (r) =>
        String(r.payment_plan || '').toLowerCase() === 'instalment' ||
        String(r.order_status || '').toUpperCase() === 'IN_INSTALMENT' ||
        Number(r.outstanding_balance_ngn || 0) > 0
    );

    return {
      totalOrders: orderRows.length,
      activeOrders: active.length,
      activeInstalmentOrders: activeInstalment.length,
      sampleOrderNumbers: active
        .map((r) => String(r.order_number || r.id))
        .filter(Boolean)
        .slice(0, 5),
    };
  }

  // 7b. Active Staff: Check Active / Instalment Order Impact Before Archiving, Zeroing Stock, or Deleting
  app.get('/api/admin/catalog-impact', async (req: Request, res: Response) => {
    try {
      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({ error: 'SUPABASE_NOT_CONFIGURED', message: 'Database unavailable.' });
        return;
      }
      let caller: Awaited<ReturnType<typeof verifyCallerFromRequest>>;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (err) {
        sendAuthError(res, err);
        return;
      }
      const idToken = (req.headers.authorization || '').slice(7).trim();
      const lookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken);
      if (!lookup.adminUser?.active || lookup.profile?.disabled === true) {
        res.status(403).json({ error: 'FORBIDDEN', message: 'Active staff account required.' });
        return;
      }

      const rawType = String(req.query.type || '').trim().toLowerCase();
      const targetId = String(req.query.id || '').trim();
      if ((rawType !== 'product' && rawType !== 'package') || !targetId) {
        res.status(400).json({
          error: 'INVALID_PARAMS',
          message: 'Query parameters "type" (product|package) and "id" are required.',
        });
        return;
      }

      const impact = await queryCatalogOrderImpact(rawType, targetId);
      res.json({ ok: true, type: rawType, id: targetId, ...impact });
    } catch (err) {
      res.status(500).json({
        error: 'CATALOG_IMPACT_ERROR',
        message: err instanceof Error ? err.message : 'Unable to check affected orders.',
      });
    }
  });

  // 8. Management Only: Approve or Reject Product Change Request (concurrency & image-preserving)
  app.post('/api/admin/product-change-requests/:id/decision', async (req: Request, res: Response) => {
    try {
      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({ error: 'SUPABASE_NOT_CONFIGURED', message: 'Database unavailable.' });
        return;
      }
      let auth: Awaited<ReturnType<typeof requireManagementStaff>>;
      try {
        auth = await requireManagementStaff(req);
      } catch (err) {
        sendAuthError(res, err);
        return;
      }

      const requestId = String(req.params.id || '').trim();
      const { decision, rejectionReason, confirmActiveOrderImpact } = (req.body ?? {}) as {
        decision?: 'APPROVED' | 'REJECTED';
        rejectionReason?: string;
        confirmActiveOrderImpact?: boolean;
      };
      if (!requestId || (decision !== 'APPROVED' && decision !== 'REJECTED')) {
        res.status(400).json({
          error: 'INVALID_DECISION',
          message: 'A valid decision ("APPROVED" or "REJECTED") is required.',
        });
        return;
      }

      const cleanRejectionReason =
        typeof rejectionReason === 'string' ? rejectionReason.trim().slice(0, 1000) : '';
      if (decision === 'REJECTED' && cleanRejectionReason.length < 3) {
        res.status(400).json({
          error: 'REJECTION_REASON_REQUIRED',
          message: 'Please provide a rejection reason when declining a product change request.',
        });
        return;
      }

      const reqLookup = await fetchSupabaseRest<Array<Record<string, unknown>>>(
        `product_change_requests?select=*&id=eq.${encodeURIComponent(requestId)}&limit=1`
      );
      const changeReq =
        reqLookup.ok && Array.isArray(reqLookup.data) ? reqLookup.data[0] : null;
      if (!changeReq) {
        res.status(404).json({ error: 'REQUEST_NOT_FOUND', message: 'Change request not found.' });
        return;
      }
      if (changeReq.status !== 'PENDING') {
        res.status(409).json({
          error: 'ALREADY_REVIEWED',
          message: `This change request has already been ${String(changeReq.status).toLowerCase()}.`,
        });
        return;
      }

      const reviewerEmail = (auth.lookup.adminUser?.email || auth.caller.email || '').trim().toLowerCase();
      const reviewerName = (
        auth.lookup.adminUser?.display_name ||
        auth.lookup.profile?.display_name ||
        auth.caller.displayName ||
        reviewerEmail.split('@')[0]
      ).trim();
      const nowIso = new Date().toISOString();

      if (decision === 'REJECTED') {
        const rejRes = await fetchSupabaseRest(
          `product_change_requests?id=eq.${encodeURIComponent(requestId)}&status=eq.PENDING`,
          {
            method: 'PATCH',
            prefer: 'return=minimal',
            body: {
              status: 'REJECTED',
              rejection_reason: cleanRejectionReason,
              reviewed_by_profile_id: auth.lookup.profile?.id || null,
              reviewed_by_email: reviewerEmail,
              reviewed_by_name: reviewerName,
              reviewed_by_role: auth.role,
              reviewed_at: nowIso,
              updated_at: nowIso,
            },
          }
        );
        if (!rejRes.ok) {
          res.status(500).json({
            error: 'REJECT_FAILED',
            message: rejRes.message || 'Unable to reject product change request.',
          });
          return;
        }

        await Promise.allSettled([
          fetchSupabaseRest('audit_logs', {
            method: 'POST',
            prefer: 'return=minimal',
            body: {
              id: `aud_pcr_rej_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
              action: 'REJECT_PRODUCT_CHANGE_REQUEST',
              actor_uid: auth.lookup.profile?.id || auth.caller.uid,
              actor_email: reviewerEmail,
              actor_role: auth.role,
              target_type: 'product_change_requests',
              target_id: requestId,
              details: `Rejected change request on ${changeReq.product_name} from ${changeReq.requested_by_name}.`,
              reason: cleanRejectionReason,
            },
          }),
          changeReq.requested_by_profile_id
            ? fetchSupabaseRest('notifications', {
                method: 'POST',
                prefer: 'return=minimal',
                body: {
                  id: `notif_pcr_rej_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
                  user_id: changeReq.requested_by_profile_id,
                  recipient_email: changeReq.requested_by_email,
                  type: 'PRODUCT_CHANGE_REQUEST_REJECTED',
                  title: `Product Proposal Declined: ${changeReq.product_name}`,
                  message: `Your change request for ${changeReq.product_name} was declined by ${reviewerName}. Reason: ${cleanRejectionReason}`,
                  channel: 'in_app',
                  status: 'LOGGED',
                },
              })
            : Promise.resolve(),
        ]);

        res.json({ ok: true, id: requestId, status: 'REJECTED', rejectionReason: cleanRejectionReason });
        return;
      }

      // APPROVED flow: optimistic concurrency check against live product updated_at
      const productId = changeReq.product_id ? String(changeReq.product_id).trim() : '';
      if (!productId) {
        res.status(404).json({
          error: 'PRODUCT_NOT_FOUND',
          message:
            'Target product no longer exists in the catalog. Please reject this historical request to close it.',
        });
        return;
      }
      const liveProdRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(
        `products?select=*&id=eq.${encodeURIComponent(productId)}&limit=1`
      );
      const liveProd =
        liveProdRes.ok && Array.isArray(liveProdRes.data) ? liveProdRes.data[0] : null;
      if (!liveProd) {
        res.status(404).json({
          error: 'PRODUCT_NOT_FOUND',
          message:
            'Target product no longer exists in the catalog. Please reject this historical request to close it.',
        });
        return;
      }

      const baseUpdatedAt = changeReq.base_updated_at ? Date.parse(String(changeReq.base_updated_at)) : null;
      const liveUpdatedAt = liveProd.updated_at ? Date.parse(String(liveProd.updated_at)) : null;
      if (
        baseUpdatedAt !== null &&
        liveUpdatedAt !== null &&
        Number.isFinite(baseUpdatedAt) &&
        Number.isFinite(liveUpdatedAt) &&
        liveUpdatedAt > baseUpdatedAt + 1000
      ) {
        res.status(409).json({
          error: 'STALE_CHANGE_REQUEST',
          message:
            'This product was updated directly by management after the Sales Rep submitted this proposal. Reject this stale proposal or ask the Sales Rep to resubmit against the latest product values.',
        });
        return;
      }

      const proposed =
        changeReq.proposed_changes && typeof changeReq.proposed_changes === 'object'
          ? (changeReq.proposed_changes as Record<string, unknown>)
          : {};

      // Build partial patch preserving existing product images unless explicitly proposed
      const prodPatch: Record<string, unknown> = { updated_at: nowIso };
      if (typeof proposed.name === 'string' && proposed.name.trim()) prodPatch.name = proposed.name.trim();
      if (typeof proposed.model === 'string' && proposed.model.trim()) prodPatch.model = proposed.model.trim();
      if (typeof proposed.category === 'string' && proposed.category.trim()) {
        prodPatch.category = proposed.category.trim();
      }
      if (typeof proposed.description === 'string') prodPatch.description = proposed.description;
      if (typeof proposed.specs === 'string') prodPatch.specs = proposed.specs;
      if (typeof proposed.priceNgn === 'number' && Number.isFinite(proposed.priceNgn)) {
        prodPatch.price_ngn = Math.max(0, Math.round(proposed.priceNgn));
      }
      if (typeof proposed.installerPriceNgn === 'number' && Number.isFinite(proposed.installerPriceNgn)) {
        prodPatch.installer_price_ngn = Math.max(0, Math.round(proposed.installerPriceNgn));
      }
      if (typeof proposed.warranty === 'string') prodPatch.warranty = proposed.warranty;
      if (typeof proposed.allowInstalment === 'boolean') {
        prodPatch.allow_instalment = proposed.allowInstalment;
      }
      if (typeof proposed.requiresInstallation === 'boolean') {
        prodPatch.requires_installation = proposed.requiresInstallation;
      }
      if (typeof proposed.isBestSeller === 'boolean') prodPatch.is_best_seller = proposed.isBestSeller;
      if (typeof proposed.isPublished === 'boolean') prodPatch.is_published = proposed.isPublished;
      if (typeof proposed.imageUrl === 'string' && proposed.imageUrl.trim()) {
        prodPatch.image_url = proposed.imageUrl.trim();
      }
      if (Array.isArray(proposed.galleryImages)) {
        prodPatch.gallery_images = proposed.galleryImages;
      }

      const isUnpublishing = proposed.isPublished === false && liveProd.is_published !== false;
      const isSettingZeroStock =
        typeof proposed.stock === 'number' &&
        Number.isFinite(proposed.stock) &&
        Math.round(proposed.stock) <= 0;
      if ((isUnpublishing || isSettingZeroStock) && confirmActiveOrderImpact !== true) {
        const impact = await queryCatalogOrderImpact('product', productId);
        if (impact.activeOrders > 0 || impact.activeInstalmentOrders > 0) {
          res.status(409).json({
            error: 'ACTIVE_ORDERS_CONFIRMATION_REQUIRED',
            requiresConfirmation: true,
            actionSummary:
              isUnpublishing && isSettingZeroStock
                ? 'unpublish this product and set its stock to 0'
                : isUnpublishing
                  ? 'unpublish (archive) this product'
                  : 'set this product stock to 0',
            ...impact,
            message: `This change affects ${impact.activeOrders} active order(s) (${impact.activeInstalmentOrders} unpaid/in-progress instalment order(s)). Existing locked prices remain safe, please confirm before applying.`,
          });
          return;
        }
      }

      if (Object.keys(prodPatch).length > 1) {
        let patchProdRes = await fetchSupabaseRest(
          `products?id=eq.${encodeURIComponent(productId)}`,
          {
            method: 'PATCH',
            prefer: 'return=minimal',
            body: prodPatch,
          }
        );
        if (!patchProdRes.ok && isSchemaCacheMissingColumnError(patchProdRes)) {
          delete prodPatch.gallery_images;
          delete prodPatch.requires_installation;
          patchProdRes = await fetchSupabaseRest(
            `products?id=eq.${encodeURIComponent(productId)}`,
            {
              method: 'PATCH',
              prefer: 'return=minimal',
              body: prodPatch,
            }
          );
        }
        if (!patchProdRes.ok) {
          res.status(500).json({
            error: 'PRODUCT_APPLY_FAILED',
            message: patchProdRes.message || 'Unable to apply approved product updates.',
          });
          return;
        }
      }

      if (
        (typeof proposed.stock === 'number' && Number.isFinite(proposed.stock)) ||
        (typeof proposed.lowStockThreshold === 'number' && Number.isFinite(proposed.lowStockThreshold))
      ) {
        const invBody: Record<string, unknown> = { product_id: productId, updated_at: nowIso };
        if (typeof proposed.stock === 'number' && Number.isFinite(proposed.stock)) {
          invBody.stock_quantity = Math.max(0, Math.round(proposed.stock));
        }
        if (
          typeof proposed.lowStockThreshold === 'number' &&
          Number.isFinite(proposed.lowStockThreshold)
        ) {
          invBody.low_stock_threshold = Math.max(0, Math.round(proposed.lowStockThreshold));
        }
        const invRes = await fetchSupabaseRest('inventory?on_conflict=product_id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=minimal',
          body: invBody,
        });
        if (!invRes.ok) {
          res.status(500).json({
            error: 'INVENTORY_APPLY_FAILED',
            message: invRes.message || 'Updated product details, but failed to update inventory stock.',
          });
          return;
        }
      }

      const appRes = await fetchSupabaseRest(
        `product_change_requests?id=eq.${encodeURIComponent(requestId)}&status=eq.PENDING`,
        {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: {
            status: 'APPROVED',
            reviewed_by_profile_id: auth.lookup.profile?.id || null,
            reviewed_by_email: reviewerEmail,
            reviewed_by_name: reviewerName,
            reviewed_by_role: auth.role,
            reviewed_at: nowIso,
            updated_at: nowIso,
          },
        }
      );
      if (!appRes.ok) {
        res.status(500).json({
          error: 'APPROVE_STATUS_FAILED',
          message: appRes.message || 'Applied changes, but failed to update approval record.',
        });
        return;
      }

      await Promise.allSettled([
        fetchSupabaseRest('audit_logs', {
          method: 'POST',
          prefer: 'return=minimal',
          body: {
            id: `aud_pcr_app_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
            action: 'APPROVE_PRODUCT_CHANGE_REQUEST',
            actor_uid: auth.lookup.profile?.id || auth.caller.uid,
            actor_email: reviewerEmail,
            actor_role: auth.role,
            target_type: 'products',
            target_id: productId,
            details: `Approved Sales Rep product change request ${requestId} on ${changeReq.product_name} (${Object.keys(proposed).join(', ')}).`,
            reason: String(changeReq.reason || ''),
          },
        }),
        changeReq.requested_by_profile_id
          ? fetchSupabaseRest('notifications', {
              method: 'POST',
              prefer: 'return=minimal',
              body: {
                id: `notif_pcr_app_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
                user_id: changeReq.requested_by_profile_id,
                recipient_email: changeReq.requested_by_email,
                type: 'PRODUCT_CHANGE_REQUEST_APPROVED',
                title: `Product Update Approved: ${changeReq.product_name}`,
                message: `Your proposed update for ${changeReq.product_name} has been approved by ${reviewerName} and is now live in the catalog.`,
                channel: 'in_app',
                status: 'LOGGED',
              },
            })
          : Promise.resolve(),
      ]);

      res.json({ ok: true, id: requestId, status: 'APPROVED', productId });
    } catch (err) {
      res.status(500).json({
        error: 'DECISION_ERROR',
        message: err instanceof Error ? err.message : 'Unable to review product change request.',
      });
    }
  });
}
