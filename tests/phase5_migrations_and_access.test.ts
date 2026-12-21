import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import {
  DATABASE_MIGRATION_REGISTRY,
  registerDatabaseMigrationRoutes,
} from '../serverMigrations.ts';
import {
  registerPhase4Routes,
  SHORT_REFERRAL_CODE_REGEX,
} from '../serverPhase4.ts';
import {
  isValidReferralCodeFormat,
  normalizeClientReferralCode,
} from '../src/utils/referralStorage.ts';
import { registerAdminDeletionRoutes } from '../serverAdminDeletes.ts';
import {
  getSmtpServerConfig,
  resolveSmtpTlsConfig,
  sanitizeEmailEnvVar,
  sanitizeEmailErrorForClient,
  sanitizeResendApiKey,
} from '../serverPhase2.ts';

async function withServer(
  setup: (app: express.Express) => void,
  fn: (baseUrl: string) => Promise<void>
) {
  const app = express();
  app.use(express.json());
  setup(app);
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

test('New additive repair migration matches backup snapshot and has zero destructive SQL', () => {
  const migPath = path.resolve(
    process.cwd(),
    'supabase/migrations/202612180001_complete_additive_schema_and_referral_repair.sql'
  );
  const backupPath = path.resolve(
    process.cwd(),
    'supabase/backups/202612180001_complete_additive_schema_and_referral_repair.sql'
  );
  assert.ok(fs.existsSync(migPath), 'Migration file must exist');
  assert.ok(fs.existsSync(backupPath), 'Backup copy must exist');

  const migSql = fs.readFileSync(migPath, 'utf8');
  const backupSql = fs.readFileSync(backupPath, 'utf8');
  assert.equal(migSql, backupSql, 'Migration and backup snapshot must be byte-for-byte identical');

  const lower = migSql.toLowerCase();
  assert.ok(lower.includes('\nbegin;'), 'Migration must open an explicit transaction');
  assert.ok(lower.includes('\ncommit;'), 'Migration must commit explicitly');
  assert.ok(lower.includes("notify pgrst, 'reload schema';"), 'Migration must reload PostgREST schema cache');

  // Strict non-destructive assertions against executable SQL (ignoring header comments)
  const executableSql = migSql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
  assert.equal(/\bdrop\s+table\b/i.test(executableSql), false, 'Must never DROP TABLE');
  assert.equal(/\bdrop\s+schema\b/i.test(executableSql), false, 'Must never DROP SCHEMA');
  assert.equal(/\btruncate\b/i.test(executableSql), false, 'Must never TRUNCATE');
  assert.equal(/\bdelete\s+from\b/i.test(executableSql), false, 'Must never DELETE FROM');

  // Ensure dependency ordering: parent tables created before referral generators
  const idxStaffRefTable = lower.indexOf('create table if not exists public.staff_referral_codes');
  const idxCustRefTable = lower.indexOf('create table if not exists public.customer_referral_codes');
  const idxAttrTable = lower.indexOf('create table if not exists public.customer_registration_attributions');
  const idxGenStaffFn = lower.indexOf('function public.generate_offnot_referral_code');
  const idxGenCustFn = lower.indexOf('function public.generate_offnot_customer_referral_code');
  assert.ok(idxStaffRefTable > 0 && idxCustRefTable > 0 && idxAttrTable > 0);
  assert.ok(idxStaffRefTable < idxGenStaffFn, 'staff_referral_codes must precede generator');
  assert.ok(idxCustRefTable < idxGenCustFn, 'customer_referral_codes must precede generator');

  // Verify history preservation: no ON DELETE CASCADE on referral/approval tables
  const staffRefBlock = migSql.slice(idxStaffRefTable, idxCustRefTable);
  const custRefBlock = migSql.slice(idxCustRefTable, idxAttrTable);
  assert.equal(/on delete cascade/i.test(staffRefBlock), false);
  assert.equal(/on delete cascade/i.test(custRefBlock), false);
  assert.ok(/on delete set null/i.test(custRefBlock));
  assert.ok(lower.includes('product_change_requests'));
  assert.ok(lower.includes('pricing_rate_audit_logs'));
  assert.ok(lower.includes('customer_activation_tokens'));
  assert.ok(lower.includes('payment_verification_audit'));
  assert.ok(lower.includes('launch_audit_logs'));
  assert.ok(lower.includes('launch_notification_jobs'));
  assert.ok(lower.includes('supabase_realtime'));

  // All allowlisted registry entries exist on disk
  for (const entry of DATABASE_MIGRATION_REGISTRY) {
    const filePath = path.resolve(process.cwd(), 'supabase', entry.directory, entry.fileName);
    assert.ok(fs.existsSync(filePath), `Registry entry file missing: ${entry.fileName}`);
  }
});

test('Database Migrations & Backups endpoints strictly enforce Super Admin server-side auth and block traversal', async () => {
  const tokenRoles: Record<string, { role: string; active: boolean; disabled?: boolean } | null> = {
    customer: null,
    sales: { role: 'sales_rep', active: true },
    manager: { role: 'manager', active: true },
    md: { role: 'managing_director', active: true },
    ceo: { role: 'ceo', active: true },
    inactive_super: { role: 'super_admin', active: false },
    super: { role: 'super_admin', active: true },
  };

  await withServer(
    (app) => {
      registerDatabaseMigrationRoutes(app, {
        verifyCallerFromRequest: async (req) => {
          const auth = req.headers.authorization || '';
          const tok = auth.replace(/^Bearer\s+/i, '').trim();
          if (!tok || !(tok in tokenRoles)) throw new Error('UNAUTHORIZED:Invalid session');
          return { uid: tok, email: `${tok}@example.com`, emailVerified: true };
        },
        lookupSupabaseStaffAndProfile: async (uid) => {
          const cfg = tokenRoles[uid];
          return {
            profile: { id: `prof-${uid}`, disabled: Boolean(cfg?.disabled) },
            adminUser: cfg ? { role: cfg.role, active: cfg.active } : null,
          };
        },
      });
    },
    async (baseUrl) => {
      // Unauthenticated -> 401
      const unauth = await fetch(`${baseUrl}/api/admin/database-migrations`);
      assert.equal(unauth.status, 401);

      // Non-super-admin roles -> 403
      for (const tok of ['customer', 'sales', 'manager', 'md', 'ceo', 'inactive_super']) {
        const res = await fetch(`${baseUrl}/api/admin/database-migrations`, {
          headers: { Authorization: `Bearer ${tok}` },
        });
        assert.equal(res.status, 403, `Expected 403 for ${tok}`);
        const dl = await fetch(`${baseUrl}/api/admin/database-migrations/202612180001-repair/download`, {
          headers: { Authorization: `Bearer ${tok}` },
        });
        assert.equal(dl.status, 403, `Expected 403 download for ${tok}`);
      }

      // Super Admin -> 200 list with honest live status
      const okList = await fetch(`${baseUrl}/api/admin/database-migrations`, {
        headers: { Authorization: 'Bearer super' },
      });
      assert.equal(okList.status, 200);
      const listJson = (await okList.json()) as {
        liveConnectionVerified: boolean;
        migrations: Array<{ id: string; executionStatus: string }>;
      };
      assert.equal(listJson.liveConnectionVerified, false);
      const repair = listJson.migrations.find((m) => m.id === '202612180001-repair');
      assert.equal(repair?.executionStatus, 'PENDING_LIVE_EXECUTION');

      // Super Admin -> 200 download with safe headers
      const dlOk = await fetch(`${baseUrl}/api/admin/database-migrations/202612180001-repair/download`, {
        headers: { Authorization: 'Bearer super' },
      });
      assert.equal(dlOk.status, 200);
      assert.equal(dlOk.headers.get('content-type')?.startsWith('application/sql'), true);
      assert.equal(dlOk.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(dlOk.headers.get('cache-control'), 'no-store');
      assert.match(dlOk.headers.get('content-disposition') || '', /attachment; filename="202612180001_/);
      const dlText = await dlOk.text();
      assert.ok(dlText.includes('staff_referral_codes'));

      // Path traversal attempt -> 404
      const trav = await fetch(`${baseUrl}/api/admin/database-migrations/..%2Fpackage.json/download`, {
        headers: { Authorization: 'Bearer super' },
      });
      assert.equal(trav.status, 404);
    }
  );
});

test('Referral endpoints accurately distinguish missing table, missing column, and permission errors', async () => {
  let mockErrorMode: 'table_missing' | 'column_missing' | 'permission_denied' = 'table_missing';

  await withServer(
    (app) => {
      registerPhase4Routes(app, {
        getSupabaseServerConfig: () => ({
          url: 'https://mock.supabase.co',
          publishableKey: 'pub',
          secretKey: 'sec',
          secretFormat: 'sb_secret',
        }),
        fetchSupabaseRest: async <T,>(pathAndQuery: string) => {
          if (pathAndQuery.startsWith('admin_users')) {
            return { ok: true, status: 200, data: [] as unknown as T };
          }
          if (pathAndQuery.startsWith('customer_registration_attributions')) {
            return { ok: true, status: 200, data: [] as unknown as T };
          }
          if (pathAndQuery.startsWith('customer_referral_codes')) {
            if (mockErrorMode === 'table_missing') {
              return { ok: false, status: 404, code: 'PGRST205', message: 'relation not found', data: null };
            }
          }
          if (mockErrorMode === 'table_missing') {
            return { ok: false, status: 404, code: 'PGRST205', message: 'table not found', data: null };
          }
          if (mockErrorMode === 'column_missing') {
            return {
              ok: false,
              status: 400,
              code: 'PGRST204',
              message: "Could not find the 'staff_profile_id' column",
              data: null,
            };
          }
          return {
            ok: false,
            status: 403,
            code: '42501',
            message: 'permission denied for table staff_referral_codes',
            data: null,
          };
        },
        verifyCallerFromRequest: async () => ({
          uid: 'u1',
          email: 'staff@offnotenergy.com',
          emailVerified: true,
        }),
        lookupSupabaseStaffAndProfile: async () => ({
          schemaReady: true,
          profile: { id: 'prof-1', email: 'staff@offnotenergy.com', display_name: 'Test Staff' },
          adminUser: {
            id: 'adm-1',
            role: 'manager',
            active: true,
            branch: 'Head Office',
            email: 'staff@offnotenergy.com',
          },
        }),
        isSchemaCacheMissingColumnError: (res) => res.code === 'PGRST204' || res.code === '42703',
        normalizePhoneE164Digits: (r) => r.replace(/\D/g, ''),
        getCanonicalUrl: () => 'https://www.offnotenergy.com',
      });
    },
    async (baseUrl) => {
      mockErrorMode = 'table_missing';
      const r1 = await fetch(`${baseUrl}/api/staff/my-referral-code`, {
        headers: { Authorization: 'Bearer valid' },
      });
      assert.equal(r1.status, 503);
      const j1 = (await r1.json()) as { error: string; diagnosticKind: string };
      assert.equal(j1.error, 'REFERRAL_SCHEMA_MISSING');
      assert.equal(j1.diagnosticKind, 'TABLE_MISSING');

      mockErrorMode = 'column_missing';
      const r2 = await fetch(`${baseUrl}/api/staff/my-referral-code`, {
        headers: { Authorization: 'Bearer valid' },
      });
      assert.equal(r2.status, 503);
      const j2 = (await r2.json()) as { error: string; diagnosticKind: string };
      assert.equal(j2.error, 'REFERRAL_COLUMN_MISSING');
      assert.equal(j2.diagnosticKind, 'COLUMN_MISSING');

      mockErrorMode = 'permission_denied';
      const r3 = await fetch(`${baseUrl}/api/staff/my-referral-code`, {
        headers: { Authorization: 'Bearer valid' },
      });
      assert.equal(r3.status, 403);
      const j3 = (await r3.json()) as { error: string; diagnosticKind: string };
      assert.equal(j3.error, 'REFERRAL_PERMISSION_DENIED');
      assert.equal(j3.diagnosticKind, 'PERMISSION_DENIED');

      // Management referral performance endpoint exposes schema status + customer referral metrics
      mockErrorMode = 'table_missing';
      const perf = await fetch(`${baseUrl}/api/admin/referral-performance`, {
        headers: { Authorization: 'Bearer valid' },
      });
      assert.equal(perf.status, 200);
      const perfJson = (await perf.json()) as {
        referralSchemaStatus: { missingTables: string[] };
        summary: { totalCustomerCodesCount: number; activeCustomerCodesCount: number };
        customerReferralPerformance: unknown[];
      };
      assert.ok(perfJson.referralSchemaStatus.missingTables.includes('staff_referral_codes'));
      assert.ok(perfJson.referralSchemaStatus.missingTables.includes('customer_referral_codes'));
      assert.equal(perfJson.summary.totalCustomerCodesCount, 0);
      assert.equal(Array.isArray(perfJson.customerReferralPerformance), true);
    }
  );
});

test('Header strictly restricts Admin Portal to Super Admin and preserves Reporting Notice safeguard', () => {
  const headerSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/Header.tsx'), 'utf8');
  assert.ok(headerSrc.includes('{isSuperAdmin && ('), 'Admin Portal button must be gated on isSuperAdmin');
  assert.equal(headerSrc.includes('Staff Admin Portal'), false, 'Legacy mixed Staff Admin Portal label must be removed');
  assert.ok(headerSrc.includes('{isStaff && !isSuperAdmin && ('), 'Staff Portal drawer entry must exclude Super Admin');

  const panelSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/StaffReferralPerformancePanel.tsx'),
    'utf8'
  );
  assert.ok(
    panelSrc.includes(
      'Referral counts represent customer registration attribution performance metrics only — never attendance proof or automatic wage calculation or deduction.'
    ),
    'Reporting Notice policy disclaimer must remain intact'
  );
});

test('Live schema probe accurately differentiates VERIFIED_LIVE, partial schema (EXECUTION_RECORDED), and probe connection failure (EXECUTION_FAILED)', async () => {
  let missingReferralTables = false;
  let invalidKeyError = false;

  await withServer(
    (app) => {
      registerDatabaseMigrationRoutes(app, {
        verifyCallerFromRequest: async () => ({
          uid: 'super-1',
          email: 'owner@offnotenergy.com',
          emailVerified: true,
        }),
        lookupSupabaseStaffAndProfile: async () => ({
          profile: { id: 'prof-super', disabled: false },
          adminUser: { role: 'super_admin', active: true },
        }),
        getSupabaseServerConfig: () => ({
          url: 'https://projlive123.supabase.co',
          publishableKey: 'sb_publishable_test',
          secretKey: 'sb_secret_test',
        }),
        fetchSupabaseRest: async <T,>(pathAndQuery: string) => {
          if (invalidKeyError) {
            return {
              ok: false,
              status: 401,
              message: 'Invalid API key',
              data: null,
            };
          }
          if (
            missingReferralTables &&
            (pathAndQuery.startsWith('staff_referral_codes') ||
              pathAndQuery.startsWith('customer_referral_codes'))
          ) {
            return {
              ok: false,
              status: 404,
              code: 'PGRST205',
              message: 'Could not find the table in schema cache',
              data: null,
            };
          }
          return { ok: true, status: 200, data: [] as unknown as T };
        },
      });
    },
    async (baseUrl) => {
      // Case 1: All schema probes return 200 -> VERIFIED_LIVE
      const resLive = await fetch(`${baseUrl}/api/admin/database-migrations`, {
        headers: { Authorization: 'Bearer super-tok' },
      });
      assert.equal(resLive.status, 200);
      const jLive = (await resLive.json()) as {
        liveConnectionVerified: boolean;
        schemaChecks: Array<{ key: string; passed: boolean }>;
        migrations: Array<{
          id: string;
          executionStatus: string;
          missingObjects: string[];
          checkedObjects: Array<{ key: string; passed: boolean }>;
        }>;
      };
      assert.equal(jLive.liveConnectionVerified, true);
      assert.ok(jLive.schemaChecks.every((c) => c.passed));
      const repairOk = jLive.migrations.find((m) => m.id === '202612180001-repair');
      assert.equal(repairOk?.executionStatus, 'VERIFIED_LIVE');
      assert.deepEqual(repairOk?.missingObjects, []);
      assert.ok((repairOk?.checkedObjects.length || 0) >= 6);

      // Case 2: Referral tables missing -> EXECUTION_RECORDED & missingObjects populated accurately
      missingReferralTables = true;
      const resMissing = await fetch(`${baseUrl}/api/admin/database-migrations`, {
        headers: { Authorization: 'Bearer super-tok' },
      });
      assert.equal(resMissing.status, 200);
      const jMissing = (await resMissing.json()) as {
        liveConnectionVerified: boolean;
        migrations: Array<{
          id: string;
          executionStatus: string;
          missingObjects: string[];
        }>;
      };
      assert.equal(jMissing.liveConnectionVerified, true);
      const repairPartial = jMissing.migrations.find((m) => m.id === '202612180001-repair');
      assert.equal(repairPartial?.executionStatus, 'EXECUTION_RECORDED');
      assert.ok(repairPartial?.missingObjects.some((m) => m.includes('staff_referral_codes')));
      assert.ok(repairPartial?.missingObjects.some((m) => m.includes('customer_referral_codes')));

      // Case 3: Probe auth/network error (e.g. Invalid API key) -> EXECUTION_FAILED + probeError
      missingReferralTables = false;
      invalidKeyError = true;
      const resFailed = await fetch(`${baseUrl}/api/admin/database-migrations`, {
        headers: { Authorization: 'Bearer super-tok' },
      });
      const jFailed = (await resFailed.json()) as {
        liveConnectionVerified: boolean;
        probeError?: string;
        migrations: Array<{ id: string; executionStatus: string }>;
      };
      assert.equal(jFailed.liveConnectionVerified, false);
      assert.ok(jFailed.probeError && jFailed.probeError.includes('Invalid API key'));
      assert.equal(
        jFailed.migrations.find((m) => m.id === '202612180001-repair')?.executionStatus,
        'EXECUTION_FAILED'
      );
      assert.equal(
        jFailed.migrations.find((m) => m.id === '202612190001-repair')?.executionStatus,
        'EXECUTION_FAILED'
      );
    }
  );
});

test('202612190001 probe repair SQL is strictly additive, idempotent, matches backup, and repairs all 5 missing schema targets', async () => {
  const migPath = path.resolve(
    process.cwd(),
    'supabase/migrations/202612190001_repair_missing_live_schema_probes.sql'
  );
  const backupPath = path.resolve(
    process.cwd(),
    'supabase/backups/202612190001_repair_missing_live_schema_probes.sql'
  );
  assert.ok(fs.existsSync(migPath), '202612190001 migration file must exist');
  assert.ok(fs.existsSync(backupPath), '202612190001 backup copy must exist');

  const migSql = fs.readFileSync(migPath, 'utf8');
  const backupSql = fs.readFileSync(backupPath, 'utf8');
  assert.equal(migSql, backupSql, '202612190001 migration and backup must be byte-for-byte identical');

  const executableSql = migSql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
  assert.equal(/\bdrop\s+table\b/i.test(executableSql), false, 'Must never DROP TABLE');
  assert.equal(/\bdrop\s+schema\b/i.test(executableSql), false, 'Must never DROP SCHEMA');
  assert.equal(/\bdrop\s+column\b/i.test(executableSql), false, 'Must never DROP COLUMN');
  assert.equal(/\btruncate\b/i.test(executableSql), false, 'Must never TRUNCATE');
  assert.equal(/\bdelete\s+from\b/i.test(executableSql), false, 'Must never DELETE FROM');
  assert.equal(/\bupdate\s+public\.store_settings\b/i.test(executableSql), false, 'Must never overwrite store_settings rows');

  const lower = migSql.toLowerCase();
  assert.ok(lower.includes('\nbegin;'));
  assert.ok(lower.includes('\ncommit;'));
  assert.ok(lower.includes("notify pgrst, 'reload schema';"));

  // Verify all 5 failing probes are repaired additively
  assert.ok(lower.includes('alter table if exists public.launch_audit_logs'));
  assert.ok(lower.includes('add column if not exists store_status text'));
  assert.ok(lower.includes('alter table if exists public.store_settings'));
  assert.ok(lower.includes('add column if not exists bank_transfer_enabled boolean not null default false'));
  assert.ok(lower.includes('add column if not exists instalment_pricing_config jsonb'));
  assert.ok(lower.includes('add column if not exists store_status text not null default \'pre-launch\''));
  assert.ok(lower.includes('alter table if exists public.products'));
  assert.ok(lower.includes('alter table if exists public.solar_packages'));
  assert.ok(lower.includes("add column if not exists gallery_images jsonb not null default '[]'::jsonb"));
  assert.ok(lower.includes('add column if not exists requires_installation boolean'));
  assert.ok(lower.includes('create table if not exists public.installation_assignments'));
  assert.ok(lower.includes('technician_profile_id uuid references public.profiles(id) on delete set null'));
  assert.ok(lower.includes('alter table public.installation_assignments enable row level security;'));
  assert.equal(/create table if not exists public\.installation_assignments[\s\S]*?on delete cascade/i.test(migSql), false);

  // Verify downloadable and probed accurately via registerDatabaseMigrationRoutes
  await withServer(
    (app) => {
      registerDatabaseMigrationRoutes(app, {
        verifyCallerFromRequest: async () => ({
          uid: 'super-1',
          email: 'owner@offnotenergy.com',
          emailVerified: true,
        }),
        lookupSupabaseStaffAndProfile: async () => ({
          profile: { id: 'prof-super', disabled: false },
          adminUser: { role: 'super_admin', active: true },
        }),
        getSupabaseServerConfig: () => ({
          url: 'https://projlive123.supabase.co',
          publishableKey: 'sb_publishable_test',
          secretKey: 'sb_secret_test',
        }),
        fetchSupabaseRest: async <T,>(pathAndQuery: string) => {
          if (
            pathAndQuery.startsWith('launch_audit_logs') ||
            pathAndQuery.startsWith('store_settings') ||
            pathAndQuery.startsWith('products') ||
            pathAndQuery.startsWith('solar_packages') ||
            pathAndQuery.startsWith('installation_assignments')
          ) {
            return {
              ok: false,
              status: 400,
              code: 'PGRST204',
              message: 'column or relation missing',
              data: null,
            };
          }
          return { ok: true, status: 200, data: [] as unknown as T };
        },
      });
    },
    async (baseUrl) => {
      const listRes = await fetch(`${baseUrl}/api/admin/database-migrations`, {
        headers: { Authorization: 'Bearer super-tok' },
      });
      assert.equal(listRes.status, 200);
      const listJson = (await listRes.json()) as {
        latestPreparedSnapshot: { version: string; fileName: string };
        migrations: Array<{ id: string; executionStatus: string; missingObjects: string[] }>;
      };
      assert.equal(listJson.latestPreparedSnapshot.version, '202612190001');
      const repair20261219 = listJson.migrations.find((m) => m.id === '202612190001-repair');
      assert.equal(repair20261219?.executionStatus, 'PENDING_LIVE_EXECUTION');
      assert.equal(repair20261219?.missingObjects.length, 5);

      const dlRes = await fetch(`${baseUrl}/api/admin/database-migrations/202612190001-repair/download`, {
        headers: { Authorization: 'Bearer super-tok' },
      });
      assert.equal(dlRes.status, 200);
      assert.match(dlRes.headers.get('content-disposition') || '', /202612190001_repair_missing_live_schema_probes\.sql/);
    }
  );
});

test('Super Admin delete endpoints strictly enforce Super Admin role, self-delete guard, order guard, and audit-before-delete', async () => {
  const tokenRoles: Record<string, { role: string; active: boolean; email: string; disabled?: boolean } | null> = {
    customer: null,
    sales: { role: 'sales_rep', active: true, email: 'sales@offnotenergy.com' },
    manager: { role: 'manager', active: true, email: 'manager@offnotenergy.com' },
    md: { role: 'managing_director', active: true, email: 'md@offnotenergy.com' },
    ceo: { role: 'ceo', active: true, email: 'ceo@offnotenergy.com' },
    accounts: { role: 'accounts_staff', active: true, email: 'accounts@offnotenergy.com' },
    tech: { role: 'technician', active: true, email: 'tech@offnotenergy.com' },
    inactive_super: { role: 'super_admin', active: false, email: 'inactive@offnotenergy.com' },
    super: { role: 'super_admin', active: true, email: 'owner@offnotenergy.com' },
  };

  const dupProfileId = '11111111-1111-4111-8111-111111111111';
  const dupAuthId = '22222222-2222-4222-8222-222222222222';
  const superOtherProfileId = '33333333-3333-4333-8333-333333333333';
  const superOtherAuthId = '44444444-4444-4444-8444-444444444444';
  const superSelfAuthId = '99999999-9999-4999-8999-999999999999';
  const superSelfProfileId = '88888888-8888-4888-8888-888888888888';
  const testOrderId = '55555555-5555-4555-8555-555555555555';

  let dupHasLinkedOrder = true;
  const opsLog: Array<{ kind: 'rest' | 'auth'; method: string; path: string; body?: unknown }> = [];

  await withServer(
    (app) => {
      registerAdminDeletionRoutes(app, {
        verifyCallerFromRequest: async (req) => {
          const tok = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
          if (!tok || !(tok in tokenRoles)) throw new Error('UNAUTHORIZED:Invalid session');
          const cfg = tokenRoles[tok];
          return {
            uid: tok === 'super' ? superSelfAuthId : `auth-${tok}`,
            email: cfg ? cfg.email : 'customer@example.com',
            emailVerified: true,
          };
        },
        lookupSupabaseStaffAndProfile: async (uid, email) => {
          const entry = Object.entries(tokenRoles).find(([k, v]) =>
            k === 'super' ? uid === superSelfAuthId : `auth-${k}` === uid
          );
          const cfg = entry?.[1] || null;
          return {
            profile: {
              id: uid === superSelfAuthId ? superSelfProfileId : `prof-${uid}`,
              email,
              disabled: Boolean(cfg?.disabled),
            },
            adminUser: cfg ? { role: cfg.role, active: cfg.active, email: cfg.email } : null,
          };
        },
        getSupabaseServerConfig: () => ({
          url: 'https://mock.supabase.co',
          publishableKey: 'pub',
          secretKey: 'sb_secret_mock',
        }),
        buildSupabaseAdminHeaders: (secretKey) => ({
          apikey: secretKey,
          Authorization: `Bearer ${secretKey}`,
        }),
        isSchemaCacheMissingColumnError: (res) => res.code === 'PGRST204',
        fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
          const urlStr = typeof url === 'string' ? url : url.toString();
          const method = init?.method || 'GET';
          opsLog.push({ kind: 'auth', method, path: urlStr });
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }) as typeof fetch,
        fetchSupabaseRest: async <T,>(
          pathAndQuery: string,
          options: { method?: string; body?: unknown } = {}
        ) => {
          const method = options.method || 'GET';
          opsLog.push({ kind: 'rest', method, path: pathAndQuery, body: options.body });

          if (method === 'GET' && pathAndQuery.startsWith('profiles?')) {
            if (pathAndQuery.includes(encodeURIComponent(dupProfileId))) {
              return {
                ok: true,
                status: 200,
                data: [
                  {
                    id: dupProfileId,
                    auth_user_id: dupAuthId,
                    email: 'duplicate@example.com',
                    display_name: 'Duplicate Customer',
                  },
                ] as unknown as T,
              };
            }
            if (pathAndQuery.includes(encodeURIComponent(superOtherProfileId))) {
              return {
                ok: true,
                status: 200,
                data: [
                  {
                    id: superOtherProfileId,
                    auth_user_id: superOtherAuthId,
                    email: 'coowner@offnotenergy.com',
                    display_name: 'Co-Owner Super Admin',
                  },
                ] as unknown as T,
              };
            }
            return { ok: true, status: 200, data: [] as unknown as T };
          }

          if (method === 'GET' && pathAndQuery.startsWith('admin_users?')) {
            if (pathAndQuery.includes(encodeURIComponent(superOtherProfileId))) {
              return {
                ok: true,
                status: 200,
                data: [{ id: 'adm-super-2', role: 'super_admin', active: true }] as unknown as T,
              };
            }
            return { ok: true, status: 200, data: [] as unknown as T };
          }

          if (method === 'GET' && pathAndQuery.startsWith('orders?')) {
            if (pathAndQuery.includes(`user_id=eq.${encodeURIComponent(dupProfileId)}`)) {
              return {
                ok: true,
                status: 200,
                data: (dupHasLinkedOrder
                  ? [{ id: testOrderId, order_number: 'OFF-TEST-001' }]
                  : []) as unknown as T,
              };
            }
            if (pathAndQuery.includes(`id=eq.${encodeURIComponent(testOrderId)}`)) {
              return {
                ok: true,
                status: 200,
                data: [
                  {
                    id: testOrderId,
                    order_number: 'OFF-TEST-001',
                    user_id: dupProfileId,
                    customer_name: 'Duplicate Customer',
                    customer_email: 'duplicate@example.com',
                    total_amount_ngn: 1250000,
                    amount_paid_ngn: 250000,
                    order_status: 'AWAITING_PAYMENT',
                    payment_status: 'PARTIAL',
                  },
                ] as unknown as T,
              };
            }
            return { ok: true, status: 200, data: [] as unknown as T };
          }

          return { ok: true, status: 200, data: [] as unknown as T };
        },
      });
    },
    async (baseUrl) => {
      // 1. Unauthenticated -> 401
      const unauthUser = await fetch(`${baseUrl}/api/admin/users/${dupProfileId}`, { method: 'DELETE' });
      assert.equal(unauthUser.status, 401);
      const unauthOrder = await fetch(`${baseUrl}/api/admin/orders/${testOrderId}`, { method: 'DELETE' });
      assert.equal(unauthOrder.status, 401);

      // 2. Non-Super-Admin roles -> 403
      for (const tok of ['customer', 'sales', 'manager', 'md', 'ceo', 'accounts', 'tech', 'inactive_super']) {
        const uRes = await fetch(`${baseUrl}/api/admin/users/${dupProfileId}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: 'Unauthorized attempt' }),
        });
        assert.equal(uRes.status, 403, `User delete expected 403 for ${tok}`);

        const oRes = await fetch(`${baseUrl}/api/admin/orders/${testOrderId}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: 'Unauthorized attempt' }),
        });
        assert.equal(oRes.status, 403, `Order delete expected 403 for ${tok}`);
      }

      // 3. Reason validation -> 400
      const shortReasonUser = await fetch(`${baseUrl}/api/admin/users/${dupProfileId}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer super', 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'no' }),
      });
      assert.equal(shortReasonUser.status, 400);

      const shortReasonOrder = await fetch(`${baseUrl}/api/admin/orders/${testOrderId}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer super', 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: '' }),
      });
      assert.equal(shortReasonOrder.status, 400);

      // 4. Self-delete prevention (by auth UID and profile ID) & active Super Admin guard -> 400 / 403
      const selfAuthDel = await fetch(`${baseUrl}/api/admin/users/${superSelfAuthId}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer super', 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Testing self delete guard' }),
      });
      assert.equal(selfAuthDel.status, 400);

      const selfProfDel = await fetch(`${baseUrl}/api/admin/users/${superSelfProfileId}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer super', 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Testing self profile guard' }),
      });
      assert.equal(selfProfDel.status, 400);

      const otherSuperDel = await fetch(`${baseUrl}/api/admin/users/${superOtherProfileId}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer super', 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Attempting protected super admin delete' }),
      });
      assert.equal(otherSuperDel.status, 403);

      // 5. User with linked order blocked cleanly until test order deleted -> 409
      const linkedUserDel = await fetch(`${baseUrl}/api/admin/users/${dupProfileId}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer super', 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Duplicate signup cleanup' }),
      });
      assert.equal(linkedUserDel.status, 409);

      // 6. Super Admin deletes specific test order -> writes audit_logs BEFORE deleting children & order
      opsLog.length = 0;
      const orderDelRes = await fetch(`${baseUrl}/api/admin/orders/${testOrderId}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer super', 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Pre-launch test order cleanup' }),
      });
      assert.equal(orderDelRes.status, 200);
      const orderDelJson = (await orderDelRes.json()) as { ok: boolean; deletedOrderNumber: string };
      assert.equal(orderDelJson.ok, true);
      assert.equal(orderDelJson.deletedOrderNumber, 'OFF-TEST-001');

      const auditIdxOrder = opsLog.findIndex((o) => o.method === 'POST' && o.path === 'audit_logs');
      const childDelIdxOrder = opsLog.findIndex(
        (o) => o.method === 'DELETE' && o.path.startsWith('payment_transactions?order_id=eq.')
      );
      const orderRowDelIdx = opsLog.findIndex(
        (o) => o.method === 'DELETE' && o.path.startsWith('orders?id=eq.')
      );
      assert.ok(auditIdxOrder >= 0, 'Audit log must be written for order deletion');
      assert.ok(childDelIdxOrder > auditIdxOrder, 'Child rows must be deleted after audit log');
      assert.ok(orderRowDelIdx > childDelIdxOrder, 'Order row must be deleted after child rows');

      // 7. Unknown order -> 404
      const missingOrdRes = await fetch(`${baseUrl}/api/admin/orders/nonexistent-id`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer super', 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Cleanup check' }),
      });
      assert.equal(missingOrdRes.status, 404);

      // 8. Now duplicate user has no orders -> Super Admin deletes profile + Supabase Auth user
      dupHasLinkedOrder = false;
      opsLog.length = 0;
      const userDelRes = await fetch(`${baseUrl}/api/admin/users/${dupProfileId}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer super', 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Customer requested duplicate account removal' }),
      });
      assert.equal(userDelRes.status, 200);
      const userDelJson = (await userDelRes.json()) as {
        ok: boolean;
        deletedUserId: string;
        deletedAuthUserId: string;
      };
      assert.equal(userDelJson.ok, true);
      assert.equal(userDelJson.deletedUserId, dupProfileId);
      assert.equal(userDelJson.deletedAuthUserId, dupAuthId);

      const auditIdxUser = opsLog.findIndex((o) => o.method === 'POST' && o.path === 'audit_logs');
      const profDelIdx = opsLog.findIndex(
        (o) => o.method === 'DELETE' && o.path.startsWith(`profiles?id=eq.${encodeURIComponent(dupProfileId)}`)
      );
      const authDelIdx = opsLog.findIndex(
        (o) =>
          o.kind === 'auth' &&
          o.method === 'DELETE' &&
          o.path.endsWith(`/auth/v1/admin/users/${dupAuthId}`)
      );
      assert.ok(auditIdxUser >= 0, 'Audit log must be written before deleting user');
      assert.ok(profDelIdx > auditIdxUser, 'Profile delete must occur after audit log');
      assert.ok(authDelIdx > profDelIdx, 'Supabase Auth user delete must occur after profile cleanup');
    }
  );
});

test('Email env sanitization, SMTP port 465/587 TLS pairing, and OpenSSL error masking work safely', () => {
  assert.equal(sanitizeEmailEnvVar('  "smtp.gmail.com" \n '), 'smtp.gmail.com');
  assert.equal(sanitizeEmailEnvVar("  'OFFNOT ENERGY <noreply@offnotenergy.com>' "), 'OFFNOT ENERGY <noreply@offnotenergy.com>');
  assert.equal(sanitizeResendApiKey(' "Bearer re_live_sample_key_123" '), 're_live_sample_key_123');

  // Port 465 MUST use secure: true even if SMTP_SECURE='false'
  assert.deepEqual(resolveSmtpTlsConfig('465', 'false'), {
    port: 465,
    secure: true,
    requireTLS: false,
  });

  // Port 587 MUST use secure: false + requireTLS: true even if SMTP_SECURE='true'
  assert.deepEqual(resolveSmtpTlsConfig('"587"', 'true'), {
    port: 587,
    secure: false,
    requireTLS: true,
  });

  const savedEnv = {
    GMAIL_USER: process.env.GMAIL_USER,
    GMAIL_APP_PASSWORD: process.env.GMAIL_APP_PASSWORD,
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_PORT: process.env.SMTP_PORT,
    SMTP_SECURE: process.env.SMTP_SECURE,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASS: process.env.SMTP_PASS,
    EMAIL_FROM: process.env.EMAIL_FROM,
  };

  try {
    process.env.GMAIL_USER = ' "offnotenergy@gmail.com" ';
    process.env.GMAIL_APP_PASSWORD = ' "abcd efgh ijkl mnop" ';
    process.env.SMTP_HOST = ' "smtp.gmail.com" ';
    process.env.SMTP_PORT = '587';
    process.env.SMTP_SECURE = 'true';
    process.env.EMAIL_FROM = '"OFFNOT ENERGY <offnotenergy@gmail.com>"';

    const gmail587 = getSmtpServerConfig();
    assert.ok(gmail587);
    assert.equal(gmail587.host, 'smtp.gmail.com');
    assert.equal(gmail587.port, 587);
    assert.equal(gmail587.secure, false);
    assert.equal(gmail587.requireTLS, true);
    assert.equal(gmail587.pass, 'abcdefghijklmnop');
    assert.equal(gmail587.from, 'OFFNOT ENERGY <offnotenergy@gmail.com>');

    process.env.SMTP_PORT = '465';
    process.env.SMTP_SECURE = 'false';
    const gmail465 = getSmtpServerConfig();
    assert.ok(gmail465);
    assert.equal(gmail465.port, 465);
    assert.equal(gmail465.secure, true);
    assert.equal(gmail465.requireTLS, false);
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }

  const sanitizedSsl = sanitizeEmailErrorForClient(
    'API key is invalid; SMTP: 806EAF24FD7E0000:error:0A00010B:SSL routines:tls_validate_record_header:wrong version number:ssl/record/methods/tlsany_meth.c:78:'
  );
  assert.equal(sanitizedSsl.includes('tlsany_meth.c'), false);
  assert.equal(sanitizedSsl.includes('806EAF24FD7E0000'), false);
  assert.match(sanitizedSsl, /SMTP_PORT \(465 for SSL or 587 for STARTTLS\)/);
});

test('MobileBottomNav profile badge counts only unread notifications and opening splash logo has rounded corners', () => {
  const navSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/MobileBottomNav.tsx'), 'utf8');
  assert.ok(navSrc.includes('unreadNotificationCount'));
  assert.equal(navSrc.includes('customerNotifications.length > 0 ? 1 : 0'), false);
  assert.equal(navSrc.includes('overdueOrDueCount'), false);

  const storeSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/context/StoreContext.tsx'), 'utf8');
  assert.ok(storeSrc.includes('unreadNotificationCount'));
  assert.ok(storeSrc.includes('/api/notifications/mark-read'));

  const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.ok(appSrc.includes('rounded-2xl overflow-hidden'));
  assert.ok(appSrc.includes('rounded-xl object-contain'));
});

test('5-char referral generation avoids collisions, preserves legacy OFF-SUP-87YC3 codes, and migration 202612200001 is non-destructive', async () => {
  // 1. SQL migration 202612200001 integrity & zero data loss check
  const migPath = path.resolve(
    process.cwd(),
    'supabase/migrations/202612200001_short_5char_referral_generators.sql'
  );
  const backupPath = path.resolve(
    process.cwd(),
    'supabase/backups/202612200001_short_5char_referral_generators.sql'
  );
  assert.ok(fs.existsSync(migPath));
  assert.ok(fs.existsSync(backupPath));
  const migSql = fs.readFileSync(migPath, 'utf8');
  assert.equal(migSql, fs.readFileSync(backupPath, 'utf8'));
  const execSql = migSql
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n');
  assert.equal(/\b(drop|truncate|delete|update)\b/i.test(execSql), false);
  assert.ok(execSql.includes('ABCDEFGHJKLMNPQRSTUVWXYZ23456789'));

  // 2. Client normalization & validation accept both 5-char and legacy codes
  assert.equal(normalizeClientReferralCode(' k4 m9p '), 'K4M9P');
  assert.equal(normalizeClientReferralCode(' off-sup-87yc3 '), 'OFF-SUP-87YC3');
  assert.equal(isValidReferralCodeFormat('87yc3'), true);
  assert.equal(isValidReferralCodeFormat('OFF-SUP-87YC3'), true);
  assert.equal(isValidReferralCodeFormat('BAD'), false);

  // 3. Server API tests: new 5-char code creation, cross-table collision check, and non-overwrite of legacy code
  const staffCodes: Array<Record<string, unknown>> = [
    {
      id: 'src_legacy_sup',
      staff_profile_id: 'prof_sup',
      staff_email: 'owner@offnotenergy.com',
      staff_name: 'Owner Admin',
      staff_role: 'super_admin',
      branch: 'Head Office',
      referral_code: 'OFF-SUP-87YC3',
      is_active: true,
    },
  ];
  const custCodes: Array<Record<string, unknown>> = [];
  let collisionProbeCount = 0;

  await withServer(
    (app) => {
      registerPhase4Routes(app, {
        getSupabaseServerConfig: () => ({
          url: 'https://mock.supabase.co',
          publishableKey: 'pub',
          secretKey: 'sec',
          secretFormat: 'sb_secret',
        }),
        verifyCallerFromRequest: async (req) => {
          const tok = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
          if (tok === 'tok-sup') {
            return { uid: 'prof_sup', email: 'owner@offnotenergy.com', emailVerified: true };
          }
          if (tok === 'tok-new-staff') {
            return { uid: 'prof_new_staff', email: 'newstaff@offnotenergy.com', emailVerified: true };
          }
          return { uid: 'prof_cust_new', email: 'newcust@example.com', emailVerified: true };
        },
        lookupSupabaseStaffAndProfile: async (uid, email) => {
          if (uid === 'prof_sup') {
            return {
              schemaReady: true,
              profile: { id: 'prof_sup', email, display_name: 'Owner Admin', disabled: false },
              adminUser: { role: 'super_admin', active: true, email, branch: 'Head Office' },
            };
          }
          if (uid === 'prof_new_staff') {
            return {
              schemaReady: true,
              profile: { id: 'prof_new_staff', email, display_name: 'New Sales', disabled: false },
              adminUser: { role: 'sales_rep', active: true, email, branch: 'Dugbe Branch' },
            };
          }
          return {
            schemaReady: true,
            profile: { id: 'prof_cust_new', email, display_name: 'New Customer', disabled: false },
            adminUser: null,
          };
        },
        isSchemaCacheMissingColumnError: () => false,
        normalizePhoneE164Digits: (r) => r.replace(/\D/g, ''),
        getCanonicalUrl: () => 'https://www.offnotenergy.com',
        fetchSupabaseRest: async <T,>(
          pathAndQuery: string,
          options: { method?: string; body?: unknown } = {}
        ) => {
          const method = options.method || 'GET';
          const [table, qStr = ''] = pathAndQuery.split('?');
          const params = new URLSearchParams(qStr);

          if (table === 'admin_users') {
            return {
              ok: true,
              status: 200,
              data: [
                {
                  profile_id: 'prof_sup',
                  email: 'owner@offnotenergy.com',
                  display_name: 'Owner Admin',
                  role: 'super_admin',
                  active: true,
                },
                {
                  profile_id: 'prof_new_staff',
                  email: 'newstaff@offnotenergy.com',
                  display_name: 'New Sales',
                  role: 'sales_rep',
                  active: true,
                },
              ] as unknown as T,
            };
          }
          if (table === 'profiles') {
            return {
              ok: true,
              status: 200,
              data: [{ id: 'prof_sup', email: 'owner@offnotenergy.com', disabled: false }] as unknown as T,
            };
          }
          if (table === 'customer_registration_attributions') {
            return { ok: true, status: 200, data: [] as unknown as T };
          }
          if (table === 'staff_referral_codes') {
            if (method === 'GET') {
              const refCodeParam = params.get('referral_code');
              if (refCodeParam?.startsWith('ilike.')) {
                const target = refCodeParam.slice(6).toUpperCase();
                const selectCols = params.get('select') || '';
                // Simulate first generated candidate colliding in staff_referral_codes
                if (selectCols === 'id' && collisionProbeCount === 0) {
                  collisionProbeCount += 1;
                  return { ok: true, status: 200, data: [{ id: 'collision_1' }] as unknown as T };
                }
                const found = staffCodes.filter(
                  (r) => String(r.referral_code || '').toUpperCase() === target
                );
                return { ok: true, status: 200, data: found as unknown as T };
              }
              const orRaw = params.get('or') || '';
              const found = staffCodes.filter((r) =>
                orRaw.toLowerCase().includes(String(r.staff_email || '').toLowerCase())
              );
              return { ok: true, status: 200, data: found as unknown as T };
            }
            if (method === 'POST') {
              const row = { id: `src_${staffCodes.length + 1}`, ...(options.body as Record<string, unknown>) };
              staffCodes.push(row);
              return { ok: true, status: 201, data: [row] as unknown as T };
            }
          }
          if (table === 'customer_referral_codes') {
            if (method === 'GET') {
              const refCodeParam = params.get('referral_code');
              if (refCodeParam?.startsWith('ilike.')) {
                const target = refCodeParam.slice(6).toUpperCase();
                const found = custCodes.filter(
                  (r) => String(r.referral_code || '').toUpperCase() === target
                );
                return { ok: true, status: 200, data: found as unknown as T };
              }
              return { ok: true, status: 200, data: custCodes as unknown as T };
            }
            if (method === 'POST') {
              const row = { id: `crc_${custCodes.length + 1}`, ...(options.body as Record<string, unknown>) };
              custCodes.push(row);
              return { ok: true, status: 201, data: [row] as unknown as T };
            }
          }
          return { ok: true, status: 200, data: [] as unknown as T };
        },
      });
    },
    async (baseUrl) => {
      // Legacy Super Admin code must NEVER be overwritten
      const supRes = await fetch(`${baseUrl}/api/staff/my-referral-code`, {
        headers: { Authorization: 'Bearer tok-sup' },
      });
      assert.equal(supRes.status, 200);
      const supJson = (await supRes.json()) as { codeInfo: { referralCode: string } };
      assert.equal(supJson.codeInfo.referralCode, 'OFF-SUP-87YC3');

      // New staff member gets a 5-character code after collision retry
      const newStaffRes = await fetch(`${baseUrl}/api/staff/my-referral-code`, {
        headers: { Authorization: 'Bearer tok-new-staff' },
      });
      assert.equal(newStaffRes.status, 200);
      const newStaffJson = (await newStaffRes.json()) as { codeInfo: { referralCode: string } };
      assert.match(newStaffJson.codeInfo.referralCode, SHORT_REFERRAL_CODE_REGEX);
      assert.equal(collisionProbeCount >= 1, true);

      // New customer gets a 5-character code
      const newCustRes = await fetch(`${baseUrl}/api/customer/my-referral-code`, {
        headers: { Authorization: 'Bearer tok-cust' },
      });
      assert.equal(newCustRes.status, 200);
      const newCustJson = (await newCustRes.json()) as { codeInfo: { referralCode: string } };
      assert.match(newCustJson.codeInfo.referralCode, SHORT_REFERRAL_CODE_REGEX);

      // Both new 5-char code and legacy OFF-SUP-87YC3 validate case-insensitively
      const valNew = await fetch(`${baseUrl}/api/auth/validate-referral-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          referralCode: newStaffJson.codeInfo.referralCode.toLowerCase(),
          email: 'shopper@example.com',
        }),
      });
      assert.equal(valNew.status, 200);
      assert.equal((await valNew.json()).referralCode, newStaffJson.codeInfo.referralCode);

      const valLegacy = await fetch(`${baseUrl}/api/auth/validate-referral-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          referralCode: 'off-sup-87yc3',
          email: 'shopper@example.com',
        }),
      });
      assert.equal(valLegacy.status, 200);
      assert.equal((await valLegacy.json()).referralCode, 'OFF-SUP-87YC3');
    }
  );
});

test('POST /api/admin/referral-codes/shorten is strictly Super Admin only, preserves history & legacy link compatibility, and gates UI button', async () => {
  // UI gating checks
  const cardSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/MyReferralCodeCard.tsx'), 'utf8');
  assert.ok(cardSrc.includes('isSuperAdmin && isLegacyCode'));
  assert.ok(cardSrc.includes('/api/admin/referral-codes/shorten'));
  assert.ok(cardSrc.includes('Shorten to 5-Char Code'));

  const perfPanelSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/StaffReferralPerformancePanel.tsx'),
    'utf8'
  );
  assert.ok(perfPanelSrc.includes('/api/admin/referral-codes/shorten'));

  const tokenUsers: Record<
    string,
    { uid: string; email: string; role: string | null; active: boolean; disabled?: boolean }
  > = {
    cust: { uid: 'u-cust', email: 'shopper@example.com', role: null, active: false },
    sales: { uid: 'u-sales', email: 'sales@offnotenergy.com', role: 'sales_rep', active: true },
    mgr: { uid: 'u-mgr', email: 'manager@offnotenergy.com', role: 'manager', active: true },
    md: { uid: 'u-md', email: 'md@offnotenergy.com', role: 'managing_director', active: true },
    ceo: { uid: 'u-ceo', email: 'ceo@offnotenergy.com', role: 'ceo', active: true },
    inactive_sup: { uid: 'u-isup', email: 'old@offnotenergy.com', role: 'super_admin', active: false },
    sup: { uid: 'u-sup', email: 'francisgabriel932@gmail.com', role: 'super_admin', active: true },
  };

  const staffRows: Array<Record<string, unknown>> = [
    {
      id: 'src_sup_1',
      staff_profile_id: 'u-sup',
      staff_email: 'francisgabriel932@gmail.com',
      staff_name: 'Francis Gabriel',
      staff_role: 'super_admin',
      branch: 'Head Office',
      referral_code: 'OFF-SUP-87YC3',
      is_active: true,
    },
    {
      id: 'src_other_1',
      staff_profile_id: 'u-sales',
      staff_email: 'sales@offnotenergy.com',
      staff_name: 'Ngozi Sales',
      staff_role: 'sales_rep',
      branch: 'Dugbe Branch',
      referral_code: 'K4M9P',
      is_active: true,
    },
  ];
  const custRows: Array<Record<string, unknown>> = [
    {
      id: 'crc_old_1',
      customer_profile_id: 'u-cust',
      customer_email: 'shopper@example.com',
      customer_name: 'Tunde Buyer',
      referral_code: 'OFF-CUS-K4M9P', // suffix collides with sales rep's K4M9P!
      is_active: true,
    },
  ];
  const auditLogs: Array<Record<string, unknown>> = [];

  await withServer(
    (app) => {
      registerPhase4Routes(app, {
        getSupabaseServerConfig: () => ({
          url: 'https://mock.supabase.co',
          publishableKey: 'pub',
          secretKey: 'sec',
          secretFormat: 'sb_secret',
        }),
        verifyCallerFromRequest: async (req) => {
          const tok = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
          const entry = tokenUsers[tok];
          if (!entry) throw new Error('UNAUTHORIZED:Invalid token');
          return { uid: entry.uid, email: entry.email, emailVerified: true };
        },
        lookupSupabaseStaffAndProfile: async (uid, email) => {
          const entry = Object.values(tokenUsers).find((u) => u.uid === uid);
          return {
            schemaReady: true,
            profile: { id: uid, email, disabled: Boolean(entry?.disabled) },
            adminUser: entry?.role ? { role: entry.role, active: entry.active, email } : null,
          };
        },
        isSchemaCacheMissingColumnError: () => false,
        normalizePhoneE164Digits: (r) => r.replace(/\D/g, ''),
        getCanonicalUrl: () => 'https://www.offnotenergy.com',
        fetchSupabaseRest: async <T,>(
          pathAndQuery: string,
          options: { method?: string; body?: unknown } = {}
        ) => {
          const method = (options.method || 'GET').toUpperCase();
          const [table, qStr = ''] = pathAndQuery.split('?');
          const params = new URLSearchParams(qStr);

          const filterRows = (rows: Array<Record<string, unknown>>) =>
            rows.filter((row) => {
              for (const [k, rawVal] of params.entries()) {
                if (['select', 'order', 'limit'].includes(k)) continue;
                const dot = rawVal.indexOf('.');
                if (dot < 0) continue;
                const op = rawVal.slice(0, dot);
                const val = rawVal.slice(dot + 1);
                if (op === 'eq' && String(row[k] ?? '') !== val) return false;
                if (op === 'ilike' && String(row[k] ?? '').toLowerCase() !== val.toLowerCase()) return false;
              }
              return true;
            });

          if (table === 'admin_users') {
            return {
              ok: true,
              status: 200,
              data: [
                { profile_id: 'u-sup', email: 'francisgabriel932@gmail.com', role: 'super_admin', active: true },
                { profile_id: 'u-sales', email: 'sales@offnotenergy.com', role: 'sales_rep', active: true },
              ] as unknown as T,
            };
          }
          if (table === 'profiles') {
            return {
              ok: true,
              status: 200,
              data: [
                { id: 'u-sup', email: 'francisgabriel932@gmail.com', disabled: false },
                { id: 'u-cust', email: 'shopper@example.com', display_name: 'Tunde Buyer', disabled: false },
              ] as unknown as T,
            };
          }
          if (table === 'staff_referral_codes') {
            if (method === 'GET') return { ok: true, status: 200, data: filterRows(staffRows) as unknown as T };
            if (method === 'PATCH') {
              const matched = filterRows(staffRows);
              for (const r of matched) Object.assign(r, options.body as Record<string, unknown>);
              return { ok: true, status: 200, data: matched as unknown as T };
            }
          }
          if (table === 'customer_referral_codes') {
            if (method === 'GET') return { ok: true, status: 200, data: filterRows(custRows) as unknown as T };
            if (method === 'PATCH') {
              const matched = filterRows(custRows);
              for (const r of matched) Object.assign(r, options.body as Record<string, unknown>);
              return { ok: true, status: 200, data: matched as unknown as T };
            }
          }
          if (table === 'audit_logs') {
            if (method === 'POST') {
              auditLogs.push({ ...(options.body as Record<string, unknown>) });
              return { ok: true, status: 201, data: [] as unknown as T };
            }
            if (method === 'GET') {
              return { ok: true, status: 200, data: filterRows(auditLogs) as unknown as T };
            }
          }
          return { ok: true, status: 200, data: [] as unknown as T };
        },
      });
    },
    async (baseUrl) => {
      // 1. Unauthenticated -> 401
      const unauth = await fetch(`${baseUrl}/api/admin/referral-codes/shorten`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerType: 'staff', referralCodeId: 'src_sup_1' }),
      });
      assert.equal(unauth.status, 401);

      // 2. Every non-Super-Admin role -> 403
      for (const tok of ['cust', 'sales', 'mgr', 'md', 'ceo', 'inactive_sup']) {
        const res = await fetch(`${baseUrl}/api/admin/referral-codes/shorten`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
          body: JSON.stringify({ ownerType: 'staff', referralCodeId: 'src_sup_1' }),
        });
        assert.equal(res.status, 403, `Expected 403 for ${tok}`);
      }

      // 3. Invalid preferredCode (ambiguous/too long) -> 400; colliding preferredCode -> 409
      const badPref = await fetch(`${baseUrl}/api/admin/referral-codes/shorten`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer sup' },
        body: JSON.stringify({ ownerType: 'staff', referralCodeId: 'src_sup_1', preferredCode: '0O1II' }),
      });
      assert.equal(badPref.status, 400);

      const collidePref = await fetch(`${baseUrl}/api/admin/referral-codes/shorten`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer sup' },
        body: JSON.stringify({ ownerType: 'staff', referralCodeId: 'src_sup_1', preferredCode: 'K4M9P' }),
      });
      assert.equal(collidePref.status, 409);

      // 4. Super Admin shortens OFF-SUP-87YC3 -> reuses clean 5-char suffix 87YC3 & preserves row ID
      const okRes = await fetch(`${baseUrl}/api/admin/referral-codes/shorten`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer sup' },
        body: JSON.stringify({ ownerType: 'staff', referralCodeId: 'src_sup_1' }),
      });
      assert.equal(okRes.status, 200);
      const okJson = (await okRes.json()) as {
        ok: boolean;
        alreadyShort: boolean;
        id: string;
        previousCode: string;
        referralCode: string;
        shareUrl: string;
      };
      assert.equal(okJson.ok, true);
      assert.equal(okJson.alreadyShort, false);
      assert.equal(okJson.id, 'src_sup_1');
      assert.equal(okJson.previousCode, 'OFF-SUP-87YC3');
      assert.equal(okJson.referralCode, '87YC3');
      assert.equal(okJson.shareUrl, 'https://www.offnotenergy.com/?ref=87YC3');
      assert.equal(auditLogs.length, 1);
      assert.equal(auditLogs[0].action, 'SHORTEN_REFERRAL_CODE');

      // 5. Idempotent second call keeps 87YC3 unchanged
      const idemRes = await fetch(`${baseUrl}/api/admin/referral-codes/shorten`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer sup' },
        body: JSON.stringify({ ownerType: 'staff', referralCodeId: 'src_sup_1' }),
      });
      assert.equal(idemRes.status, 200);
      const idemJson = (await idemRes.json()) as { alreadyShort: boolean; referralCode: string };
      assert.equal(idemJson.alreadyShort, true);
      assert.equal(idemJson.referralCode, '87YC3');

      // 6. Both new short code (87YC3) AND old link (OFF-SUP-87YC3) resolve cleanly via validate endpoint
      const valShort = await fetch(`${baseUrl}/api/auth/validate-referral-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ referralCode: '87yc3', email: 'visitor@example.com' }),
      });
      assert.equal(valShort.status, 200);
      assert.equal((await valShort.json()).referralCode, '87YC3');

      const valOldAlias = await fetch(`${baseUrl}/api/auth/validate-referral-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ referralCode: 'off-sup-87yc3', email: 'visitor@example.com' }),
      });
      assert.equal(valOldAlias.status, 200);
      assert.equal((await valOldAlias.json()).referralCode, '87YC3');

      // 7. Customer code whose suffix collides with sales rep's K4M9P falls back to a fresh unique 5-char code
      const custRes = await fetch(`${baseUrl}/api/admin/referral-codes/shorten`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer sup' },
        body: JSON.stringify({ ownerType: 'customer', referralCodeId: 'crc_old_1' }),
      });
      assert.equal(custRes.status, 200);
      const custJson = (await custRes.json()) as { referralCode: string; previousCode: string };
      assert.equal(custJson.previousCode, 'OFF-CUS-K4M9P');
      assert.match(custJson.referralCode, SHORT_REFERRAL_CODE_REGEX);
      assert.notEqual(custJson.referralCode, 'K4M9P');
      assert.notEqual(custJson.referralCode, '87YC3');

      // Old customer code still resolves cleanly to the customer row
      const valOldCust = await fetch(`${baseUrl}/api/auth/validate-referral-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ referralCode: 'OFF-CUS-K4M9P', email: 'another@example.com' }),
      });
      assert.equal(valOldCust.status, 200);
      assert.equal((await valOldCust.json()).referralCode, custJson.referralCode);
    }
  );
});

