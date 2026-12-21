import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';

export interface MigrationAuthDeps {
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
    profile: { id: string; disabled?: boolean } | null;
    adminUser: { role: string; active: boolean } | null;
  }>;
  getSupabaseServerConfig?: () => {
    url: string;
    publishableKey: string;
    secretKey: string;
    secretFormat?: string;
  };
  fetchSupabaseRest?: <T>(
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
}

export type MigrationExecutionStatus =
  | 'PENDING_LIVE_EXECUTION'
  | 'EXECUTION_RECORDED'
  | 'UNVERIFIED_LIVE'
  | 'VERIFIED_LIVE'
  | 'EXECUTION_FAILED'
  | 'READ_ONLY_DIAGNOSTIC';

export type MigrationVerificationStatus =
  | 'NOT_VERIFIED_LIVE'
  | 'UNVERIFIED_LIVE'
  | 'VERIFIED_LIVE'
  | 'EXECUTION_FAILED'
  | 'DIAGNOSTIC_ONLY';

export interface SchemaObjectCheckResult {
  key: string;
  label: string;
  passed: boolean;
  detail?: string;
}

export interface MigrationRegistryEntry {
  id: string;
  name: string;
  version: string;
  createdDate: string;
  fileName: string;
  directory: 'migrations' | 'backups';
  description: string;
  executionStatus: MigrationExecutionStatus;
  verificationStatus: MigrationVerificationStatus;
  hasBackupCopy: boolean;
  backupFileName?: string;
  isRecommendedRepair?: boolean;
  isDiagnostic?: boolean;
  isHistoricalReference?: boolean;
  requiredCheckKeys?: readonly string[];
}

interface SchemaProbeSpec {
  key: string;
  label: string;
  query: string;
}

const SCHEMA_PROBE_SPECS: readonly SchemaProbeSpec[] = [
  {
    key: 'staff_referral_codes',
    label: 'staff_referral_codes (table & attribution columns)',
    query: 'staff_referral_codes?select=id,staff_profile_id,staff_email,referral_code,staff_role,is_active&limit=0',
  },
  {
    key: 'customer_referral_codes',
    label: 'customer_referral_codes (table & customer code columns)',
    query: 'customer_referral_codes?select=id,customer_profile_id,referral_code,is_active&limit=0',
  },
  {
    key: 'customer_registration_attributions',
    label: 'customer_registration_attributions (referral ledger)',
    query:
      'customer_registration_attributions?select=id,customer_profile_id,staff_profile_id,staff_email,referral_code_used&limit=0',
  },
  {
    key: 'product_change_requests',
    label: 'product_change_requests (sales rep approval queue)',
    query: 'product_change_requests?select=id,product_id,status,requested_by_role&limit=0',
  },
  {
    key: 'pricing_rate_audit_logs',
    label: 'pricing_rate_audit_logs (immutable rate audit history)',
    query:
      'pricing_rate_audit_logs?select=id,actor_profile_id,actor_email,actor_role,previous_config,new_config&limit=0',
  },
  {
    key: 'customer_activation_tokens',
    label: 'customer_activation_tokens (customer OTP onboarding)',
    query: 'customer_activation_tokens?select=id,profile_id,expires_at&limit=0',
  },
  {
    key: 'payment_verification_audit',
    label: 'payment_verification_audit (payment reconciliation audit)',
    query: 'payment_verification_audit?select=id,order_id,action&limit=0',
  },
  {
    key: 'launch_audit_logs',
    label: 'launch_audit_logs (store launch audit log)',
    query: 'launch_audit_logs?select=id,action,store_status&limit=0',
  },
  {
    key: 'launch_notification_jobs',
    label: 'launch_notification_jobs (waitlist launch queue)',
    query: 'launch_notification_jobs?select=id,status&limit=0',
  },
  {
    key: 'profiles_repair',
    label: 'profiles (phone_normalized, referral_code_used, waitlist columns)',
    query:
      'profiles?select=id,phone_normalized,referral_code_used,referrer_profile_id,registration_source,waitlist_status&limit=0',
  },
  {
    key: 'store_settings_repair',
    label: 'store_settings (instalment_pricing_config, bank_transfer_enabled, store_status)',
    query:
      'store_settings?select=id,instalment_pricing_config,bank_transfer_enabled,store_status&limit=0',
  },
  {
    key: 'orders_repair',
    label: 'orders (idempotency_key, payment_frequency, duration_count, pricing_snapshot)',
    query:
      'orders?select=id,idempotency_key,payment_frequency,duration_count,pricing_snapshot&limit=0',
  },
  {
    key: 'catalog_gallery',
    label: 'products & solar_packages (gallery_images, requires_installation)',
    query: 'products?select=id,gallery_images,requires_installation&limit=0',
  },
  {
    key: 'packages_gallery',
    label: 'solar_packages (gallery_images)',
    query: 'solar_packages?select=id,gallery_images&limit=0',
  },
  {
    key: 'instalment_payments',
    label: 'instalment_payments (repayment schedule ledger)',
    query: 'instalment_payments?select=id,order_id,status&limit=0',
  },
  {
    key: 'admin_users_rbac',
    label: 'admin_users & role_permissions (staff roles & onboarding permissions)',
    query: 'role_permissions?select=role,can_register_customers,can_view_assigned_installations&limit=0',
  },
  {
    key: 'technician_jobs',
    label: 'installation_assignments (technician dispatch table)',
    query: 'installation_assignments?select=id,order_id,technician_profile_id&limit=0',
  },
];

// Strict allowlist of versioned SQL files — no arbitrary filesystem browsing or execution.
export const DATABASE_MIGRATION_REGISTRY: readonly MigrationRegistryEntry[] = [
  {
    id: '202612200001-short-referrals',
    name: 'Short 5-Character Referral Code Generators (Additive Function Update)',
    version: '202612200001',
    createdDate: '2026-12-20',
    fileName: '202612200001_short_5char_referral_generators.sql',
    directory: 'migrations',
    description:
      'Updates PostgreSQL referral code generator functions to issue 5-character collision-checked alphanumeric codes while preserving all existing staff & customer referral codes.',
    executionStatus: 'PENDING_LIVE_EXECUTION',
    verificationStatus: 'NOT_VERIFIED_LIVE',
    hasBackupCopy: true,
    backupFileName: '202612200001_short_5char_referral_generators.sql',
    isRecommendedRepair: false,
    requiredCheckKeys: ['staff_referral_codes', 'customer_referral_codes'],
  },
  {
    id: '202612190001-repair',
    name: 'Live Schema Probe Additive Repair (Launch, Settings, Gallery & Technician Dispatch)',
    version: '202612190001',
    createdDate: '2026-12-19',
    fileName: '202612190001_repair_missing_live_schema_probes.sql',
    directory: 'migrations',
    description:
      'Strictly additive, idempotent repair for launch_audit_logs.store_status, store_settings (bank_transfer_enabled, instalment_pricing_config, store_status), products & solar_packages (gallery_images, requires_installation), and installation_assignments with ON DELETE SET NULL and RLS.',
    executionStatus: 'PENDING_LIVE_EXECUTION',
    verificationStatus: 'NOT_VERIFIED_LIVE',
    hasBackupCopy: true,
    backupFileName: '202612190001_repair_missing_live_schema_probes.sql',
    isRecommendedRepair: true,
    requiredCheckKeys: [
      'launch_audit_logs',
      'store_settings_repair',
      'catalog_gallery',
      'packages_gallery',
      'technician_jobs',
    ],
  },
  {
    id: '202612180001-repair',
    name: 'Complete Additive Schema & Referral Repair',
    version: '202612180001',
    createdDate: '2026-12-18',
    fileName: '202612180001_complete_additive_schema_and_referral_repair.sql',
    directory: 'migrations',
    description:
      'Additive, idempotent repair creating missing referral, attribution, approval, and audit tables with ON DELETE SET NULL history preservation, safe FKs, RLS, grants, generators, backfills, and realtime publication.',
    executionStatus: 'PENDING_LIVE_EXECUTION',
    verificationStatus: 'NOT_VERIFIED_LIVE',
    hasBackupCopy: true,
    backupFileName: '202612180001_complete_additive_schema_and_referral_repair.sql',
    isRecommendedRepair: false,
    requiredCheckKeys: [
      'staff_referral_codes',
      'customer_referral_codes',
      'customer_registration_attributions',
      'product_change_requests',
      'pricing_rate_audit_logs',
      'customer_activation_tokens',
      'payment_verification_audit',
      'launch_audit_logs',
      'launch_notification_jobs',
      'profiles_repair',
      'store_settings_repair',
      'orders_repair',
    ],
  },
  {
    id: 'diagnostic-readonly-audit',
    name: 'Read-Only Live Schema & Referral Diagnostic',
    version: 'diagnostic-v1',
    createdDate: '2026-12-18',
    fileName: 'diagnostic_readonly_schema_audit.sql',
    directory: 'backups',
    description:
      'SELECT-only audit queries for Supabase SQL Editor to verify existing tables, columns, foreign keys, indexes, RLS policies, functions, triggers, grants, and realtime publication.',
    executionStatus: 'READ_ONLY_DIAGNOSTIC',
    verificationStatus: 'DIAGNOSTIC_ONLY',
    hasBackupCopy: true,
    backupFileName: 'diagnostic_readonly_schema_audit.sql',
    isDiagnostic: true,
  },
  {
    id: '202612170001',
    name: 'Instalments, Approvals & Referrals',
    version: '202612170001',
    createdDate: '2026-12-17',
    fileName: '202612170001_instalments_approvals_referrals.sql',
    directory: 'migrations',
    description:
      'Phase 4 migration for staff/customer referral codes, product change approval requests, pricing_rate_audit_logs reconciliation, and 1–12 month / 1–52 week instalment rules.',
    executionStatus: 'UNVERIFIED_LIVE',
    verificationStatus: 'NOT_VERIFIED_LIVE',
    hasBackupCopy: false,
    requiredCheckKeys: [
      'staff_referral_codes',
      'customer_referral_codes',
      'product_change_requests',
      'pricing_rate_audit_logs',
    ],
  },
  {
    id: '202612160001',
    name: 'Realtime Catalog & Categories',
    version: '202612160001',
    createdDate: '2026-12-16',
    fileName: '202612160001_realtime_catalog_and_categories.sql',
    directory: 'migrations',
    description:
      'Additive RLS check, supabase_realtime publication membership, and anon privilege revocation on private tables.',
    executionStatus: 'UNVERIFIED_LIVE',
    verificationStatus: 'NOT_VERIFIED_LIVE',
    hasBackupCopy: false,
    requiredCheckKeys: ['catalog_gallery', 'packages_gallery', 'store_settings_repair'],
  },
  {
    id: '202612150001',
    name: 'Staff Roles, Attribution & Onboarding',
    version: '202612150001',
    createdDate: '2026-12-15',
    fileName: '202612150001_staff_roles_attribution_onboarding.sql',
    directory: 'migrations',
    description:
      'Adds phone normalization, email-optional registration, customer_registration_attributions, customer_activation_tokens, technician assignments, and role helpers.',
    executionStatus: 'UNVERIFIED_LIVE',
    verificationStatus: 'NOT_VERIFIED_LIVE',
    hasBackupCopy: false,
    requiredCheckKeys: [
      'customer_registration_attributions',
      'customer_activation_tokens',
      'profiles_repair',
      'admin_users_rbac',
      'technician_jobs',
    ],
  },
  {
    id: '202612150001-rollback',
    name: 'Phase 3 Rollback Reference (Do Not Run Blindly)',
    version: '202612150001-rb',
    createdDate: '2026-12-15',
    fileName: '202612150001_rollback.sql',
    directory: 'migrations',
    description:
      'Historical rollback reference script preserved in repository history. Not intended for routine production execution.',
    executionStatus: 'UNVERIFIED_LIVE',
    verificationStatus: 'NOT_VERIFIED_LIVE',
    hasBackupCopy: false,
    isHistoricalReference: true,
  },
  {
    id: '202612140001',
    name: 'Storage Gallery & Security',
    version: '202612140001',
    createdDate: '2026-12-14',
    fileName: '202612140001_storage_gallery_and_security.sql',
    directory: 'migrations',
    description: 'Storage bucket policies and product gallery image column support.',
    executionStatus: 'UNVERIFIED_LIVE',
    verificationStatus: 'NOT_VERIFIED_LIVE',
    hasBackupCopy: false,
    requiredCheckKeys: ['catalog_gallery', 'packages_gallery'],
  },
  {
    id: '202612130001',
    name: 'Paystack Titan Bank Transfer Toggle',
    version: '202612130001',
    createdDate: '2026-12-13',
    fileName: '202612130001_paystack_titan_bank_transfer_toggle.sql',
    directory: 'migrations',
    description: 'Adds Paystack Titan bank transfer toggle configuration columns.',
    executionStatus: 'UNVERIFIED_LIVE',
    verificationStatus: 'NOT_VERIFIED_LIVE',
    hasBackupCopy: false,
    requiredCheckKeys: ['store_settings_repair'],
  },
  {
    id: '202612120002',
    name: 'OFFNOT Staff Domain Roles & Reconciliation',
    version: '202612120002',
    createdDate: '2026-12-12',
    fileName: '202612120002_offnot_staff_domain_roles_and_reconciliation.sql',
    directory: 'migrations',
    description: 'Adds official @offnotenergy.com staff role rules and reconciliation helpers.',
    executionStatus: 'UNVERIFIED_LIVE',
    verificationStatus: 'NOT_VERIFIED_LIVE',
    hasBackupCopy: false,
    requiredCheckKeys: ['admin_users_rbac'],
  },
  {
    id: '202612120001',
    name: 'Phase 2 Receipts, Fulfilment, Refunds & Waitlist',
    version: '202612120001',
    createdDate: '2026-12-12',
    fileName: '202612120001_phase2_receipts_fulfilment_refunds_launch_waitlist.sql',
    directory: 'migrations',
    description:
      'Adds payment_verification_audit, launch_audit_logs, launch_notification_jobs, refund workflows, and waitlist columns.',
    executionStatus: 'UNVERIFIED_LIVE',
    verificationStatus: 'NOT_VERIFIED_LIVE',
    hasBackupCopy: false,
    requiredCheckKeys: [
      'payment_verification_audit',
      'launch_audit_logs',
      'launch_notification_jobs',
      'store_settings_repair',
      'profiles_repair',
    ],
  },
  {
    id: '202612110001',
    name: 'Checkout Atomic RPC & Idempotency',
    version: '202612110001',
    createdDate: '2026-12-11',
    fileName: '202612110001_checkout_atomic_rpc_and_idempotency.sql',
    directory: 'migrations',
    description: 'Adds order idempotency key and atomic inventory reservation RPC support.',
    executionStatus: 'UNVERIFIED_LIVE',
    verificationStatus: 'NOT_VERIFIED_LIVE',
    hasBackupCopy: false,
    requiredCheckKeys: ['orders_repair'],
  },
  {
    id: '202612100001',
    name: 'Instalment Pricing Snapshot & Audit',
    version: '202612100001',
    createdDate: '2026-12-10',
    fileName: '202612100001_instalment_pricing_snapshot_and_audit.sql',
    directory: 'migrations',
    description: 'Adds pricing snapshot columns and pricing_rate_audit_logs table.',
    executionStatus: 'UNVERIFIED_LIVE',
    verificationStatus: 'NOT_VERIFIED_LIVE',
    hasBackupCopy: false,
    requiredCheckKeys: ['pricing_rate_audit_logs', 'store_settings_repair', 'orders_repair'],
  },
  {
    id: '202612090001',
    name: 'Security Hardening RLS & Grants',
    version: '202612090001',
    createdDate: '2026-12-09',
    fileName: '202612090001_security_hardening_rls_grants.sql',
    directory: 'migrations',
    description: 'Tightens RLS policies and revokes excessive anon/authenticated grants.',
    executionStatus: 'UNVERIFIED_LIVE',
    verificationStatus: 'NOT_VERIFIED_LIVE',
    hasBackupCopy: false,
    requiredCheckKeys: ['admin_users_rbac', 'orders_repair'],
  },
  {
    id: '202612080004',
    name: 'Catalog Seed (Historical Reference)',
    version: '202612080004',
    createdDate: '2026-12-08',
    fileName: '202612080004_firestore_catalog_seed.sql',
    directory: 'migrations',
    description: 'Large historical catalog seed file preserved for audit/reference.',
    executionStatus: 'UNVERIFIED_LIVE',
    verificationStatus: 'NOT_VERIFIED_LIVE',
    hasBackupCopy: false,
    requiredCheckKeys: ['catalog_gallery', 'packages_gallery'],
  },
  {
    id: '202612080000',
    name: 'All-in-One Schema, RLS & RPC Baseline',
    version: '202612080000',
    createdDate: '2026-12-08',
    fileName: '202612080000_all_in_one_schema_rls_rpc.sql',
    directory: 'migrations',
    description: 'Consolidated baseline schema, RLS policies, and payment RPCs.',
    executionStatus: 'UNVERIFIED_LIVE',
    verificationStatus: 'NOT_VERIFIED_LIVE',
    hasBackupCopy: false,
    requiredCheckKeys: ['profiles_repair', 'orders_repair', 'instalment_payments', 'admin_users_rbac'],
  },
  {
    id: '202612070003',
    name: 'Payment RPC & Seed',
    version: '202612070003',
    createdDate: '2026-12-07',
    fileName: '202612070003_payment_rpc_and_seed.sql',
    directory: 'migrations',
    description: 'Initial Paystack verification RPC and base seed rows.',
    executionStatus: 'UNVERIFIED_LIVE',
    verificationStatus: 'NOT_VERIFIED_LIVE',
    hasBackupCopy: false,
    requiredCheckKeys: ['orders_repair', 'instalment_payments'],
  },
  {
    id: '202612070002',
    name: 'Initial RLS Policies',
    version: '202612070002',
    createdDate: '2026-12-07',
    fileName: '202612070002_rls_policies.sql',
    directory: 'migrations',
    description: 'Initial Row-Level Security policies for core tables.',
    executionStatus: 'UNVERIFIED_LIVE',
    verificationStatus: 'NOT_VERIFIED_LIVE',
    hasBackupCopy: false,
    requiredCheckKeys: ['admin_users_rbac'],
  },
  {
    id: '202612070001',
    name: 'Initial OFFNOT Schema',
    version: '202612070001',
    createdDate: '2026-12-07',
    fileName: '202612070001_initial_offnot_schema.sql',
    directory: 'migrations',
    description: 'Core e-commerce tables for OFFNOT ENERGY.',
    executionStatus: 'UNVERIFIED_LIVE',
    verificationStatus: 'NOT_VERIFIED_LIVE',
    hasBackupCopy: false,
    requiredCheckKeys: ['catalog_gallery', 'packages_gallery', 'instalment_payments'],
  },
];

const ENTRY_BY_ID = new Map<string, MigrationRegistryEntry>(
  DATABASE_MIGRATION_REGISTRY.map((entry) => [entry.id, entry])
);

const MAX_INLINE_PREVIEW_BYTES = 180 * 1024; // 180 KB cap for inline viewer; full file always downloadable

function resolveConfinedSqlPath(entry: MigrationRegistryEntry): string | null {
  const baseDir = path.resolve(process.cwd(), 'supabase', entry.directory);
  const candidate = path.resolve(baseDir, entry.fileName);
  if (!candidate.startsWith(baseDir + path.sep)) {
    return null;
  }
  return candidate;
}

function getSafeFileSize(entry: MigrationRegistryEntry): { exists: boolean; sizeBytes: number } {
  const filePath = resolveConfinedSqlPath(entry);
  if (!filePath) return { exists: false, sizeBytes: 0 };
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return { exists: false, sizeBytes: 0 };
    return { exists: true, sizeBytes: stat.size };
  } catch {
    return { exists: false, sizeBytes: 0 };
  }
}

function classifyLiveProbeError(res: {
  ok: boolean;
  status: number;
  code?: string;
  message?: string;
}): { kind: 'ok' | 'missing_schema' | 'auth_or_network_error'; detail?: string } {
  if (res.ok) return { kind: 'ok' };
  const code = String(res.code || '').toUpperCase();
  const msg = String(res.message || '');
  const lower = msg.toLowerCase();

  if (
    res.status === 401 ||
    res.status === 503 ||
    res.status === 504 ||
    res.status >= 500 ||
    lower.includes('invalid api key') ||
    lower.includes('no api key') ||
    code === 'TIMEOUT_OR_NETWORK' ||
    code === 'SUPABASE_NOT_CONFIGURED'
  ) {
    return {
      kind: 'auth_or_network_error',
      detail: msg || `HTTP ${res.status}`,
    };
  }

  if (
    code === 'PGRST205' ||
    code === '42P01' ||
    res.status === 404 ||
    (lower.includes('relation') && lower.includes('does not exist'))
  ) {
    return { kind: 'missing_schema', detail: 'Table missing from live schema' };
  }

  if (
    code === 'PGRST204' ||
    code === '42703' ||
    res.status === 400 ||
    lower.includes('column') ||
    lower.includes('schema cache')
  ) {
    return { kind: 'missing_schema', detail: msg || 'Required column(s) missing or schema cache stale' };
  }

  if (res.status === 403 || code === '42501') {
    return { kind: 'auth_or_network_error', detail: msg || 'Permission denied probing schema' };
  }

  return { kind: 'missing_schema', detail: msg || `Schema check failed (${res.status})` };
}

export function registerDatabaseMigrationRoutes(app: Express, deps: MigrationAuthDeps) {
  const {
    verifyCallerFromRequest,
    lookupSupabaseStaffAndProfile,
    getSupabaseServerConfig,
    fetchSupabaseRest,
  } = deps;

  async function requireStrictSuperAdmin(req: Request, res: Response): Promise<boolean> {
    let caller: { uid: string; email: string; emailVerified: boolean; displayName?: string };
    try {
      caller = await verifyCallerFromRequest(req);
    } catch (authErr) {
      const msg = authErr instanceof Error ? authErr.message : 'Unauthorized';
      res.status(401).json({
        error: 'UNAUTHORIZED',
        message: msg.replace(/^UNAUTHORIZED:/, ''),
      });
      return false;
    }

    const idToken = (req.headers.authorization || '').slice(7).trim();
    const lookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken, {
      emailVerified: caller.emailVerified,
      displayName: caller.displayName,
    });

    const isSuperAdmin =
      Boolean(lookup.adminUser?.active) &&
      lookup.adminUser?.role === 'super_admin' &&
      lookup.profile?.disabled !== true;

    if (!isSuperAdmin) {
      res.status(403).json({
        error: 'FORBIDDEN',
        message: 'Only the verified Super Admin can access Database Migrations & Backups.',
      });
      return false;
    }

    return true;
  }

  // List all versioned migration files & backup snapshots (Super Admin ONLY)
  app.get('/api/admin/database-migrations', async (req: Request, res: Response) => {
    try {
      const authorized = await requireStrictSuperAdmin(req, res);
      if (!authorized) return;

      res.setHeader('Cache-Control', 'no-store');

      let liveConnectionVerified = false;
      let probeConnectionError = '';
      const probeResultMap = new Map<string, SchemaObjectCheckResult>();

      if (getSupabaseServerConfig && fetchSupabaseRest) {
        const sb = getSupabaseServerConfig();
        if (!sb.url || !sb.secretKey) {
          probeConnectionError = !sb.url
            ? 'SUPABASE_URL is missing on server.'
            : 'SUPABASE_SECRET_KEY / SUPABASE_SERVICE_ROLE_KEY is missing on server for live schema verification.';
        } else {
          const probeSettled = await Promise.all(
            SCHEMA_PROBE_SPECS.map(async (spec) => {
              const probeRes = await fetchSupabaseRest<unknown[]>(spec.query, {
                useSecret: true,
                timeoutMs: 4500,
              });
              return { spec, classified: classifyLiveProbeError(probeRes) };
            })
          );

          const authOrNetFailure = probeSettled.find(
            (p) => p.classified.kind === 'auth_or_network_error'
          );
          if (authOrNetFailure) {
            probeConnectionError =
              authOrNetFailure.classified.detail ||
              'Live Supabase schema probe failed authentication or network reachability.';
          } else {
            liveConnectionVerified = true;
            for (const { spec, classified } of probeSettled) {
              probeResultMap.set(spec.key, {
                key: spec.key,
                label: spec.label,
                passed: classified.kind === 'ok',
                ...(classified.detail ? { detail: classified.detail } : {}),
              });
            }
          }
        }
      }

      const migrations = DATABASE_MIGRATION_REGISTRY.map((entry) => {
        const meta = getSafeFileSize(entry);
        let executionStatus: MigrationExecutionStatus = entry.executionStatus;
        let verificationStatus: MigrationVerificationStatus = entry.verificationStatus;
        let checkedObjects: SchemaObjectCheckResult[] = [];
        let missingObjects: string[] = [];

        if (entry.isDiagnostic) {
          executionStatus = 'READ_ONLY_DIAGNOSTIC';
          verificationStatus = 'DIAGNOSTIC_ONLY';
        } else if (entry.isHistoricalReference) {
          executionStatus = 'UNVERIFIED_LIVE';
          verificationStatus = 'NOT_VERIFIED_LIVE';
        } else if (getSupabaseServerConfig && fetchSupabaseRest) {
          const reqKeys = entry.requiredCheckKeys || [];
          if (probeConnectionError) {
            executionStatus = 'EXECUTION_FAILED';
            verificationStatus = 'EXECUTION_FAILED';
          } else if (liveConnectionVerified && reqKeys.length > 0) {
            checkedObjects = reqKeys
              .map((k) => probeResultMap.get(k))
              .filter((item): item is SchemaObjectCheckResult => Boolean(item));
            missingObjects = checkedObjects.filter((c) => !c.passed).map((c) => c.label);
            const passedCount = checkedObjects.filter((c) => c.passed).length;

            if (checkedObjects.length > 0 && missingObjects.length === 0) {
              executionStatus = 'VERIFIED_LIVE';
              verificationStatus = 'VERIFIED_LIVE';
            } else if (passedCount > 0) {
              executionStatus = 'EXECUTION_RECORDED';
              verificationStatus = 'UNVERIFIED_LIVE';
            } else {
              executionStatus = entry.isRecommendedRepair
                ? 'PENDING_LIVE_EXECUTION'
                : 'UNVERIFIED_LIVE';
              verificationStatus = 'NOT_VERIFIED_LIVE';
            }
          }
        }

        return {
          ...entry,
          executionStatus,
          verificationStatus,
          fileAvailable: meta.exists,
          sizeBytes: meta.sizeBytes,
          checkedObjects,
          missingObjects,
        };
      });

      const repairEntry = migrations.find((m) => m.id === '202612190001-repair');
      const allProbesPassed =
        liveConnectionVerified &&
        probeResultMap.size === SCHEMA_PROBE_SPECS.length &&
        Array.from(probeResultMap.values()).every((c) => c.passed);
      const regularMigrations = migrations.filter((m) => !m.isDiagnostic);
      const backupCount = migrations.filter((m) => m.hasBackupCopy).length;
      const verifiedCount = regularMigrations.filter(
        (m) => m.executionStatus === 'VERIFIED_LIVE'
      ).length;
      const partialCount = regularMigrations.filter(
        (m) => m.executionStatus === 'EXECUTION_RECORDED'
      ).length;
      const failedCount = regularMigrations.filter(
        (m) => m.executionStatus === 'EXECUTION_FAILED'
      ).length;
      const pendingOrUnverifiedCount = regularMigrations.length - verifiedCount;

      let liveStatusNotice =
        'Live Supabase database execution status is not automatically verified from this server. Run the read-only diagnostic script in Supabase SQL Editor to confirm live schema state.';
      if (getSupabaseServerConfig && fetchSupabaseRest) {
        if (probeConnectionError) {
          liveStatusNotice = `Live Supabase schema verification failed: ${probeConnectionError} Check SUPABASE_URL and SUPABASE_SECRET_KEY / SUPABASE_SERVICE_ROLE_KEY in Vercel Environment Variables.`;
        } else if (allProbesPassed) {
          liveStatusNotice =
            'Live Supabase schema verified via read-only REST checks: all 17 live schema objects and columns (including repair migration 202612190001) are present in the live database. (Note: manual runs in Supabase SQL Editor do not write to supabase_migrations.schema_migrations — this panel inspects actual live tables directly.)';
        } else if (liveConnectionVerified) {
          const failingLabels = Array.from(probeResultMap.values())
            .filter((c) => !c.passed)
            .map((c) => c.label);
          const missingSummary =
            failingLabels.length > 0
              ? ` Missing/incomplete in live DB: ${failingLabels.join(', ')}.`
              : '';
          liveStatusNotice = `Connected to live Supabase PostgreSQL via read-only schema check, and some tables/columns required by 202612190001 are still missing.${missingSummary} Execute 202612190001_repair_missing_live_schema_probes.sql in Supabase SQL Editor, then click Re-Verify Live DB.`;
        }
      }

      res.json({
        liveConnectionVerified,
        ...(probeConnectionError ? { probeError: probeConnectionError } : {}),
        liveStatusNotice,
        latestSuccessfulLiveBackup: allProbesPassed
          ? 'Verified live schema match (202612190001)'
          : null,
        latestPreparedSnapshot: {
          version: '202612190001',
          fileName: '202612190001_repair_missing_live_schema_probes.sql',
          createdDate: '2026-12-19',
          status: repairEntry?.executionStatus || 'PENDING_LIVE_EXECUTION',
        },
        summary: {
          totalMigrations: regularMigrations.length,
          totalBackupSnapshots: backupCount,
          verifiedCount,
          partialCount,
          failedCount,
          pendingOrUnverifiedCount,
        },
        schemaChecks: Array.from(probeResultMap.values()),
        migrations,
      });
    } catch (err) {
      res.status(500).json({
        error: 'MIGRATIONS_LIST_ERROR',
        message: err instanceof Error ? err.message : 'Unable to load database migrations.',
      });
    }
  });

  // Read-only SQL viewer for a single allowlisted migration (Super Admin ONLY)
  app.get('/api/admin/database-migrations/:id', async (req: Request, res: Response) => {
    try {
      const authorized = await requireStrictSuperAdmin(req, res);
      if (!authorized) return;

      const requestedId = String(req.params.id || '').trim();
      const entry = ENTRY_BY_ID.get(requestedId);
      if (!entry) {
        res.status(404).json({ error: 'MIGRATION_NOT_FOUND', message: 'Requested migration ID not found.' });
        return;
      }

      const filePath = resolveConfinedSqlPath(entry);
      if (!filePath || !fs.existsSync(filePath)) {
        res.status(404).json({
          error: 'MIGRATION_FILE_UNAVAILABLE',
          message: 'SQL file is not available in this deployment bundle.',
        });
        return;
      }

      const stat = fs.statSync(filePath);
      const isTruncated = stat.size > MAX_INLINE_PREVIEW_BYTES;
      let sqlContent = '';
      if (isTruncated) {
        const fd = fs.openSync(filePath, 'r');
        try {
          const buf = Buffer.alloc(MAX_INLINE_PREVIEW_BYTES);
          const bytesRead = fs.readSync(fd, buf, 0, MAX_INLINE_PREVIEW_BYTES, 0);
          sqlContent = buf.toString('utf8', 0, bytesRead);
        } finally {
          fs.closeSync(fd);
        }
      } else {
        sqlContent = fs.readFileSync(filePath, 'utf8');
      }

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        migration: {
          ...entry,
          sizeBytes: stat.size,
        },
        truncated: isTruncated,
        sqlContent,
      });
    } catch (err) {
      res.status(500).json({
        error: 'MIGRATION_READ_ERROR',
        message: err instanceof Error ? err.message : 'Unable to read SQL migration file.',
      });
    }
  });

  // Download full allowlisted .sql file (Super Admin ONLY, read-only attachment)
  app.get('/api/admin/database-migrations/:id/download', async (req: Request, res: Response) => {
    try {
      const authorized = await requireStrictSuperAdmin(req, res);
      if (!authorized) return;

      const requestedId = String(req.params.id || '').trim();
      const entry = ENTRY_BY_ID.get(requestedId);
      if (!entry) {
        res.status(404).json({ error: 'MIGRATION_NOT_FOUND', message: 'Requested migration ID not found.' });
        return;
      }

      const filePath = resolveConfinedSqlPath(entry);
      if (!filePath || !fs.existsSync(filePath)) {
        res.status(404).json({
          error: 'MIGRATION_FILE_UNAVAILABLE',
          message: 'SQL file is not available in this deployment bundle.',
        });
        return;
      }

      const content = fs.readFileSync(filePath, 'utf8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Type', 'application/sql; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${entry.fileName}"`);
      res.status(200).send(content);
    } catch (err) {
      res.status(500).json({
        error: 'MIGRATION_DOWNLOAD_ERROR',
        message: err instanceof Error ? err.message : 'Unable to download SQL migration file.',
      });
    }
  });
}
