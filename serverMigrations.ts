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
}

export type MigrationExecutionStatus = 'PENDING_LIVE_EXECUTION' | 'UNVERIFIED_LIVE' | 'READ_ONLY_DIAGNOSTIC';
export type MigrationVerificationStatus = 'NOT_VERIFIED_LIVE' | 'DIAGNOSTIC_ONLY';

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
}

// Strict allowlist of versioned SQL files — no arbitrary filesystem browsing or execution.
export const DATABASE_MIGRATION_REGISTRY: readonly MigrationRegistryEntry[] = [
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
    isRecommendedRepair: true,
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

export function registerDatabaseMigrationRoutes(app: Express, deps: MigrationAuthDeps) {
  const { verifyCallerFromRequest, lookupSupabaseStaffAndProfile } = deps;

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
      const migrations = DATABASE_MIGRATION_REGISTRY.map((entry) => {
        const meta = getSafeFileSize(entry);
        return {
          ...entry,
          fileAvailable: meta.exists,
          sizeBytes: meta.sizeBytes,
        };
      });

      const migrationCount = migrations.filter((m) => !m.isDiagnostic).length;
      const backupCount = migrations.filter((m) => m.hasBackupCopy).length;

      res.json({
        liveConnectionVerified: false,
        liveStatusNotice:
          'Live Supabase database execution status is not automatically verified from this server. Run the read-only diagnostic script in Supabase SQL Editor to confirm live schema state.',
        latestSuccessfulLiveBackup: null,
        latestPreparedSnapshot: {
          version: '202612180001',
          fileName: '202612180001_complete_additive_schema_and_referral_repair.sql',
          createdDate: '2026-12-18',
          status: 'PENDING_LIVE_EXECUTION',
        },
        summary: {
          totalMigrations: migrationCount,
          totalBackupSnapshots: backupCount,
          pendingOrUnverifiedCount: migrationCount,
        },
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
