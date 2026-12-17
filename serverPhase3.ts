import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import {
  DEFAULT_ROLE_PERMISSIONS,
  isManagementStaffRole,
  isOfficialStaffEmail,
  isReservedRoleDisplayName,
  isSuperAdminEmail,
  isValidStaffRole,
} from './src/shared/staffIdentity.ts';
import type { RolePermission, StaffRole } from './src/types.ts';
import {
  dispatchServerEmail,
  dispatchServerSms,
  getCanonicalCustomerUrl,
  isServerEmailConfigured,
  MANAGEMENT_ROLES,
  verifyEmailDomainDeliverable,
} from './serverPhase2.ts';
import { createPhase4Helpers } from './serverPhase4.ts';
import { OFFICIAL_BRANCHES, resolveBranchByNameOrId } from './src/utils/branches.ts';

export interface Phase3ServerDeps {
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
      auth_user_id?: string | null;
      email?: string | null;
      disabled?: boolean;
      display_name?: string;
      phone?: string;
      phone_normalized?: string | null;
      account_type?: string;
      installer_network_joined?: boolean;
      profile_completed?: boolean;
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
  findSupabaseAuthUserByPhone?: (phoneDigits: string) => Promise<{
    id: string;
    email?: string;
    phone?: string;
  } | null>;
  escapeHtml: (text: string) => string;
  isValidEmail: (email: unknown) => email is string;
  normalizePhoneE164Digits: (raw: string) => string;
  upsertAdminStaffRowServer: (params: {
    profileId?: string | null;
    email: string;
    displayName: string;
    role: string;
    branch: string;
    addedBy?: string;
    canRegisterCustomers?: boolean;
  }) => Promise<void>;
  createRateLimiter: (
    bucketName: string,
    maxRequests: number,
    windowMs: number
  ) => (req: Request, res: Response, next: () => void) => void;
}

function normalizePhoneStrict(raw: string, baseNormalizer: (v: string) => string): string {
  const clean = baseNormalizer(raw || '');
  if (!clean) return '';
  if (clean.length === 10 && /^[789]/.test(clean)) {
    return `234${clean}`;
  }
  return clean.length >= 10 ? clean : '';
}

function hashOtpCode(otp: string, phoneNorm: string, secretKey: string): string {
  const key = secretKey.trim();
  if (!key) {
    throw new Error('Server secret key is required for OTP hashing.');
  }
  return crypto
    .createHmac('sha256', key)
    .update(`${phoneNorm}:${otp.trim()}`)
    .digest('hex');
}

function maskPhoneDisplay(phone: string): string {
  const d = phone.replace(/\D/g, '');
  if (d.length <= 6) return '***';
  return `${d.slice(0, 3)}****${d.slice(-4)}`;
}

function maskEmailDisplay(email?: string | null): string | null {
  if (!email || !email.includes('@')) return null;
  const [local, domain] = email.split('@');
  const prefix = local.length <= 2 ? local[0] || '*' : `${local.slice(0, 2)}***`;
  return `${prefix}@${domain}`;
}

function isSmsProviderConfigured(): boolean {
  return Boolean((process.env.TERMII_API_KEY || '').trim() || (process.env.WHATSAPP_WEBHOOK_URL || '').trim());
}

export function registerPhase3Routes(app: Express, deps: Phase3ServerDeps): void {
  const {
    getSupabaseServerConfig,
    fetchSupabaseRest,
    verifyCallerFromRequest,
    lookupSupabaseStaffAndProfile,
    isSchemaCacheMissingColumnError,
    buildSupabaseAdminHeaders,
    findSupabaseAuthUserByEmail,
    findSupabaseAuthUserByPhone,
    escapeHtml,
    isValidEmail,
    normalizePhoneE164Digits,
    upsertAdminStaffRowServer,
    createRateLimiter,
  } = deps;

  const activationRequestLimiter = createRateLimiter('customer_activation_req', 6, 15 * 60 * 1000);
  const activationVerifyLimiter = createRateLimiter('customer_activation_verify', 10, 15 * 60 * 1000);
  const staffRegisterLimiter = createRateLimiter('staff_customer_register', 60, 15 * 60 * 1000);

  async function writeAuditLog(params: {
    action: string;
    actorUid: string;
    actorEmail: string;
    actorRole: string;
    targetType: string;
    targetId: string;
    details: string;
    reason?: string;
  }) {
    await fetchSupabaseRest('audit_logs', {
      method: 'POST',
      prefer: 'return=minimal',
      body: {
        id: `aud_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        action: params.action.slice(0, 80),
        actor_uid: params.actorUid.slice(0, 120),
        actor_email: params.actorEmail.slice(0, 160),
        actor_role: params.actorRole.slice(0, 60),
        target_type: params.targetType.slice(0, 60),
        target_id: params.targetId.slice(0, 120),
        details: params.details.slice(0, 600),
        reason: (params.reason || '').slice(0, 300),
      },
    }).catch(() => undefined);
  }

  async function canManageStaffCaller(caller: {
    uid: string;
    email: string;
    emailVerified: boolean;
  }, idToken: string) {
    const lookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken, {
      emailVerified: caller.emailVerified,
    });
    const role = lookup.adminUser?.active && lookup.profile?.disabled !== true ? lookup.adminUser.role : '';
    if (!role) return { allowed: false, role: '', lookup };
    if (role === 'super_admin' || role === 'ceo' || role === 'managing_director') {
      return { allowed: true, role, lookup };
    }
    if (role === 'manager') {
      const permRes = await fetchSupabaseRest<Array<{ can_manage_staff?: boolean }>>(
        `role_permissions?select=can_manage_staff&role=eq.manager&limit=1`
      );
      const allowed = Boolean(permRes.ok && Array.isArray(permRes.data) && permRes.data[0]?.can_manage_staff);
      return { allowed, role, lookup };
    }
    return { allowed: false, role, lookup };
  }

  async function resolveEffectiveRolePermissions(role: string): Promise<RolePermission> {
    const typedRole = (
      isValidStaffRole(role) ? role : 'sales_rep'
    ) as StaffRole;
    const fallback = DEFAULT_ROLE_PERMISSIONS[typedRole] || DEFAULT_ROLE_PERMISSIONS.sales_rep;
    if (typedRole === 'super_admin') {
      return fallback;
    }
    const permRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(
      `role_permissions?select=*&role=eq.${encodeURIComponent(typedRole)}&limit=1`
    ).catch(() => ({ ok: false, data: null }));
    const row = permRes.ok && Array.isArray(permRes.data) ? permRes.data[0] : null;
    if (!row) return fallback;
    return {
      role: typedRole,
      canManageProducts:
        typeof row.can_manage_products === 'boolean' ? row.can_manage_products : fallback.canManageProducts,
      canManagePackages:
        typeof row.can_manage_packages === 'boolean' ? row.can_manage_packages : fallback.canManagePackages,
      canApproveInstalments:
        typeof row.can_approve_instalments === 'boolean'
          ? row.can_approve_instalments
          : fallback.canApproveInstalments,
      canVerifyPayments:
        typeof row.can_verify_payments === 'boolean' ? row.can_verify_payments : fallback.canVerifyPayments,
      canScheduleDelivery:
        typeof row.can_schedule_delivery === 'boolean'
          ? row.can_schedule_delivery
          : fallback.canScheduleDelivery,
      canOverrideDeliveryLock:
        typeof row.can_override_delivery_lock === 'boolean'
          ? row.can_override_delivery_lock
          : fallback.canOverrideDeliveryLock,
      canManageStaff:
        typeof row.can_manage_staff === 'boolean' ? row.can_manage_staff : fallback.canManageStaff,
      canEditSettings:
        typeof row.can_edit_settings === 'boolean' ? row.can_edit_settings : fallback.canEditSettings,
      canRegisterCustomers:
        typeof row.can_register_customers === 'boolean'
          ? row.can_register_customers
          : Boolean(fallback.canRegisterCustomers),
      canViewAssignedInstallations:
        typeof row.can_view_assigned_installations === 'boolean'
          ? row.can_view_assigned_installations
          : Boolean(fallback.canViewAssignedInstallations),
      canViewRegistrationReports:
        typeof row.can_view_registration_reports === 'boolean'
          ? row.can_view_registration_reports
          : Boolean(fallback.canViewRegistrationReports),
    };
  }

  // ---------------------------------------------------------------------------
  // PHASE 2: Authoritative Customer Profile Onboarding Completion
  // ---------------------------------------------------------------------------
  app.post('/api/auth/complete-onboarding', async (req: Request, res: Response) => {
    try {
      let caller;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }

      const idToken = (req.headers.authorization || '').slice(7).trim();
      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({
          error: 'SUPABASE_SECRET_MISSING',
          message: 'Server configuration unavailable.',
        });
        return;
      }

      const lookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken, {
        emailVerified: caller.emailVerified,
      });

      if (
        lookup.adminUser?.active ||
        isOfficialStaffEmail(caller.email) ||
        isSuperAdminEmail(caller.email)
      ) {
        res.status(403).json({
          error: 'STAFF_EXCLUDED',
          message: 'Staff accounts do not complete customer onboarding.',
        });
        return;
      }

      if (lookup.profile?.disabled === true) {
        res.status(403).json({
          error: 'ACCOUNT_SUSPENDED',
          message: 'This account is suspended. Please contact OFFNOT ENERGY Support.',
        });
        return;
      }

      const { displayName, phone, email, accountType, installerNetworkJoined } = req.body ?? {};
      const cleanName = typeof displayName === 'string' ? displayName.trim().slice(0, 120) : '';
      if (!cleanName || cleanName.length < 2 || isReservedRoleDisplayName(cleanName)) {
        res.status(400).json({
          error: 'INVALID_NAME',
          message: 'Please enter your real full name (staff role titles cannot be saved).',
        });
        return;
      }

      const cleanPhoneRaw = typeof phone === 'string' ? phone.trim().slice(0, 32) : '';
      const phoneNorm = normalizePhoneStrict(cleanPhoneRaw, normalizePhoneE164Digits);
      if (!phoneNorm) {
        res.status(400).json({
          error: 'INVALID_PHONE',
          message: 'Please enter a valid WhatsApp phone number (at least 10 digits).',
        });
        return;
      }

      let resolvedEmail: string | null = lookup.profile?.email || (caller.email ? caller.email.toLowerCase() : null);
      if (typeof email === 'string' && email.trim()) {
        const candidateEmail = email.trim().toLowerCase().slice(0, 160);
        if (!isValidEmail(candidateEmail) || isOfficialStaffEmail(candidateEmail) || isSuperAdminEmail(candidateEmail)) {
          res.status(400).json({
            error: 'INVALID_EMAIL',
            message: 'Please enter a valid customer email address.',
          });
          return;
        }
        resolvedEmail = resolvedEmail || candidateEmail;
      }

      const cleanAccountType = accountType === 'installer' ? 'installer' : 'end_user';
      const cleanInstallerJoined = cleanAccountType === 'installer' && installerNetworkJoined === true;
      if (cleanAccountType === 'installer' && !cleanInstallerJoined) {
        res.status(400).json({
          error: 'INSTALLER_GROUP_REQUIRED',
          message: 'Installers/Dealers must join the OFFNOT ENERGY Installer Network group before continuing.',
        });
        return;
      }

      // Check phone conflict against another customer profile
      const existingPhoneRes = await fetchSupabaseRest<Array<{ id: string }>>(
        `profiles?select=id&phone_normalized=eq.${encodeURIComponent(phoneNorm)}&limit=1`
      ).catch(() => ({ ok: false, data: null }));
      const conflictProfile =
        existingPhoneRes.ok && Array.isArray(existingPhoneRes.data) ? existingPhoneRes.data[0] : null;
      if (conflictProfile && lookup.profile?.id && conflictProfile.id !== lookup.profile.id) {
        res.status(409).json({
          error: 'PHONE_IN_USE',
          message: 'This WhatsApp number is already linked to another customer profile.',
        });
        return;
      }

      let savedProfileId = lookup.profile?.id || null;
      const profileUpdateBody = {
        display_name: cleanName,
        phone: cleanPhoneRaw,
        phone_normalized: phoneNorm,
        account_type: cleanAccountType,
        installer_network_joined: cleanInstallerJoined,
        profile_completed: true,
        ...(resolvedEmail ? { email: resolvedEmail } : {}),
      };

      if (savedProfileId) {
        let upd = await fetchSupabaseRest(`profiles?id=eq.${encodeURIComponent(savedProfileId)}`, {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: profileUpdateBody,
        });
        if (!upd.ok && isSchemaCacheMissingColumnError(upd)) {
          upd = await fetchSupabaseRest(`profiles?id=eq.${encodeURIComponent(savedProfileId)}`, {
            method: 'PATCH',
            prefer: 'return=minimal',
            body: {
              display_name: cleanName,
              phone: cleanPhoneRaw,
              account_type: cleanAccountType,
              installer_network_joined: cleanInstallerJoined,
              ...(resolvedEmail ? { email: resolvedEmail } : {}),
            },
          });
        }
        if (!upd.ok) {
          res.status(500).json({
            error: 'PROFILE_UPDATE_FAILED',
            message: upd.message || 'Unable to persist onboarding details.',
          });
          return;
        }
      } else {
        let ins = await fetchSupabaseRest<Array<{ id: string }>>('profiles?select=id', {
          method: 'POST',
          prefer: 'return=representation',
          body: {
            auth_user_id: caller.uid,
            ...profileUpdateBody,
            disabled: false,
          },
        });
        if (!ins.ok && isSchemaCacheMissingColumnError(ins)) {
          ins = await fetchSupabaseRest<Array<{ id: string }>>('profiles?select=id', {
            method: 'POST',
            prefer: 'return=representation',
            body: {
              auth_user_id: caller.uid,
              display_name: cleanName,
              phone: cleanPhoneRaw,
              account_type: cleanAccountType,
              installer_network_joined: cleanInstallerJoined,
              ...(resolvedEmail ? { email: resolvedEmail } : {}),
              disabled: false,
            },
          });
        }
        if (!ins.ok || !Array.isArray(ins.data) || !ins.data[0]?.id) {
          res.status(500).json({
            error: 'PROFILE_CREATE_FAILED',
            message: ins.message || 'Unable to save customer profile.',
          });
          return;
        }
        savedProfileId = ins.data[0].id;
      }

      if (savedProfileId) {
        const custBody = {
          profile_id: savedProfileId,
          full_name: cleanName,
          email: resolvedEmail,
          phone: cleanPhoneRaw,
          phone_normalized: phoneNorm,
          account_type: cleanAccountType,
        };
        const custRes = await fetchSupabaseRest('customers?on_conflict=profile_id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=minimal',
          body: custBody,
        });
        if (!custRes.ok && isSchemaCacheMissingColumnError(custRes)) {
          await fetchSupabaseRest('customers?on_conflict=profile_id', {
            method: 'POST',
            prefer: 'resolution=merge-duplicates,return=minimal',
            body: {
              profile_id: savedProfileId,
              full_name: cleanName,
              ...(resolvedEmail ? { email: resolvedEmail } : {}),
              phone: cleanPhoneRaw,
              account_type: cleanAccountType,
            },
          }).catch(() => undefined);
        }

        if (!isOfficialStaffEmail(resolvedEmail || '') && !isSuperAdminEmail(resolvedEmail || '')) {
          await createPhase4Helpers({
            ...deps,
            getCanonicalUrl: getCanonicalCustomerUrl,
          })
            .ensureCustomerReferralCode({
              customerProfileId: savedProfileId,
              customerEmail: resolvedEmail || '',
              customerName: cleanName,
            })
            .catch(() => undefined);
        }
      }

      res.json({
        ok: true,
        profileId: savedProfileId,
        displayName: cleanName,
        phone: cleanPhoneRaw,
        email: resolvedEmail,
        accountType: cleanAccountType,
        installerNetworkJoined: cleanInstallerJoined,
        profileCompleted: true,
      });
    } catch (err) {
      res.status(500).json({
        error: 'ONBOARDING_ERROR',
        message: err instanceof Error ? err.message : 'Unable to save onboarding details.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // PHASE 3: Management Staff Directory, Role/Branch/Permission Updates & Matrix
  // ---------------------------------------------------------------------------
  app.get('/api/admin/staff-directory', async (req: Request, res: Response) => {
    try {
      let caller;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }

      const idToken = (req.headers.authorization || '').slice(7).trim();
      const access = await canManageStaffCaller(caller, idToken);
      if (!access.allowed) {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Management permissions are required to view the staff directory.',
        });
        return;
      }

      const [staffRes, permRes] = await Promise.all([
        fetchSupabaseRest<Array<Record<string, unknown>>>(
          'admin_users?select=*&order=created_at.desc'
        ),
        fetchSupabaseRest<Array<Record<string, unknown>>>('role_permissions?select=*'),
      ]);

      res.json({
        ok: true,
        staff: staffRes.ok && Array.isArray(staffRes.data) ? staffRes.data : [],
        permissions: permRes.ok && Array.isArray(permRes.data) ? permRes.data : [],
      });
    } catch (err) {
      res.status(500).json({
        error: 'STAFF_DIRECTORY_ERROR',
        message: err instanceof Error ? err.message : 'Unable to load staff directory.',
      });
    }
  });

  app.post('/api/admin/staff-update', async (req: Request, res: Response) => {
    try {
      let caller;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }

      const idToken = (req.headers.authorization || '').slice(7).trim();
      const access = await canManageStaffCaller(caller, idToken);
      if (!access.allowed) {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Only authorized management can modify staff records.',
        });
        return;
      }

      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({ error: 'SUPABASE_SECRET_MISSING', message: 'Server credentials missing.' });
        return;
      }

      const { action, targetUid, email, displayName, role, branch, active, canRegisterCustomers } = req.body ?? {};
      const callerIsSuperAdmin = access.role === 'super_admin';

      if (action === 'assign_existing_user') {
        const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase().slice(0, 160) : '';
        if (!isValidEmail(cleanEmail)) {
          res.status(400).json({ error: 'INVALID_EMAIL', message: 'Valid user email is required.' });
          return;
        }
        if (!isValidStaffRole(role)) {
          res.status(400).json({ error: 'INVALID_ROLE', message: 'Valid staff role is required.' });
          return;
        }
        if (role === 'super_admin' && !callerIsSuperAdmin) {
          res.status(403).json({ error: 'FORBIDDEN', message: 'Only Super Admin can assign the Super Admin role.' });
          return;
        }

        const profRes = await fetchSupabaseRest<Array<{ id: string; display_name?: string; email?: string }>>(
          `profiles?select=id,display_name,email&email=ilike.${encodeURIComponent(cleanEmail)}&limit=1`
        );
        let targetProfileId =
          profRes.ok && Array.isArray(profRes.data) && profRes.data[0]?.id ? profRes.data[0].id : null;

        if (!targetProfileId) {
          const authHit = await findSupabaseAuthUserByEmail(cleanEmail);
          if (!authHit?.id) {
            res.status(404).json({
              error: 'USER_NOT_FOUND',
              message: `No user account found for ${cleanEmail}. Use "Create New Staff Account" instead.`,
            });
            return;
          }
          const insProf = await fetchSupabaseRest<Array<{ id: string }>>('profiles?select=id', {
            method: 'POST',
            prefer: 'return=representation',
            body: {
              auth_user_id: authHit.id,
              email: cleanEmail,
              display_name:
                typeof displayName === 'string' && displayName.trim()
                  ? displayName.trim().slice(0, 120)
                  : cleanEmail.split('@')[0],
              account_type: 'end_user',
              profile_completed: true,
            },
          });
          targetProfileId =
            insProf.ok && Array.isArray(insProf.data) && insProf.data[0]?.id ? insProf.data[0].id : null;
        }

        const finalName =
          (typeof displayName === 'string' && displayName.trim()) ||
          (profRes.ok && Array.isArray(profRes.data) && profRes.data[0]?.display_name) ||
          cleanEmail.split('@')[0];
        const cleanBranch =
          typeof branch === 'string' && branch.trim() ? branch.trim().slice(0, 80) : 'Head Office';

        await upsertAdminStaffRowServer({
          profileId: targetProfileId,
          email: cleanEmail,
          displayName: finalName,
          role,
          branch: cleanBranch,
          addedBy: access.lookup.profile?.id || caller.uid,
          canRegisterCustomers:
            role === 'technician' ? Boolean(canRegisterCustomers) : undefined,
        });

        await writeAuditLog({
          action: 'STAFF_ASSIGNED',
          actorUid: access.lookup.profile?.id || caller.uid,
          actorEmail: caller.email,
          actorRole: access.role,
          targetType: 'admin_users',
          targetId: targetProfileId || cleanEmail,
          details: `Assigned ${cleanEmail} as ${role} (${cleanBranch})`,
        });

        res.json({ ok: true, profileId: targetProfileId });
        return;
      }

      if (typeof targetUid !== 'string' || !targetUid.trim()) {
        res.status(400).json({ error: 'MISSING_TARGET', message: 'Staff identifier is required.' });
        return;
      }

      const staffLookupRes = await fetchSupabaseRest<
        Array<{ id: string; profile_id?: string | null; email?: string; role: string; branch?: string; active: boolean }>
      >(
        `admin_users?select=id,profile_id,email,role,branch,active&or=(profile_id.eq.${encodeURIComponent(targetUid)},id.eq.${encodeURIComponent(targetUid)})&limit=1`
      );
      const targetRow =
        staffLookupRes.ok && Array.isArray(staffLookupRes.data) ? staffLookupRes.data[0] : null;
      if (!targetRow) {
        res.status(404).json({ error: 'STAFF_NOT_FOUND', message: 'Staff record not found.' });
        return;
      }

      if ((targetRow.role === 'super_admin' || isSuperAdminEmail(targetRow.email)) && !callerIsSuperAdmin) {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Only the Super Admin can modify a Super Admin account.',
        });
        return;
      }

      if (action === 'update_role_branch') {
        if (!isValidStaffRole(role)) {
          res.status(400).json({ error: 'INVALID_ROLE', message: 'Valid staff role is required.' });
          return;
        }
        if (role === 'super_admin' && !callerIsSuperAdmin) {
          res.status(403).json({
            error: 'FORBIDDEN',
            message: 'Only the Super Admin can assign the Super Admin role.',
          });
          return;
        }
        const cleanBranch =
          typeof branch === 'string' && branch.trim() ? branch.trim().slice(0, 80) : targetRow.branch || 'Head Office';
        const patchBody: Record<string, unknown> = {
          role,
          branch: cleanBranch,
          ...(typeof canRegisterCustomers === 'boolean'
            ? { can_register_customers: canRegisterCustomers }
            : role !== 'technician'
              ? { can_register_customers: false }
              : {}),
        };
        let patchRes = await fetchSupabaseRest(`admin_users?id=eq.${encodeURIComponent(targetRow.id)}`, {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: patchBody,
        });
        if (!patchRes.ok && isSchemaCacheMissingColumnError(patchRes, 'can_register_customers')) {
          patchRes = await fetchSupabaseRest(`admin_users?id=eq.${encodeURIComponent(targetRow.id)}`, {
            method: 'PATCH',
            prefer: 'return=minimal',
            body: { role, branch: cleanBranch },
          });
        }
        if (!patchRes.ok) {
          const msg = String(patchRes.message || '');
          const isRoleCheckErr = patchRes.code === '23514' || msg.includes('admin_users_role_check');
          res.status(isRoleCheckErr ? 409 : 500).json({
            error: isRoleCheckErr ? 'ROLE_MIGRATION_REQUIRED' : 'UPDATE_FAILED',
            message: isRoleCheckErr
              ? `Database role constraint (admin_users_role_check) rejected role "${role}". Run the Phase 6 SQL migration (supabase/migrations/202612150001_staff_roles_attribution_onboarding.sql) in Supabase SQL Editor first.`
              : msg || 'Unable to update staff.',
          });
          return;
        }
        await writeAuditLog({
          action: 'STAFF_ROLE_UPDATED',
          actorUid: access.lookup.profile?.id || caller.uid,
          actorEmail: caller.email,
          actorRole: access.role,
          targetType: 'admin_users',
          targetId: targetRow.profile_id || targetRow.id,
          details: `Updated ${targetRow.email || targetRow.id} -> role=${role}, branch=${cleanBranch}`,
        });
        res.json({ ok: true });
        return;
      }

      if (action === 'toggle_active') {
        if (targetRow.profile_id && targetRow.profile_id === access.lookup.profile?.id && active === false) {
          res.status(400).json({ error: 'SELF_DISABLE_BLOCKED', message: 'You cannot deactivate your own active staff account.' });
          return;
        }
        const nextActive = Boolean(active);
        const patchRes = await fetchSupabaseRest(`admin_users?id=eq.${encodeURIComponent(targetRow.id)}`, {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: { active: nextActive },
        });
        if (!patchRes.ok) {
          res.status(500).json({ error: 'TOGGLE_FAILED', message: patchRes.message || 'Unable to update staff status.' });
          return;
        }
        await writeAuditLog({
          action: nextActive ? 'STAFF_ACTIVATED' : 'STAFF_DEACTIVATED',
          actorUid: access.lookup.profile?.id || caller.uid,
          actorEmail: caller.email,
          actorRole: access.role,
          targetType: 'admin_users',
          targetId: targetRow.profile_id || targetRow.id,
          details: `${nextActive ? 'Activated' : 'Deactivated'} staff ${targetRow.email || targetRow.id}`,
        });
        res.json({ ok: true, active: nextActive });
        return;
      }

      if (action === 'toggle_registration_permission') {
        const nextGrant = Boolean(canRegisterCustomers);
        const patchRes = await fetchSupabaseRest(`admin_users?id=eq.${encodeURIComponent(targetRow.id)}`, {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: { can_register_customers: nextGrant },
        });
        if (!patchRes.ok) {
          res.status(500).json({
            error: 'PERMISSION_UPDATE_FAILED',
            message: isSchemaCacheMissingColumnError(patchRes, 'can_register_customers')
              ? 'Please run the latest Supabase SQL migration to enable per-technician registration permissions.'
              : patchRes.message || 'Unable to update registration permission.',
          });
          return;
        }
        await writeAuditLog({
          action: 'TECHNICIAN_REGISTRATION_PERMISSION',
          actorUid: access.lookup.profile?.id || caller.uid,
          actorEmail: caller.email,
          actorRole: access.role,
          targetType: 'admin_users',
          targetId: targetRow.profile_id || targetRow.id,
          details: `${nextGrant ? 'Granted' : 'Revoked'} customer registration access for ${targetRow.email || targetRow.id}`,
        });
        res.json({ ok: true, canRegisterCustomers: nextGrant });
        return;
      }

      if (action === 'delete_staff') {
        if (!callerIsSuperAdmin) {
          res.status(403).json({ error: 'FORBIDDEN', message: 'Only the Super Admin can delete staff records.' });
          return;
        }
        if (targetRow.profile_id === access.lookup.profile?.id || targetRow.role === 'super_admin') {
          res.status(400).json({ error: 'BLOCKED', message: 'Super Admin accounts cannot be deleted.' });
          return;
        }
        const delRes = await fetchSupabaseRest(`admin_users?id=eq.${encodeURIComponent(targetRow.id)}`, {
          method: 'DELETE',
          prefer: 'return=minimal',
        });
        if (!delRes.ok) {
          res.status(500).json({ error: 'DELETE_FAILED', message: delRes.message || 'Unable to remove staff record.' });
          return;
        }
        await writeAuditLog({
          action: 'STAFF_REMOVED',
          actorUid: access.lookup.profile?.id || caller.uid,
          actorEmail: caller.email,
          actorRole: access.role,
          targetType: 'admin_users',
          targetId: targetRow.profile_id || targetRow.id,
          details: `Removed staff access for ${targetRow.email || targetRow.id}`,
        });
        res.json({ ok: true });
        return;
      }

      res.status(400).json({ error: 'INVALID_ACTION', message: 'Unsupported staff action.' });
    } catch (err) {
      res.status(500).json({
        error: 'STAFF_UPDATE_ERROR',
        message: err instanceof Error ? err.message : 'Unable to update staff record.',
      });
    }
  });

  app.post('/api/admin/role-permissions', async (req: Request, res: Response) => {
    try {
      let caller;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }

      const idToken = (req.headers.authorization || '').slice(7).trim();
      const lookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken, {
        emailVerified: caller.emailVerified,
      });
      const callerRole = lookup.adminUser?.active && lookup.profile?.disabled !== true ? lookup.adminUser.role : '';
      if (!['super_admin', 'ceo', 'managing_director'].includes(callerRole)) {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Only Executive Management can update role permissions.',
        });
        return;
      }

      const { role, permissions } = req.body ?? {};
      if (!isValidStaffRole(role) || role === 'super_admin') {
        res.status(400).json({
          error: 'INVALID_ROLE',
          message: 'Specify a configurable staff role (Super Admin retains full access).',
        });
        return;
      }
      if (!permissions || typeof permissions !== 'object') {
        res.status(400).json({ error: 'INVALID_PAYLOAD', message: 'Permissions payload is required.' });
        return;
      }

      const p = permissions as Record<string, unknown>;
      const rowBody: Record<string, unknown> = {
        role,
        can_manage_products: Boolean(p.canManageProducts),
        can_manage_packages: Boolean(p.canManagePackages),
        can_approve_instalments: Boolean(p.canApproveInstalments),
        can_verify_payments: Boolean(p.canVerifyPayments),
        can_schedule_delivery: Boolean(p.canScheduleDelivery),
        can_override_delivery_lock: Boolean(p.canOverrideDeliveryLock),
        can_manage_staff: Boolean(p.canManageStaff),
        can_edit_settings: Boolean(p.canEditSettings),
        can_register_customers: Boolean(p.canRegisterCustomers),
        can_view_assigned_installations: Boolean(p.canViewAssignedInstallations),
        can_view_registration_reports: Boolean(p.canViewRegistrationReports),
      };

      let saveRes = await fetchSupabaseRest('role_permissions?on_conflict=role', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=minimal',
        body: rowBody,
      });
      if (!saveRes.ok && isSchemaCacheMissingColumnError(saveRes)) {
        saveRes = await fetchSupabaseRest('role_permissions?on_conflict=role', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=minimal',
          body: {
            role,
            can_manage_products: Boolean(p.canManageProducts),
            can_manage_packages: Boolean(p.canManagePackages),
            can_approve_instalments: Boolean(p.canApproveInstalments),
            can_verify_payments: Boolean(p.canVerifyPayments),
            can_schedule_delivery: Boolean(p.canScheduleDelivery),
            can_override_delivery_lock: Boolean(p.canOverrideDeliveryLock),
            can_manage_staff: Boolean(p.canManageStaff),
            can_edit_settings: Boolean(p.canEditSettings),
          },
        });
      }

      if (!saveRes.ok) {
        res.status(500).json({ error: 'PERMISSION_SAVE_FAILED', message: saveRes.message || 'Unable to save permissions.' });
        return;
      }

      await writeAuditLog({
        action: 'ROLE_PERMISSIONS_UPDATED',
        actorUid: lookup.profile?.id || caller.uid,
        actorEmail: caller.email,
        actorRole: callerRole,
        targetType: 'role_permissions',
        targetId: role,
        details: `Updated permission matrix for ${role}`,
      });

      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({
        error: 'PERMISSION_ERROR',
        message: err instanceof Error ? err.message : 'Unable to save permissions.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // PHASE 4 & 5: Staff-Assisted Customer Registration + Immutable Attribution
  // ---------------------------------------------------------------------------
  app.post('/api/staff/customers/register', staffRegisterLimiter, async (req: Request, res: Response) => {
    try {
      let caller;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }

      const idToken = (req.headers.authorization || '').slice(7).trim();
      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({
          error: 'SUPABASE_SECRET_MISSING',
          message: 'Server database credentials are required for staff-assisted customer registration.',
        });
        return;
      }

      const lookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken, {
        emailVerified: caller.emailVerified,
      });

      const activeStaff = Boolean(lookup.adminUser?.active && lookup.profile?.disabled !== true);
      const staffRole = lookup.adminUser?.role || '';
      if (!activeStaff || !staffRole || !lookup.profile?.id) {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Active OFFNOT ENERGY staff authorization is required.',
        });
        return;
      }

      // Check registration eligibility strictly on server using role_permissions matrix + technician individual grant
      const rolePerms = await resolveEffectiveRolePermissions(staffRole);
      const allowedToRegister =
        staffRole === 'super_admin' ||
        Boolean(rolePerms.canRegisterCustomers) ||
        (staffRole === 'technician' && lookup.adminUser?.can_register_customers === true);

      if (!allowedToRegister) {
        res.status(403).json({
          error: 'REGISTRATION_PERMISSION_DENIED',
          message: 'Your current staff role does not have permission to register customers. Contact Management for authorization.',
        });
        return;
      }

      const { fullName, phone, email, customerType, branch, notes } = req.body ?? {};
      const cleanName = typeof fullName === 'string' ? fullName.trim().slice(0, 120) : '';
      if (!cleanName || cleanName.length < 2 || isReservedRoleDisplayName(cleanName)) {
        res.status(400).json({
          error: 'INVALID_NAME',
          message: 'Customer full name is required (and cannot be a role title).',
        });
        return;
      }

      const cleanPhoneRaw = typeof phone === 'string' ? phone.trim().slice(0, 32) : '';
      const phoneNorm = normalizePhoneStrict(cleanPhoneRaw, normalizePhoneE164Digits);
      if (!phoneNorm) {
        res.status(400).json({
          error: 'INVALID_PHONE',
          message: 'Valid WhatsApp / phone number (minimum 10 digits) is required.',
        });
        return;
      }

      const cleanEmailRaw = typeof email === 'string' ? email.trim().toLowerCase().slice(0, 160) : '';
      let cleanEmail: string | null = null;
      if (cleanEmailRaw) {
        if (!isValidEmail(cleanEmailRaw)) {
          res.status(400).json({
            error: 'INVALID_EMAIL',
            message: 'Please provide a valid customer email address or leave email blank.',
          });
          return;
        }
        if (isOfficialStaffEmail(cleanEmailRaw) || isSuperAdminEmail(cleanEmailRaw)) {
          res.status(400).json({
            error: 'RESERVED_STAFF_EMAIL',
            message: 'Official @offnotenergy.com or owner emails cannot be registered as customer accounts.',
          });
          return;
        }
        const domainCheck = await verifyEmailDomainDeliverable(cleanEmailRaw);
        if (!domainCheck.valid) {
          res.status(400).json({
            error: 'UNDELIVERABLE_EMAIL',
            message: domainCheck.reason || 'Provided email domain could not be verified.',
          });
          return;
        }
        cleanEmail = cleanEmailRaw;
      }

      const cleanCustomerType: 'end_user' | 'installer' =
        customerType === 'installer' ? 'installer' : 'end_user';
      const resolvedBranchObj = typeof branch === 'string' ? resolveBranchByNameOrId(branch) : null;
      const cleanBranch = (
        resolvedBranchObj?.name ||
        (typeof branch === 'string' && branch.trim()) ||
        lookup.adminUser?.branch ||
        OFFICIAL_BRANCHES[0]?.name ||
        'Head Office'
      ).slice(0, 80);
      const cleanNotes = typeof notes === 'string' ? notes.trim().slice(0, 500) : '';

      const staffProfileId = lookup.profile.id;
      const staffDisplayName = (
        lookup.adminUser?.display_name ||
        lookup.profile.display_name ||
        caller.email.split('@')[0] ||
        'OFFNOT Staff'
      ).slice(0, 120);

      // 1. Check Duplicate Phone or Email across profiles & customers
      const [phoneProfRes, emailProfRes, phoneCustRes, emailCustRes] = await Promise.all([
        fetchSupabaseRest<Array<{ id: string; display_name?: string; phone?: string; email?: string | null; registered_branch?: string; created_at?: string }>>(
          `profiles?select=id,display_name,phone,email,registered_branch,created_at&phone_normalized=eq.${encodeURIComponent(phoneNorm)}&limit=1`
        ).then((r) =>
          !r.ok && isSchemaCacheMissingColumnError(r, 'phone_normalized')
            ? fetchSupabaseRest<Array<{ id: string; display_name?: string; phone?: string; email?: string | null; created_at?: string }>>(
                `profiles?select=id,display_name,phone,email,created_at&or=(phone.eq.${encodeURIComponent(cleanPhoneRaw)},phone.eq.${encodeURIComponent(phoneNorm)})&limit=1`
              )
            : r
        ),
        cleanEmail
          ? fetchSupabaseRest<Array<{ id: string; display_name?: string; phone?: string; email?: string | null; created_at?: string }>>(
              `profiles?select=id,display_name,phone,email,created_at&email=ilike.${encodeURIComponent(cleanEmail)}&limit=1`
            )
          : Promise.resolve({ ok: true, status: 200, data: [] }),
        fetchSupabaseRest<Array<{ id: string; full_name?: string; phone?: string; email?: string | null; created_at?: string }>>(
          `customers?select=id,full_name,phone,email,created_at&phone_normalized=eq.${encodeURIComponent(phoneNorm)}&limit=1`
        ).then((r) =>
          !r.ok && isSchemaCacheMissingColumnError(r, 'phone_normalized')
            ? fetchSupabaseRest<Array<{ id: string; full_name?: string; phone?: string; email?: string | null; created_at?: string }>>(
                `customers?select=id,full_name,phone,email,created_at&phone=eq.${encodeURIComponent(cleanPhoneRaw)}&limit=1`
              )
            : r
        ),
        cleanEmail
          ? fetchSupabaseRest<Array<{ id: string; full_name?: string; phone?: string; email?: string | null; created_at?: string }>>(
              `customers?select=id,full_name,phone,email,created_at&email=ilike.${encodeURIComponent(cleanEmail)}&limit=1`
            )
          : Promise.resolve({ ok: true, status: 200, data: [] }),
      ]);

      const dupPhone =
        (phoneProfRes.ok && Array.isArray(phoneProfRes.data) && phoneProfRes.data[0]) ||
        (phoneCustRes.ok && Array.isArray(phoneCustRes.data) && phoneCustRes.data[0]) ||
        null;
      const dupEmail =
        (emailProfRes.ok && Array.isArray(emailProfRes.data) && emailProfRes.data[0]) ||
        (emailCustRes.ok && Array.isArray(emailCustRes.data) && emailCustRes.data[0]) ||
        null;

      if (dupPhone || dupEmail) {
        const duplicateField = dupPhone ? 'phone' : 'email';
        const matched = dupPhone || dupEmail;
        // Record immutable DUPLICATE_ATTEMPT log without failing request if table hasn't migrated yet
        await fetchSupabaseRest('customer_registration_attributions', {
          method: 'POST',
          prefer: 'return=minimal',
          body: {
            customer_name: cleanName,
            customer_phone: cleanPhoneRaw,
            customer_phone_normalized: phoneNorm,
            customer_email: cleanEmail,
            customer_type: cleanCustomerType,
            staff_profile_id: staffProfileId,
            staff_name: staffDisplayName,
            staff_email: caller.email,
            staff_role: staffRole,
            branch: cleanBranch,
            registration_source: 'STAFF_ASSISTED',
            activation_status: 'DUPLICATE_ATTEMPT',
            notes: `Duplicate ${duplicateField} detected. ${cleanNotes}`.trim(),
          },
        }).catch(() => undefined);

        await writeAuditLog({
          action: 'STAFF_CUSTOMER_DUPLICATE_ATTEMPT',
          actorUid: staffProfileId,
          actorEmail: caller.email,
          actorRole: staffRole,
          targetType: 'customer',
          targetId: phoneNorm,
          details: `Duplicate ${duplicateField} attempt blocked for ${cleanName} (${maskPhoneDisplay(phoneNorm)})`,
        });

        res.status(409).json({
          error: 'DUPLICATE_CUSTOMER',
          duplicateField,
          message:
            duplicateField === 'phone'
              ? `A customer with phone number ${maskPhoneDisplay(cleanPhoneRaw)} is already registered on OFFNOT ENERGY.`
              : `A customer with email ${maskEmailDisplay(cleanEmail)} is already registered on OFFNOT ENERGY.`,
          existingCustomer: matched
            ? {
                displayName:
                  (matched as { display_name?: string; full_name?: string }).display_name ||
                  (matched as { full_name?: string }).full_name ||
                  'Registered Customer',
                phoneMasked: maskPhoneDisplay(String(matched.phone || cleanPhoneRaw)),
                emailMasked: maskEmailDisplay(matched.email),
                createdAt: matched.created_at || null,
              }
            : null,
        });
        return;
      }

      // 2. Check existing Auth user if email provided; otherwise create real phone/email-optional auth record WITHOUT any fake domain emails
      let authUserId: string | null = null;
      if (cleanEmail) {
        const existingAuth = await findSupabaseAuthUserByEmail(cleanEmail);
        if (existingAuth?.id) {
          authUserId = existingAuth.id;
        } else {
          // Invite/create email auth user with random high-entropy unguessable one-time token? No — Supabase Admin generate_link/invite or user creation with email_confirm: false without sharing passwords!
          const authCreateRes = await fetch(`${sb.url}/auth/v1/admin/users`, {
            method: 'POST',
            headers: buildSupabaseAdminHeaders(sb.secretKey),
            body: JSON.stringify({
              email: cleanEmail,
              email_confirm: false,
              user_metadata: {
                display_name: cleanName,
                full_name: cleanName,
                phone: cleanPhoneRaw,
                account_type: cleanCustomerType,
                registration_source: 'STAFF_ASSISTED',
              },
            }),
          }).catch(() => null);
          if (authCreateRes && authCreateRes.ok) {
            const authCreatedJson = (await authCreateRes.json().catch(() => ({}))) as { id?: string };
            if (authCreatedJson.id) authUserId = authCreatedJson.id;
          }
        }
      } else {
        // Attempt phone-only Auth user ONLY if Supabase phone auth is enabled; never synthesize @users.offnot.local!
        const phoneAuthRes = await fetch(`${sb.url}/auth/v1/admin/users`, {
          method: 'POST',
          headers: buildSupabaseAdminHeaders(sb.secretKey),
          body: JSON.stringify({
            phone: `+${phoneNorm}`,
            phone_confirm: false,
            user_metadata: {
              display_name: cleanName,
              full_name: cleanName,
              phone: cleanPhoneRaw,
              account_type: cleanCustomerType,
              registration_source: 'STAFF_ASSISTED',
            },
          }),
        }).catch(() => null);
        if (phoneAuthRes && phoneAuthRes.ok) {
          const phoneCreatedJson = (await phoneAuthRes.json().catch(() => ({}))) as { id?: string };
          if (phoneCreatedJson.id) authUserId = phoneCreatedJson.id;
        }
      }

      // 3. Persist profile (email strictly NULL if not provided!)
      const profilePayload: Record<string, unknown> = {
        ...(authUserId ? { auth_user_id: authUserId } : {}),
        display_name: cleanName,
        email: cleanEmail,
        phone: cleanPhoneRaw,
        phone_normalized: phoneNorm,
        account_type: cleanCustomerType,
        installer_network_joined: false,
        profile_completed: true,
        phone_verified: false,
        registration_source: 'STAFF_ASSISTED',
        registered_by_staff_id: staffProfileId,
        registered_branch: cleanBranch,
        default_city: cleanBranch.toLowerCase().includes('lagos') ? 'Lagos' : 'Ibadan',
        default_state: cleanBranch.toLowerCase().includes('lagos') ? 'Lagos State' : 'Oyo State',
        disabled: false,
        waitlist_status: 'ACTIVE',
      };

      const profIns = await fetchSupabaseRest<Array<{ id: string }>>('profiles?select=id', {
        method: 'POST',
        prefer: 'return=representation',
        body: profilePayload,
      });

      if (!profIns.ok || !Array.isArray(profIns.data) || !profIns.data[0]?.id) {
        res.status(500).json({
          error: 'CUSTOMER_PROFILE_CREATE_FAILED',
          message:
            isSchemaCacheMissingColumnError(profIns)
              ? 'Please apply the latest additive Supabase SQL migration before registering phone-only customers.'
              : profIns.message || 'Unable to create customer profile.',
        });
        return;
      }

      const customerProfileId = profIns.data[0].id;

      // 4. Create customer record (with fallback if legacy schema lacks notes/attribution columns)
      let custUpsertRes = await fetchSupabaseRest('customers?on_conflict=profile_id', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=minimal',
        body: {
          profile_id: customerProfileId,
          full_name: cleanName,
          email: cleanEmail,
          phone: cleanPhoneRaw,
          phone_normalized: phoneNorm,
          account_type: cleanCustomerType,
          registration_source: 'STAFF_ASSISTED',
          registered_by_staff_id: staffProfileId,
          registered_branch: cleanBranch,
          notes: cleanNotes,
        },
      });
      if (!custUpsertRes.ok && isSchemaCacheMissingColumnError(custUpsertRes)) {
        await fetchSupabaseRest('customers?on_conflict=profile_id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=minimal',
          body: {
            profile_id: customerProfileId,
            full_name: cleanName,
            email: cleanEmail,
            phone: cleanPhoneRaw,
            phone_normalized: phoneNorm,
            account_type: cleanCustomerType,
            registration_source: 'STAFF_ASSISTED',
            registered_by_staff_id: staffProfileId,
            registered_branch: cleanBranch,
          },
        }).catch(() => undefined);
      }

      // 5. Write immutable server-derived Attribution Ledger record
      const attrId = `attr_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      await fetchSupabaseRest('customer_registration_attributions', {
        method: 'POST',
        prefer: 'return=minimal',
        body: {
          id: attrId,
          customer_profile_id: customerProfileId,
          customer_name: cleanName,
          customer_phone: cleanPhoneRaw,
          customer_phone_normalized: phoneNorm,
          customer_email: cleanEmail,
          customer_type: cleanCustomerType,
          staff_profile_id: staffProfileId,
          staff_name: staffDisplayName,
          staff_email: caller.email,
          staff_role: staffRole,
          branch: cleanBranch,
          registration_source: 'STAFF_ASSISTED',
          activation_status: 'PENDING_ACTIVATION',
          notes: cleanNotes,
        },
      });

      // 6. Generate hashed expiring 6-digit OTP activation token (never stored or logged in plaintext!)
      const rawOtp = String(crypto.randomInt(100000, 1000000));
      const otpHash = hashOtpCode(rawOtp, phoneNorm, sb.secretKey);
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

      await fetchSupabaseRest(
        `customer_activation_tokens?phone_normalized=eq.${encodeURIComponent(phoneNorm)}&consumed_at=is.null`,
        {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: { consumed_at: new Date().toISOString() },
        }
      ).catch(() => undefined);

      await fetchSupabaseRest('customer_activation_tokens', {
        method: 'POST',
        prefer: 'return=minimal',
        body: {
          profile_id: customerProfileId,
          phone_normalized: phoneNorm,
          otp_hash: otpHash,
          expires_at: expiresAt,
          attempts: 0,
          max_attempts: 5,
          created_by_staff_id: staffProfileId,
        },
      });

      // 7. Dispatch customer activation message via configured SMS/Email providers
      let activationSmsSent = false;
      let activationEmailSent = false;
      const activationRelativePath = `/?route=auth`;

      if (isSmsProviderConfigured()) {
        const smsText = `Welcome to OFFNOT ENERGY, ${cleanName}! Your customer registration is recorded at offnotenergy.com.`;
        const smsOut = await dispatchServerSms({
          phoneDigits: phoneNorm,
          message: smsText,
          recipientName: cleanName,
        }).catch(() => ({ delivered: false }));
        activationSmsSent = smsOut.delivered;
      }

      if (cleanEmail && isServerEmailConfigured()) {
        const emailHtml = `
          <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">
            <h2 style="color:#047857;margin:0 0 12px;">Welcome to OFFNOT ENERGY</h2>
            <p style="color:#334155;font-size:14px;">Hello ${escapeHtml(cleanName)},</p>
            <p style="color:#334155;font-size:14px;">Your customer profile was created at our <strong>${escapeHtml(cleanBranch)}</strong> desk and recorded with OFFNOT ENERGY.</p>
          </div>
        `;
        const emailOut = await dispatchServerEmail({
          to: cleanEmail,
          subject: 'Welcome to OFFNOT ENERGY',
          html: emailHtml,
        }).catch(() => ({ delivered: false }));
        activationEmailSent = emailOut.delivered;
      }

      await writeAuditLog({
        action: 'STAFF_CUSTOMER_REGISTERED',
        actorUid: staffProfileId,
        actorEmail: caller.email,
        actorRole: staffRole,
        targetType: 'customer_profile',
        targetId: customerProfileId,
        details: `Staff ${staffDisplayName} (${staffRole}) registered ${cleanName} (${maskPhoneDisplay(phoneNorm)}) at ${cleanBranch}`,
      });

      if (!isOfficialStaffEmail(cleanEmail || '') && !isSuperAdminEmail(cleanEmail || '')) {
        await createPhase4Helpers({
          ...deps,
          getCanonicalUrl: getCanonicalCustomerUrl,
        })
          .ensureCustomerReferralCode({
            customerProfileId,
            customerEmail: cleanEmail || '',
            customerName: cleanName,
          })
          .catch(() => undefined);
      }

      res.status(201).json({
        ok: true,
        attributionId: attrId,
        customer: {
          profileId: customerProfileId,
          fullName: cleanName,
          phone: cleanPhoneRaw,
          phoneNormalized: phoneNorm,
          email: cleanEmail,
          customerType: cleanCustomerType,
          branch: cleanBranch,
          registrationSource: 'STAFF_ASSISTED',
          activationStatus: 'PENDING_ACTIVATION',
          registeredByStaffId: staffProfileId,
          registeredByName: staffDisplayName,
          registeredByRole: staffRole,
        },
        activation: {
          smsSent: activationSmsSent,
          emailSent: activationEmailSent,
          activationPath: activationRelativePath,
          deliveryNote:
            activationSmsSent || activationEmailSent
              ? 'Welcome notification dispatched to customer.'
              : 'Customer profile saved and attributed to your staff record.',
        },
      });
    } catch (err) {
      res.status(500).json({
        error: 'CUSTOMER_REGISTER_ERROR',
        message: err instanceof Error ? err.message : 'Unable to register customer.',
      });
    }
  });

  app.get('/api/staff/registrations', async (req: Request, res: Response) => {
    try {
      let caller;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }

      const idToken = (req.headers.authorization || '').slice(7).trim();
      const lookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken, {
        emailVerified: caller.emailVerified,
      });
      const activeStaff = Boolean(lookup.adminUser?.active && lookup.profile?.disabled !== true);
      const role = lookup.adminUser?.role || '';
      if (!activeStaff || !role || !lookup.profile?.id) {
        res.status(403).json({ error: 'FORBIDDEN', message: 'Active staff access required.' });
        return;
      }

      const rolePerms = await resolveEffectiveRolePermissions(role);
      const canViewAllReports =
        role === 'super_admin' || Boolean(rolePerms.canViewRegistrationReports);
      const canViewOwnRegistrations =
        canViewAllReports ||
        Boolean(rolePerms.canRegisterCustomers) ||
        (role === 'technician' && Boolean(lookup.adminUser?.can_register_customers));

      if (!canViewOwnRegistrations) {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Your role does not have access to customer registration records.',
        });
        return;
      }

      const queryPath = canViewAllReports
        ? 'customer_registration_attributions?select=*&order=created_at.desc&limit=1000'
        : `customer_registration_attributions?select=*&staff_profile_id=eq.${encodeURIComponent(lookup.profile.id)}&order=created_at.desc&limit=500`;

      const attrRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(queryPath);
      if (!attrRes.ok) {
        if (attrRes.code === 'PGRST205' || attrRes.status === 404) {
          res.json({
            ok: true,
            migrationRequired: true,
            records: [],
            summary: { total: 0, daily: 0, weekly: 0, monthly: 0, activated: 0, pending: 0, duplicateAttempts: 0 },
            staffBreakdown: [],
          });
          return;
        }
        res.status(500).json({
          error: 'FETCH_FAILED',
          message: attrRes.message || 'Unable to load registration records.',
        });
        return;
      }

      const filterBranch = typeof req.query.branch === 'string' ? req.query.branch.trim() : '';
      const filterRole = typeof req.query.role === 'string' ? req.query.role.trim() : '';
      const filterStaffId = typeof req.query.staffId === 'string' ? req.query.staffId.trim() : '';
      const filterRange = typeof req.query.range === 'string' ? req.query.range.trim() : 'all';
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

      const now = Date.now();
      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);
      const dayCutoff = startOfDay.getTime();
      const weekCutoff = now - 7 * 24 * 60 * 60 * 1000;
      const monthCutoff = now - 30 * 24 * 60 * 60 * 1000;

      const rows = (attrRes.data || []).map((r) => ({
        id: String(r.id),
        customerProfileId: r.customer_profile_id ? String(r.customer_profile_id) : undefined,
        customerName: String(r.customer_name || ''),
        customerPhone: String(r.customer_phone || ''),
        customerPhoneNormalized: String(r.customer_phone_normalized || ''),
        customerEmail: r.customer_email ? String(r.customer_email) : null,
        customerType: (r.customer_type === 'installer' ? 'installer' : 'end_user') as 'end_user' | 'installer',
        staffProfileId: r.staff_profile_id ? String(r.staff_profile_id) : null,
        staffName: String(r.staff_name || ''),
        staffEmail: String(r.staff_email || ''),
        staffRole: String(r.staff_role || ''),
        branch: String(r.branch || ''),
        registrationSource: (r.registration_source || 'STAFF_ASSISTED') as
          | 'STAFF_ASSISTED'
          | 'SELF_REGISTRATION'
          | 'WAITLIST',
        activationStatus: (r.activation_status || 'PENDING_ACTIVATION') as
          | 'PENDING_ACTIVATION'
          | 'ACTIVATED'
          | 'DUPLICATE_ATTEMPT',
        activatedAt: r.activated_at ? String(r.activated_at) : null,
        notes: String(r.notes || ''),
        createdAt: String(r.created_at || ''),
      }));

      const filtered = rows.filter((item) => {
        if (canViewAllReports) {
          if (filterBranch && item.branch.toLowerCase() !== filterBranch.toLowerCase()) return false;
          if (filterRole && item.staffRole !== filterRole) return false;
          if (filterStaffId && item.staffProfileId !== filterStaffId) return false;
        }
        if (search) {
          const hay = `${item.customerName} ${item.customerPhone} ${item.customerEmail || ''} ${item.staffName} ${item.branch}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        if (filterRange !== 'all' && item.createdAt) {
          const t = Date.parse(item.createdAt);
          if (Number.isFinite(t)) {
            if (filterRange === 'daily' && t < dayCutoff) return false;
            if (filterRange === 'weekly' && t < weekCutoff) return false;
            if (filterRange === 'monthly' && t < monthCutoff) return false;
          }
        }
        return true;
      });

      let total = 0;
      let daily = 0;
      let weekly = 0;
      let monthly = 0;
      let activated = 0;
      let pending = 0;
      let duplicateAttempts = 0;

      const byStaff = new Map<
        string,
        {
          staffProfileId: string;
          staffName: string;
          staffEmail: string;
          staffRole: string;
          branch: string;
          totalCount: number;
          dailyCount: number;
          weeklyCount: number;
          monthlyCount: number;
          activatedCount: number;
          pendingCount: number;
          duplicateAttemptCount: number;
        }
      >();

      for (const item of filtered) {
        const ts = item.createdAt ? Date.parse(item.createdAt) : 0;
        const staffKey = item.staffProfileId || item.staffEmail || 'unknown';
        if (!byStaff.has(staffKey)) {
          byStaff.set(staffKey, {
            staffProfileId: staffKey,
            staffName: item.staffName || 'Staff',
            staffEmail: item.staffEmail || '',
            staffRole: item.staffRole || '',
            branch: item.branch || '',
            totalCount: 0,
            dailyCount: 0,
            weeklyCount: 0,
            monthlyCount: 0,
            activatedCount: 0,
            pendingCount: 0,
            duplicateAttemptCount: 0,
          });
        }
        const agg = byStaff.get(staffKey)!;

        if (item.activationStatus === 'DUPLICATE_ATTEMPT') {
          duplicateAttempts += 1;
          agg.duplicateAttemptCount += 1;
          continue;
        }

        total += 1;
        agg.totalCount += 1;
        if (ts >= dayCutoff) {
          daily += 1;
          agg.dailyCount += 1;
        }
        if (ts >= weekCutoff) {
          weekly += 1;
          agg.weeklyCount += 1;
        }
        if (ts >= monthCutoff) {
          monthly += 1;
          agg.monthlyCount += 1;
        }
        if (item.activationStatus === 'ACTIVATED') {
          activated += 1;
          agg.activatedCount += 1;
        } else {
          pending += 1;
          agg.pendingCount += 1;
        }
      }

      res.json({
        ok: true,
        viewScope: canViewAllReports ? 'all' : 'own',
        records: filtered,
        summary: {
          total,
          daily,
          weekly,
          monthly,
          activated,
          pending,
          duplicateAttempts,
        },
        staffBreakdown: Array.from(byStaff.values()).sort((a, b) => b.totalCount - a.totalCount),
      });
    } catch (err) {
      res.status(500).json({
        error: 'REGISTRATIONS_FETCH_ERROR',
        message: err instanceof Error ? err.message : 'Unable to fetch registration analytics.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // PHASE 4: Phone-Registered Customer Self-Activation (OTP + Password Setup)
  // ---------------------------------------------------------------------------
  app.post('/api/auth/customer-activation/request', activationRequestLimiter, async (req: Request, res: Response) => {
    try {
      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({
          error: 'SUPABASE_SECRET_MISSING',
          message: 'Activation service temporarily unavailable.',
        });
        return;
      }

      const { phone, email } = req.body ?? {};
      const cleanPhoneRaw = typeof phone === 'string' ? phone.trim().slice(0, 32) : '';
      const phoneNorm = normalizePhoneStrict(cleanPhoneRaw, normalizePhoneE164Digits);
      if (!phoneNorm) {
        res.status(400).json({
          error: 'INVALID_PHONE',
          message: 'Please enter the WhatsApp / phone number you registered with.',
        });
        return;
      }

      const optionalEmail = typeof email === 'string' && email.trim() ? email.trim().toLowerCase().slice(0, 160) : null;
      if (optionalEmail && (!isValidEmail(optionalEmail) || isOfficialStaffEmail(optionalEmail) || isSuperAdminEmail(optionalEmail))) {
        res.status(400).json({ error: 'INVALID_EMAIL', message: 'Please enter a valid customer email address.' });
        return;
      }

      const profRes = await fetchSupabaseRest<
        Array<{ id: string; display_name?: string; email?: string | null; phone?: string; disabled?: boolean }>
      >(
        `profiles?select=id,display_name,email,phone,disabled&phone_normalized=eq.${encodeURIComponent(phoneNorm)}&limit=1`
      );

      const profile = profRes.ok && Array.isArray(profRes.data) ? profRes.data[0] : null;
      if (!profile || profile.disabled) {
        // Return generic message to prevent account enumeration
        res.json({
          ok: true,
          message: 'If your phone number is registered with OFFNOT ENERGY, an activation code has been dispatched.',
          channelAvailable: isSmsProviderConfigured() || Boolean(optionalEmail && isServerEmailConfigured()),
        });
        return;
      }

      // Exclude staff from public customer activation
      const staffCheck = await fetchSupabaseRest<Array<{ id: string }>>(
        `admin_users?select=id&profile_id=eq.${encodeURIComponent(profile.id)}&active=eq.true&limit=1`
      );
      if (staffCheck.ok && Array.isArray(staffCheck.data) && staffCheck.data.length > 0) {
        res.json({
          ok: true,
          message: 'If your phone number is registered with OFFNOT ENERGY, an activation code has been dispatched.',
        });
        return;
      }

      const targetEmail = profile.email || optionalEmail;
      const smsReady = isSmsProviderConfigured();
      const emailReady = Boolean(targetEmail && isServerEmailConfigured());

      if (!smsReady && !emailReady) {
        res.status(503).json({
          error: 'ACTIVATION_CHANNEL_UNAVAILABLE',
          message:
            'SMS OTP delivery is not active yet and no verified email delivery channel was found. Please provide your email address below or contact OFFNOT ENERGY Support on 07047053453.',
        });
        return;
      }

      const rawOtp = String(crypto.randomInt(100000, 1000000));
      const otpHash = hashOtpCode(rawOtp, phoneNorm, sb.secretKey);
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

      // Invalidate any prior unused codes for this phone number before issuing the fresh OTP
      await fetchSupabaseRest(
        `customer_activation_tokens?phone_normalized=eq.${encodeURIComponent(phoneNorm)}&consumed_at=is.null`,
        {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: { consumed_at: new Date().toISOString() },
        }
      ).catch(() => undefined);

      await fetchSupabaseRest('customer_activation_tokens', {
        method: 'POST',
        prefer: 'return=minimal',
        body: {
          profile_id: profile.id,
          phone_normalized: phoneNorm,
          otp_hash: otpHash,
          expires_at: expiresAt,
          attempts: 0,
          max_attempts: 5,
        },
      });

      if (smsReady) {
        await dispatchServerSms({
          phoneDigits: phoneNorm,
          message: `OFFNOT ENERGY activation code: ${rawOtp}. Expires in 15 minutes. Do not share this code.`,
          recipientName: profile.display_name || 'Customer',
        }).catch(() => undefined);
      }

      if (emailReady && targetEmail) {
        await dispatchServerEmail({
          to: targetEmail,
          subject: 'Your OFFNOT ENERGY Account Activation Code',
          html: `
            <div style="font-family:Arial,sans-serif;max-width:540px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">
              <h2 style="color:#047857;margin:0 0 12px;">Activate Your OFFNOT ENERGY Account</h2>
              <p style="font-size:14px;color:#334155;">Hello ${escapeHtml(profile.display_name || 'Customer')},</p>
              <p style="font-size:14px;color:#334155;">Enter the 6-digit code below on the OFFNOT ENERGY activation screen to verify your phone number and set your password:</p>
              <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;padding:16px;text-align:center;font-size:26px;font-weight:700;letter-spacing:6px;color:#0f172a;margin:16px 0;">
                ${rawOtp}
              </div>
              <p style="font-size:12px;color:#64748b;">Code expires in 15 minutes.</p>
            </div>
          `,
        }).catch(() => undefined);
      }

      res.json({
        ok: true,
        message: 'A 6-digit activation code has been sent to your registered contact channel.',
        dispatchedVia: { sms: smsReady, email: emailReady },
      });
    } catch (err) {
      res.status(500).json({
        error: 'ACTIVATION_REQUEST_ERROR',
        message: err instanceof Error ? err.message : 'Unable to send activation code.',
      });
    }
  });

  app.post('/api/auth/customer-activation/verify', activationVerifyLimiter, async (req: Request, res: Response) => {
    try {
      const sb = getSupabaseServerConfig();
      if (!sb.url || !sb.secretKey) {
        res.status(503).json({
          error: 'SUPABASE_SECRET_MISSING',
          message: 'Activation service temporarily unavailable.',
        });
        return;
      }

      const { phone, otp, newPassword, email } = req.body ?? {};
      const cleanPhoneRaw = typeof phone === 'string' ? phone.trim().slice(0, 32) : '';
      const phoneNorm = normalizePhoneStrict(cleanPhoneRaw, normalizePhoneE164Digits);
      const cleanOtp = typeof otp === 'string' ? otp.replace(/\D/g, '').slice(0, 8) : '';

      if (!phoneNorm || cleanOtp.length !== 6) {
        res.status(400).json({
          error: 'INVALID_OTP_INPUT',
          message: 'Enter your registered phone number and 6-digit activation code.',
        });
        return;
      }

      if (
        typeof newPassword !== 'string' ||
        newPassword.length < 8 ||
        !/[A-Za-z]/.test(newPassword) ||
        !/\d/.test(newPassword)
      ) {
        res.status(400).json({
          error: 'WEAK_PASSWORD',
          message: 'Password must be at least 8 characters and contain both letters and numbers.',
        });
        return;
      }

      const cleanEmail =
        typeof email === 'string' && email.trim() ? email.trim().toLowerCase().slice(0, 160) : null;
      if (cleanEmail && (!isValidEmail(cleanEmail) || isOfficialStaffEmail(cleanEmail) || isSuperAdminEmail(cleanEmail))) {
        res.status(400).json({
          error: 'INVALID_EMAIL',
          message: 'Please provide a valid email address.',
        });
        return;
      }

      const tokenRes = await fetchSupabaseRest<
        Array<{
          id: string;
          profile_id: string;
          otp_hash: string;
          expires_at: string;
          attempts: number;
          max_attempts: number;
        }>
      >(
        `customer_activation_tokens?select=id,profile_id,otp_hash,expires_at,attempts,max_attempts&phone_normalized=eq.${encodeURIComponent(phoneNorm)}&consumed_at=is.null&order=created_at.desc&limit=1`
      );

      const tokenRow = tokenRes.ok && Array.isArray(tokenRes.data) ? tokenRes.data[0] : null;
      if (!tokenRow) {
        res.status(400).json({
          error: 'OTP_NOT_FOUND',
          message: 'No active activation code found for this phone number. Request a new code.',
        });
        return;
      }

      if (Date.parse(tokenRow.expires_at) < Date.now()) {
        res.status(400).json({
          error: 'OTP_EXPIRED',
          message: 'This activation code has expired. Please request a fresh code.',
        });
        return;
      }

      if (tokenRow.attempts >= tokenRow.max_attempts) {
        res.status(429).json({
          error: 'OTP_LOCKED',
          message: 'Maximum verification attempts exceeded. Request a new activation code.',
        });
        return;
      }

      const submittedHash = hashOtpCode(cleanOtp, phoneNorm, sb.secretKey);
      const submittedBuf = Buffer.from(submittedHash, 'hex');
      const expectedBuf = Buffer.from(String(tokenRow.otp_hash || ''), 'hex');
      const match =
        submittedBuf.length > 0 &&
        submittedBuf.length === expectedBuf.length &&
        crypto.timingSafeEqual(submittedBuf, expectedBuf);

      if (!match) {
        await fetchSupabaseRest(`customer_activation_tokens?id=eq.${encodeURIComponent(tokenRow.id)}`, {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: { attempts: tokenRow.attempts + 1 },
        });
        res.status(400).json({
          error: 'INVALID_OTP',
          message: 'Incorrect activation code. Please check and try again.',
        });
        return;
      }

      const profRes = await fetchSupabaseRest<
        Array<{ id: string; auth_user_id?: string | null; email?: string | null; display_name?: string; phone?: string; account_type?: string; disabled?: boolean }>
      >(
        `profiles?select=id,auth_user_id,email,display_name,phone,account_type,disabled&id=eq.${encodeURIComponent(tokenRow.profile_id)}&limit=1`
      );
      const profile = profRes.ok && Array.isArray(profRes.data) ? profRes.data[0] : null;
      if (!profile || profile.disabled) {
        res.status(404).json({ error: 'PROFILE_NOT_FOUND', message: 'Customer profile is unavailable.' });
        return;
      }

      // Defense-in-depth: block staff accounts from customer self-activation OTP password resets
      const staffCheck = await fetchSupabaseRest<Array<{ id: string }>>(
        `admin_users?select=id&profile_id=eq.${encodeURIComponent(profile.id)}&active=eq.true&limit=1`
      );
      const profileEmailLower = (profile.email || '').trim().toLowerCase();
      if (
        (staffCheck.ok && Array.isArray(staffCheck.data) && staffCheck.data.length > 0) ||
        (profileEmailLower && (isOfficialStaffEmail(profileEmailLower) || isSuperAdminEmail(profileEmailLower)))
      ) {
        res.status(403).json({
          error: 'STAFF_ACCOUNT_BLOCKED',
          message: 'Staff accounts must reset passwords through official staff email recovery or Super Admin.',
        });
        return;
      }

      const resolvedEmail = profile.email || cleanEmail || null;
      let finalAuthUserId = profile.auth_user_id || null;

      if (finalAuthUserId) {
        const updateAuthRes = await fetch(`${sb.url}/auth/v1/admin/users/${encodeURIComponent(finalAuthUserId)}`, {
          method: 'PUT',
          headers: buildSupabaseAdminHeaders(sb.secretKey),
          body: JSON.stringify({
            password: newPassword,
            ...(resolvedEmail ? { email: resolvedEmail, email_confirm: true } : {}),
            phone: `+${phoneNorm}`,
            phone_confirm: true,
          }),
        });
        if (!updateAuthRes.ok) {
          const errJson = (await updateAuthRes.json().catch(() => ({}))) as { msg?: string; message?: string };
          res.status(400).json({
            error: 'AUTH_UPDATE_FAILED',
            message: errJson.msg || errJson.message || 'Unable to set account password.',
          });
          return;
        }
      } else {
        // Check if an unlinked non-staff Supabase Auth user already exists with this phone or email before creating
        const existingByPhone = findSupabaseAuthUserByPhone
          ? await findSupabaseAuthUserByPhone(phoneNorm)
          : null;
        const existingByEmail = resolvedEmail
          ? await findSupabaseAuthUserByEmail(resolvedEmail)
          : null;
        const existingCandidate = existingByPhone || existingByEmail;

        if (existingCandidate?.id) {
          const candEmail = (existingCandidate.email || '').trim().toLowerCase();
          if (candEmail && (isOfficialStaffEmail(candEmail) || isSuperAdminEmail(candEmail))) {
            res.status(403).json({
              error: 'STAFF_ACCOUNT_BLOCKED',
              message: 'Cannot link customer activation to a staff authentication identity.',
            });
            return;
          }
          const candAdminCheck = await fetchSupabaseRest<Array<{ id: string }>>(
            `profiles?select=id&auth_user_id=eq.${encodeURIComponent(existingCandidate.id)}&limit=1`
          );
          const linkedProfId = candAdminCheck.ok && Array.isArray(candAdminCheck.data) ? candAdminCheck.data[0]?.id : null;
          if (linkedProfId && linkedProfId !== profile.id) {
            res.status(409).json({
              error: 'AUTH_CONFLICT',
              message: 'This phone number or email is already linked to a different login profile. Contact OFFNOT Support.',
            });
            return;
          }
          const linkRes = await fetch(`${sb.url}/auth/v1/admin/users/${encodeURIComponent(existingCandidate.id)}`, {
            method: 'PUT',
            headers: buildSupabaseAdminHeaders(sb.secretKey),
            body: JSON.stringify({
              password: newPassword,
              ...(resolvedEmail ? { email: resolvedEmail, email_confirm: true } : {}),
              phone: `+${phoneNorm}`,
              phone_confirm: true,
              user_metadata: {
                display_name: profile.display_name || 'OFFNOT Customer',
                full_name: profile.display_name || 'OFFNOT Customer',
                phone: profile.phone || cleanPhoneRaw,
                account_type: profile.account_type || 'end_user',
                profile_completed: true,
              },
            }),
          });
          if (!linkRes.ok) {
            const errJson = (await linkRes.json().catch(() => ({}))) as { msg?: string; message?: string };
            res.status(400).json({
              error: 'AUTH_UPDATE_FAILED',
              message: errJson.msg || errJson.message || 'Unable to activate existing login identity.',
            });
            return;
          }
          finalAuthUserId = existingCandidate.id;
        } else if (!resolvedEmail) {
          // Create phone auth user with customer's chosen password (never synthetic @users.offnot.local)
          const createPhoneAuthRes = await fetch(`${sb.url}/auth/v1/admin/users`, {
            method: 'POST',
            headers: buildSupabaseAdminHeaders(sb.secretKey),
            body: JSON.stringify({
              phone: `+${phoneNorm}`,
              phone_confirm: true,
              password: newPassword,
              user_metadata: {
                display_name: profile.display_name || 'OFFNOT Customer',
                full_name: profile.display_name || 'OFFNOT Customer',
                phone: profile.phone || cleanPhoneRaw,
                account_type: profile.account_type || 'end_user',
                profile_completed: true,
              },
            }),
          });
          const createData = (await createPhoneAuthRes.json().catch(() => ({}))) as { id?: string; msg?: string; message?: string };
          if (!createPhoneAuthRes.ok || !createData.id) {
            res.status(400).json({
              error: 'EMAIL_REQUIRED_FOR_LOGIN',
              message:
                createData.msg ||
                createData.message ||
                'Please enter an email address alongside your code so your login credentials can be activated.',
            });
            return;
          }
          finalAuthUserId = createData.id;
        } else {
          // Create Auth identity with BOTH verified email AND verified phone so customer can sign in with either
          const createEmailAuthRes = await fetch(`${sb.url}/auth/v1/admin/users`, {
            method: 'POST',
            headers: buildSupabaseAdminHeaders(sb.secretKey),
            body: JSON.stringify({
              email: resolvedEmail,
              email_confirm: true,
              phone: `+${phoneNorm}`,
              phone_confirm: true,
              password: newPassword,
              user_metadata: {
                display_name: profile.display_name || 'OFFNOT Customer',
                full_name: profile.display_name || 'OFFNOT Customer',
                phone: profile.phone || cleanPhoneRaw,
                account_type: profile.account_type || 'end_user',
                profile_completed: true,
              },
            }),
          });
          const createData = (await createEmailAuthRes.json().catch(() => ({}))) as { id?: string; msg?: string; message?: string };
          if (!createEmailAuthRes.ok || !createData.id) {
            res.status(400).json({
              error: 'AUTH_CREATE_FAILED',
              message: createData.msg || createData.message || 'Unable to activate login account.',
            });
            return;
          }
          finalAuthUserId = createData.id;
        }
      }

      const nowIso = new Date().toISOString();
      await Promise.all([
        fetchSupabaseRest(`customer_activation_tokens?id=eq.${encodeURIComponent(tokenRow.id)}`, {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: { consumed_at: nowIso },
        }),
        fetchSupabaseRest(`profiles?id=eq.${encodeURIComponent(profile.id)}`, {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: {
            auth_user_id: finalAuthUserId,
            phone_verified: true,
            profile_completed: true,
            ...(resolvedEmail ? { email: resolvedEmail } : {}),
          },
        }),
        fetchSupabaseRest(`customers?profile_id=eq.${encodeURIComponent(profile.id)}`, {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: {
            phone_normalized: phoneNorm,
            updated_at: nowIso,
            ...(resolvedEmail ? { email: resolvedEmail } : {}),
          },
        }).catch(() => undefined),
        fetchSupabaseRest(
          `customer_registration_attributions?customer_profile_id=eq.${encodeURIComponent(profile.id)}&activation_status=eq.PENDING_ACTIVATION`,
          {
            method: 'PATCH',
            prefer: 'return=minimal',
            body: { activation_status: 'ACTIVATED', activated_at: nowIso },
          }
        ),
      ]);

      await writeAuditLog({
        action: 'CUSTOMER_PHONE_ACCOUNT_ACTIVATED',
        actorUid: profile.id,
        actorEmail: resolvedEmail || maskPhoneDisplay(phoneNorm),
        actorRole: 'customer',
        targetType: 'customer_profile',
        targetId: profile.id,
        details: `Customer completed OTP activation & password setup (${maskPhoneDisplay(phoneNorm)})`,
      });

      res.json({
        ok: true,
        activated: true,
        email: resolvedEmail,
        phone: `+${phoneNorm}`,
      });
    } catch (err) {
      res.status(500).json({
        error: 'ACTIVATION_VERIFY_ERROR',
        message: err instanceof Error ? err.message : 'Unable to complete activation.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // PHASE 3: Technician Assigned Installation/Service Jobs & Management Assign
  // ---------------------------------------------------------------------------
  app.get('/api/technician/jobs', async (req: Request, res: Response) => {
    try {
      let caller;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }

      const idToken = (req.headers.authorization || '').slice(7).trim();
      const lookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken, {
        emailVerified: caller.emailVerified,
      });

      const activeStaff = Boolean(lookup.adminUser?.active && lookup.profile?.disabled !== true);
      const role = lookup.adminUser?.role || '';
      const rolePerms = await resolveEffectiveRolePermissions(role);
      const isOperationsViewer =
        role === 'super_admin' ||
        isManagementStaffRole(role) ||
        Boolean(rolePerms.canScheduleDelivery);
      const isAuthorizedTechnician =
        role === 'technician' && Boolean(rolePerms.canViewAssignedInstallations);

      if (!activeStaff || (!isOperationsViewer && !isAuthorizedTechnician) || !lookup.profile?.id) {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Technician or authorized operations access is required.',
        });
        return;
      }

      // Strictly exclude all order financials; select only installation operational fields
      const selectCols =
        'id,order_id,user_id,package_id,scheduled_date,engineer_name,engineer_phone,status,notes,completed_at,created_at,updated_at,assigned_technician_profile_id,assigned_technician_name,service_type,progress_percent,technical_report,customer_name,customer_phone,site_address,branch';
      const queryPath =
        role === 'technician'
          ? `installation_bookings?select=${selectCols}&assigned_technician_profile_id=eq.${encodeURIComponent(lookup.profile.id)}&order=updated_at.desc`
          : `installation_bookings?select=${selectCols}&order=updated_at.desc&limit=300`;

      let jobsRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(queryPath);
      if (!jobsRes.ok && isSchemaCacheMissingColumnError(jobsRes)) {
        const baseCols = 'id,order_id,user_id,package_id,scheduled_date,engineer_name,engineer_phone,status,notes,completed_at,created_at,updated_at';
        jobsRes = await fetchSupabaseRest<Array<Record<string, unknown>>>(
          `installation_bookings?select=${baseCols}&order=updated_at.desc&limit=200`
        );
      }

      const rawJobs = jobsRes.ok && Array.isArray(jobsRes.data) ? jobsRes.data : [];

      // Enrich customer contact info strictly for the returned assigned jobs ONLY (no unrestricted list!)
      const userIds = Array.from(
        new Set(rawJobs.map((j) => (j.user_id ? String(j.user_id) : '')).filter(Boolean))
      );
      const orderIds = Array.from(
        new Set(rawJobs.map((j) => (j.order_id ? String(j.order_id) : '')).filter(Boolean))
      );
      const pkgIds = Array.from(
        new Set(rawJobs.map((j) => (j.package_id ? String(j.package_id) : '')).filter(Boolean))
      );

      const [profLookupRes, orderLookupRes, pkgLookupRes] = await Promise.all([
        userIds.length > 0
          ? fetchSupabaseRest<Array<{ id: string; display_name?: string; phone?: string; default_address?: string; default_city?: string; default_state?: string }>>(
              `profiles?select=id,display_name,phone,default_address,default_city,default_state&id=in.(${userIds.map((id) => encodeURIComponent(id)).join(',')})`
            )
          : Promise.resolve({ ok: true, data: [] }),
        orderIds.length > 0
          ? fetchSupabaseRest<Array<{ id: string; order_number?: string; customer_name?: string; customer_phone?: string; delivery_address?: string; delivery_branch?: string; package_name?: string }>>(
              `orders?select=id,order_number,customer_name,customer_phone,delivery_address,delivery_branch,package_name&id=in.(${orderIds.map((id) => encodeURIComponent(id)).join(',')})`
            )
          : Promise.resolve({ ok: true, data: [] }),
        pkgIds.length > 0
          ? fetchSupabaseRest<Array<{ id: string; name?: string }>>(
              `solar_packages?select=id,name&id=in.(${pkgIds.map((id) => encodeURIComponent(id)).join(',')})`
            )
          : Promise.resolve({ ok: true, data: [] }),
      ]);

      const profMap = new Map((profLookupRes.data || []).map((p) => [p.id, p]));
      const orderMap = new Map((orderLookupRes.data || []).map((o) => [o.id, o]));
      const pkgMap = new Map((pkgLookupRes.data || []).map((p) => [p.id, p]));

      const jobs = rawJobs.map((j) => {
        const ord = j.order_id ? orderMap.get(String(j.order_id)) : undefined;
        const prof = j.user_id ? profMap.get(String(j.user_id)) : undefined;
        const pkg = j.package_id ? pkgMap.get(String(j.package_id)) : undefined;
        const defaultSite = prof
          ? [prof.default_address, prof.default_city, prof.default_state].filter(Boolean).join(', ')
          : '';
        return {
          id: String(j.id),
          orderId: j.order_id ? String(j.order_id) : null,
          orderNumber: ord?.order_number || null,
          userId: j.user_id ? String(j.user_id) : null,
          packageId: j.package_id ? String(j.package_id) : null,
          packageName: ord?.package_name || pkg?.name || null,
          customerName: String(j.customer_name || ord?.customer_name || prof?.display_name || 'OFFNOT Customer'),
          customerPhone: String(j.customer_phone || ord?.customer_phone || prof?.phone || ''),
          siteAddress: String(j.site_address || ord?.delivery_address || defaultSite || ''),
          branch: String(j.branch || ord?.delivery_branch || ''),
          serviceType: (j.service_type || 'INSTALLATION') as 'INSTALLATION' | 'MAINTENANCE' | 'INSPECTION' | 'REPAIR',
          scheduledDate: j.scheduled_date ? String(j.scheduled_date) : null,
          status: (j.status || 'SCHEDULED') as 'LOCKED_UNPAID' | 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED',
          progressPercent: Number(j.progress_percent) || (j.status === 'COMPLETED' ? 100 : 0),
          technicalReport: String(j.technical_report || ''),
          notes: String(j.notes || ''),
          assignedTechnicianProfileId: j.assigned_technician_profile_id ? String(j.assigned_technician_profile_id) : null,
          assignedTechnicianName: String(j.assigned_technician_name || j.engineer_name || ''),
          completedAt: j.completed_at ? String(j.completed_at) : null,
          createdAt: j.created_at ? String(j.created_at) : undefined,
          updatedAt: j.updated_at ? String(j.updated_at) : undefined,
        };
      });

      res.json({ ok: true, jobs });
    } catch (err) {
      res.status(500).json({
        error: 'TECHNICIAN_JOBS_ERROR',
        message: err instanceof Error ? err.message : 'Unable to load installation jobs.',
      });
    }
  });

  app.post('/api/technician/jobs/update', async (req: Request, res: Response) => {
    try {
      let caller;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }

      const idToken = (req.headers.authorization || '').slice(7).trim();
      const lookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken, {
        emailVerified: caller.emailVerified,
      });

      const activeStaff = Boolean(lookup.adminUser?.active && lookup.profile?.disabled !== true);
      const role = lookup.adminUser?.role || '';
      const rolePerms = await resolveEffectiveRolePermissions(role);
      const canUpdateJob =
        role === 'super_admin' ||
        isManagementStaffRole(role) ||
        Boolean(rolePerms.canScheduleDelivery) ||
        (role === 'technician' && Boolean(rolePerms.canViewAssignedInstallations));
      if (!activeStaff || !lookup.profile?.id || !canUpdateJob) {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Technician or authorized operations permission required.',
        });
        return;
      }

      const { jobId, status, progressPercent, technicalReport, notes } = req.body ?? {};
      if (typeof jobId !== 'string' || !jobId.trim()) {
        res.status(400).json({ error: 'MISSING_JOB_ID', message: 'Installation job ID is required.' });
        return;
      }

      const jobRes = await fetchSupabaseRest<
        Array<{
          id: string;
          status: string;
          order_id?: string | null;
          assigned_technician_profile_id?: string | null;
        }>
      >(
        `installation_bookings?select=id,status,order_id,assigned_technician_profile_id&id=eq.${encodeURIComponent(jobId.trim())}&limit=1`
      );
      const job = jobRes.ok && Array.isArray(jobRes.data) ? jobRes.data[0] : null;
      if (!job) {
        res.status(404).json({ error: 'JOB_NOT_FOUND', message: 'Installation job not found.' });
        return;
      }

      if (role === 'technician' && job.assigned_technician_profile_id !== lookup.profile.id) {
        res.status(403).json({
          error: 'NOT_ASSIGNED',
          message: 'You can only update installations and service jobs assigned specifically to you.',
        });
        return;
      }

      if (job.status === 'LOCKED_UNPAID' && role === 'technician') {
        res.status(403).json({
          error: 'LOCKED_UNPAID',
          message: 'This order is currently locked pending full payment clearance.',
        });
        return;
      }

      const allowedStatuses = ['SCHEDULED', 'IN_PROGRESS', 'COMPLETED'];
      const nextStatus =
        typeof status === 'string' && allowedStatuses.includes(status) ? status : job.status;
      const numericProgress = Math.max(0, Math.min(100, Math.round(Number(progressPercent ?? (nextStatus === 'COMPLETED' ? 100 : 0)))));
      const cleanReport = typeof technicalReport === 'string' ? technicalReport.trim().slice(0, 2000) : undefined;
      const cleanNotes = typeof notes === 'string' ? notes.trim().slice(0, 1000) : undefined;

      const patchBody: Record<string, unknown> = {
        status: numericProgress === 100 ? 'COMPLETED' : nextStatus,
        progress_percent: nextStatus === 'COMPLETED' ? 100 : numericProgress,
        last_updated_by_profile_id: lookup.profile.id,
        ...(cleanReport !== undefined ? { technical_report: cleanReport } : {}),
        ...(cleanNotes !== undefined ? { notes: cleanNotes } : {}),
        ...(nextStatus === 'COMPLETED' || numericProgress === 100
          ? { completed_at: new Date().toISOString() }
          : {}),
      };

      const updRes = await fetchSupabaseRest(`installation_bookings?id=eq.${encodeURIComponent(job.id)}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: patchBody,
      });

      if (!updRes.ok) {
        res.status(500).json({ error: 'JOB_UPDATE_FAILED', message: updRes.message || 'Unable to update job.' });
        return;
      }

      await writeAuditLog({
        action: 'TECHNICIAN_JOB_UPDATED',
        actorUid: lookup.profile.id,
        actorEmail: caller.email,
        actorRole: role,
        targetType: 'installation_bookings',
        targetId: job.id,
        details: `Updated job ${job.id} -> status=${String(patchBody.status)}, progress=${String(patchBody.progress_percent)}%`,
      });

      res.json({ ok: true, status: patchBody.status, progressPercent: patchBody.progress_percent });
    } catch (err) {
      res.status(500).json({
        error: 'JOB_UPDATE_ERROR',
        message: err instanceof Error ? err.message : 'Unable to update installation progress.',
      });
    }
  });

  app.post('/api/admin/installations/assign', async (req: Request, res: Response) => {
    try {
      let caller;
      try {
        caller = await verifyCallerFromRequest(req);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unauthorized';
        res.status(401).json({ error: 'UNAUTHORIZED', message: msg.replace(/^UNAUTHORIZED:/, '') });
        return;
      }

      const idToken = (req.headers.authorization || '').slice(7).trim();
      const lookup = await lookupSupabaseStaffAndProfile(caller.uid, caller.email, idToken, {
        emailVerified: caller.emailVerified,
      });

      const activeStaff = Boolean(lookup.adminUser?.active && lookup.profile?.disabled !== true);
      const role = lookup.adminUser?.role || '';
      const isAllowed =
        isManagementStaffRole(role) || role === 'sales_rep' || role === 'sales_staff';
      if (!activeStaff || !isAllowed || !lookup.profile?.id) {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Management or authorized Sales access is required to assign technicians.',
        });
        return;
      }

      const {
        orderId,
        technicianProfileId,
        scheduledDate,
        serviceType,
        customerName,
        customerPhone,
        siteAddress,
        branch,
        notes,
      } = req.body ?? {};

      if (typeof technicianProfileId !== 'string' || !technicianProfileId.trim()) {
        res.status(400).json({ error: 'MISSING_TECHNICIAN', message: 'Select an active Technician to assign.' });
        return;
      }

      const techRes = await fetchSupabaseRest<
        Array<{ profile_id: string; display_name?: string; email?: string; role: string; active: boolean }>
      >(
        `admin_users?select=profile_id,display_name,email,role,active&profile_id=eq.${encodeURIComponent(technicianProfileId.trim())}&limit=1`
      );
      const tech = techRes.ok && Array.isArray(techRes.data) ? techRes.data[0] : null;
      if (!tech || !tech.active || tech.role !== 'technician') {
        res.status(400).json({
          error: 'INVALID_TECHNICIAN',
          message: 'Selected staff member is not an active Technician.',
        });
        return;
      }

      const techProfRes = await fetchSupabaseRest<Array<{ phone?: string; display_name?: string }>>(
        `profiles?select=phone,display_name&id=eq.${encodeURIComponent(tech.profile_id)}&limit=1`
      );
      const techPhone =
        (techProfRes.ok && Array.isArray(techProfRes.data) && techProfRes.data[0]?.phone) || '';
      const techName =
        tech.display_name ||
        (techProfRes.ok && Array.isArray(techProfRes.data) && techProfRes.data[0]?.display_name) ||
        tech.email ||
        'Technician';

      const cleanServiceType = ['INSTALLATION', 'MAINTENANCE', 'INSPECTION', 'REPAIR'].includes(serviceType)
        ? serviceType
        : 'INSTALLATION';

      if (typeof orderId === 'string' && orderId.trim()) {
        const cleanOrderId = orderId.trim();
        const ordRes = await fetchSupabaseRest<
          Array<{
            id: string;
            user_id: string;
            package_id?: string | null;
            customer_name?: string;
            customer_phone?: string;
            delivery_address?: string;
            delivery_branch?: string;
            outstanding_balance_ngn?: number;
            override_applied?: boolean;
          }>
        >(
          `orders?select=id,user_id,package_id,customer_name,customer_phone,delivery_address,delivery_branch,outstanding_balance_ngn,override_applied&id=eq.${encodeURIComponent(cleanOrderId)}&limit=1`
        );
        const ord = ordRes.ok && Array.isArray(ordRes.data) ? ordRes.data[0] : null;
        if (!ord) {
          res.status(404).json({ error: 'ORDER_NOT_FOUND', message: 'Order not found.' });
          return;
        }
        if (Number(ord.outstanding_balance_ngn || 0) > 0 && !ord.override_applied) {
          res.status(403).json({
            error: 'PAY_BEFORE_RELEASE',
            message: 'Pay-Before-Delivery policy prevents scheduling an unpaid order without authorized override.',
          });
          return;
        }

        const payload = {
          order_id: ord.id,
          user_id: ord.user_id,
          package_id: ord.package_id || null,
          scheduled_date: scheduledDate || new Date().toISOString().slice(0, 10),
          engineer_name: techName,
          engineer_phone: techPhone,
          assigned_technician_profile_id: tech.profile_id,
          assigned_technician_name: techName,
          assigned_by_profile_id: lookup.profile.id,
          service_type: cleanServiceType,
          customer_name: ord.customer_name || '',
          customer_phone: ord.customer_phone || '',
          site_address: ord.delivery_address || '',
          branch: ord.delivery_branch || '',
          status: 'SCHEDULED',
          notes: typeof notes === 'string' ? notes.trim().slice(0, 800) : '',
        };

        const upRes = await fetchSupabaseRest('installation_bookings?on_conflict=order_id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=minimal',
          body: payload,
        });
        if (!upRes.ok) {
          res.status(500).json({ error: 'ASSIGN_FAILED', message: upRes.message || 'Unable to assign technician.' });
          return;
        }

        await writeAuditLog({
          action: 'TECHNICIAN_ASSIGNED_TO_ORDER',
          actorUid: lookup.profile.id,
          actorEmail: caller.email,
          actorRole: role,
          targetType: 'installation_bookings',
          targetId: ord.id,
          details: `Assigned technician ${techName} to order ${ord.id}`,
        });

        res.json({ ok: true, assignedTechnicianName: techName });
        return;
      }

      // Standalone Service / Maintenance job creation
      const cleanCustName = typeof customerName === 'string' ? customerName.trim().slice(0, 120) : '';
      const cleanCustPhone = typeof customerPhone === 'string' ? customerPhone.trim().slice(0, 32) : '';
      const cleanSite = typeof siteAddress === 'string' ? siteAddress.trim().slice(0, 300) : '';
      if (!cleanCustName || !cleanSite) {
        res.status(400).json({
          error: 'MISSING_JOB_DETAILS',
          message: 'Customer name and site address are required for service/maintenance tasks.',
        });
        return;
      }

      const insJob = await fetchSupabaseRest<Array<{ id: string }>>('installation_bookings?select=id', {
        method: 'POST',
        prefer: 'return=representation',
        body: {
          scheduled_date: scheduledDate || new Date().toISOString().slice(0, 10),
          engineer_name: techName,
          engineer_phone: techPhone,
          assigned_technician_profile_id: tech.profile_id,
          assigned_technician_name: techName,
          assigned_by_profile_id: lookup.profile.id,
          service_type: cleanServiceType,
          customer_name: cleanCustName,
          customer_phone: cleanCustPhone,
          site_address: cleanSite,
          branch: typeof branch === 'string' ? branch.trim().slice(0, 80) : lookup.adminUser?.branch || 'Head Office',
          status: 'SCHEDULED',
          progress_percent: 0,
          notes: typeof notes === 'string' ? notes.trim().slice(0, 800) : '',
        },
      });
      if (!insJob.ok) {
        res.status(500).json({
          error: 'JOB_CREATE_FAILED',
          message: insJob.message || 'Unable to create service job (ensure latest SQL migration is applied).',
        });
        return;
      }

      await writeAuditLog({
        action: 'SERVICE_JOB_ASSIGNED',
        actorUid: lookup.profile.id,
        actorEmail: caller.email,
        actorRole: role,
        targetType: 'installation_bookings',
        targetId: insJob.data?.[0]?.id || cleanCustName,
        details: `Created ${cleanServiceType} job for ${cleanCustName} assigned to ${techName}`,
      });

      res.status(201).json({ ok: true, jobId: insJob.data?.[0]?.id || null });
    } catch (err) {
      res.status(500).json({
        error: 'INSTALL_ASSIGN_ERROR',
        message: err instanceof Error ? err.message : 'Unable to assign installation job.',
      });
    }
  });
}
