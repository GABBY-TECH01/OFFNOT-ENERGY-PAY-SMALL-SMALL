import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';

export interface AdminDeleteDeps {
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
    profile: { id: string; email?: string | null; disabled?: boolean } | null;
    adminUser: { role: string; active: boolean; email?: string } | null;
  }>;
  getSupabaseServerConfig: () => {
    url: string;
    publishableKey: string;
    secretKey: string;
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
  buildSupabaseAdminHeaders: (
    secretKey: string,
    extra?: Record<string, string>
  ) => Record<string, string>;
  isSchemaCacheMissingColumnError: (
    res: { ok: boolean; status: number; code?: string; message?: string },
    columnName?: string
  ) => boolean;
  fetchImpl?: typeof fetch;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function extractDeleteReason(req: Request): string {
  const bodyReason =
    req.body && typeof req.body === 'object' && typeof (req.body as { reason?: unknown }).reason === 'string'
      ? (req.body as { reason: string }).reason
      : '';
  const queryReason = typeof req.query?.reason === 'string' ? req.query.reason : '';
  return (bodyReason || queryReason).trim().slice(0, 500);
}

function isIgnorableMissingTableOrColumn(res: {
  ok: boolean;
  status: number;
  code?: string;
  message?: string;
}): boolean {
  if (res.ok) return true;
  const code = String(res.code || '').toUpperCase();
  const msg = String(res.message || '').toLowerCase();
  return (
    code === 'PGRST205' ||
    code === 'PGRST204' ||
    code === '42P01' ||
    code === '42703' ||
    res.status === 404 ||
    (msg.includes('relation') && msg.includes('does not exist')) ||
    (msg.includes('column') && msg.includes('does not exist'))
  );
}

export function registerAdminDeletionRoutes(app: Express, deps: AdminDeleteDeps) {
  const {
    verifyCallerFromRequest,
    lookupSupabaseStaffAndProfile,
    getSupabaseServerConfig,
    fetchSupabaseRest,
    buildSupabaseAdminHeaders,
    isSchemaCacheMissingColumnError,
    fetchImpl = fetch,
  } = deps;

  async function requireStrictSuperAdmin(req: Request, res: Response): Promise<{
    uid: string;
    email: string;
    profileId: string;
  } | null> {
    let caller: { uid: string; email: string; emailVerified: boolean; displayName?: string };
    try {
      caller = await verifyCallerFromRequest(req);
    } catch (authErr) {
      const msg = authErr instanceof Error ? authErr.message : 'Unauthorized';
      res.status(401).json({
        error: 'UNAUTHORIZED',
        message: msg.replace(/^UNAUTHORIZED:/, ''),
      });
      return null;
    }

    const sb = getSupabaseServerConfig();
    if (!sb.url || !sb.secretKey) {
      res.status(503).json({
        error: 'SUPABASE_NOT_CONFIGURED',
        message: 'Server-side database secret configuration is required.',
      });
      return null;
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
        message: 'Only the verified Super Admin may permanently delete accounts or test orders.',
      });
      return null;
    }

    return {
      uid: caller.uid,
      email: (caller.email || lookup.adminUser?.email || '').trim().toLowerCase(),
      profileId: lookup.profile?.id || caller.uid,
    };
  }

  async function recordImmutableDeleteAudit(params: {
    action: 'DELETE_USER_ACCOUNT' | 'DELETE_TEST_ORDER';
    actorUid: string;
    actorProfileId: string;
    actorEmail: string;
    targetType: 'user' | 'order';
    targetId: string;
    details: string;
    reason: string;
    metadata: Record<string, unknown>;
  }): Promise<{ ok: boolean; errorMessage?: string }> {
    const nowIso = new Date().toISOString();
    const auditId = `aud_del_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

    const auditRes = await fetchSupabaseRest('audit_logs', {
      method: 'POST',
      prefer: 'return=minimal',
      useSecret: true,
      body: {
        id: auditId,
        action: params.action,
        actor_uid: params.actorProfileId,
        actor_email: params.actorEmail,
        actor_role: 'super_admin',
        target_type: params.targetType,
        target_id: params.targetId,
        details: params.details.slice(0, 1500),
        reason: params.reason.slice(0, 500),
        created_at: nowIso,
      },
    });

    if (!auditRes.ok) {
      return {
        ok: false,
        errorMessage: auditRes.message || 'Unable to write required audit log before deletion.',
      };
    }

    // Also record in launch_audit_logs (best-effort across 202612120001 and 202612190001 schemas)
    const launchAuditActorId = UUID_REGEX.test(params.actorProfileId) ? params.actorProfileId : null;
    let launchRes = await fetchSupabaseRest('launch_audit_logs', {
      method: 'POST',
      prefer: 'return=minimal',
      useSecret: true,
      body: {
        action: params.action,
        actor_profile_id: launchAuditActorId,
        actor_email: params.actorEmail,
        actor_role: 'super_admin',
        notes: `${params.details} | Reason: ${params.reason}`.slice(0, 1000),
        details: params.details.slice(0, 1000),
        metadata: {
          ...params.metadata,
          actorUid: params.actorUid,
          actorProfileId: params.actorProfileId,
          reason: params.reason,
          timestamp: nowIso,
        },
        created_at: nowIso,
      },
    });
    if (!launchRes.ok && isSchemaCacheMissingColumnError(launchRes)) {
      launchRes = await fetchSupabaseRest('launch_audit_logs', {
        method: 'POST',
        prefer: 'return=minimal',
        useSecret: true,
        body: {
          action: params.action,
          actor_profile_id: launchAuditActorId,
          actor_email: params.actorEmail,
          actor_role: 'super_admin',
          notes: `${params.details} | Reason: ${params.reason}`.slice(0, 1000),
          created_at: nowIso,
        },
      });
    }

    return { ok: true };
  }

  // 1. Super-Admin-Only Permanent Account Deletion (Duplicate Customers / Pre-Launch Test Users)
  app.delete('/api/admin/users/:userId', async (req: Request, res: Response) => {
    try {
      const actor = await requireStrictSuperAdmin(req, res);
      if (!actor) return;

      const rawTargetId = String(req.params.userId || '').trim();
      if (!rawTargetId || rawTargetId.length > 128) {
        res.status(400).json({
          error: 'INVALID_USER_ID',
          message: 'A valid target user ID is required.',
        });
        return;
      }

      const reason = extractDeleteReason(req);
      if (reason.length < 3) {
        res.status(400).json({
          error: 'INVALID_REASON',
          message: 'A short deletion reason (minimum 3 characters) is required for the audit log.',
        });
        return;
      }

      if (rawTargetId === actor.uid || rawTargetId === actor.profileId) {
        res.status(400).json({
          error: 'SELF_DELETE_FORBIDDEN',
          message: 'You cannot delete your own active Super Admin account.',
        });
        return;
      }

      const sb = getSupabaseServerConfig();

      // Lookup profile by profiles.id OR profiles.auth_user_id
      let targetProfile: {
        id: string;
        auth_user_id?: string | null;
        email?: string | null;
        display_name?: string | null;
        phone?: string | null;
      } | null = null;

      if (UUID_REGEX.test(rawTargetId)) {
        const byIdRes = await fetchSupabaseRest<
          Array<{
            id: string;
            auth_user_id?: string | null;
            email?: string | null;
            display_name?: string | null;
            phone?: string | null;
          }>
        >(
          `profiles?select=id,auth_user_id,email,display_name,phone&or=(id.eq.${encodeURIComponent(rawTargetId)},auth_user_id.eq.${encodeURIComponent(rawTargetId)})&limit=1`
        );
        if (byIdRes.ok && Array.isArray(byIdRes.data) && byIdRes.data[0]) {
          targetProfile = byIdRes.data[0];
        }
      }

      let targetAuthUserId = targetProfile?.auth_user_id || (UUID_REGEX.test(rawTargetId) ? rawTargetId : '');
      let targetEmail = String(targetProfile?.email || '').trim().toLowerCase();
      let targetName = String(targetProfile?.display_name || '').trim();

      if (!targetProfile && targetAuthUserId) {
        const authLookupResp = await fetchImpl(
          `${sb.url}/auth/v1/admin/users/${encodeURIComponent(targetAuthUserId)}`,
          {
            method: 'GET',
            headers: buildSupabaseAdminHeaders(sb.secretKey),
          }
        ).catch(() => null);
        if (authLookupResp && authLookupResp.ok) {
          const authJson = (await authLookupResp.json().catch(() => ({}))) as {
            id?: string;
            email?: string;
            user_metadata?: Record<string, unknown>;
          };
          if (authJson.id) {
            targetAuthUserId = authJson.id;
            targetEmail = String(authJson.email || '').trim().toLowerCase();
            targetName = String(authJson.user_metadata?.display_name || targetEmail || 'User');
          }
        }
      }

      if (!targetProfile && !targetEmail) {
        res.status(404).json({
          error: 'USER_NOT_FOUND',
          message: 'Target user account was not found.',
        });
        return;
      }

      if (
        (targetProfile && targetProfile.id === actor.profileId) ||
        (targetAuthUserId && targetAuthUserId === actor.uid) ||
        (targetEmail && actor.email && targetEmail === actor.email)
      ) {
        res.status(400).json({
          error: 'SELF_DELETE_FORBIDDEN',
          message: 'You cannot delete your own active Super Admin account.',
        });
        return;
      }

      // Check admin_users to guard against deleting an active Super Admin and capture role in audit
      let targetStaffRole = '';
      if (targetProfile || targetEmail) {
        const orFilters: string[] = [];
        if (targetProfile?.id) orFilters.push(`profile_id.eq.${encodeURIComponent(targetProfile.id)}`);
        if (targetEmail) orFilters.push(`email.ilike.${encodeURIComponent(targetEmail)}`);
        if (orFilters.length > 0) {
          const staffCheck = await fetchSupabaseRest<Array<{ id: string; role?: string; active?: boolean }>>(
            `admin_users?select=id,role,active&or=(${orFilters.join(',')})&limit=1`
          );
          const staffRow = staffCheck.ok && Array.isArray(staffCheck.data) ? staffCheck.data[0] : null;
          if (staffRow?.role) {
            targetStaffRole = staffRow.role;
            if (staffRow.role === 'super_admin' && staffRow.active !== false) {
              res.status(403).json({
                error: 'PROTECTED_SUPER_ADMIN',
                message: 'Active Super Admin accounts cannot be deleted through this endpoint.',
              });
              return;
            }
          }
        }
      }

      // Preserve order & payment accountability: prevent accidental cascade on accounts with active/recorded orders
      if (targetProfile?.id) {
        const ordersRes = await fetchSupabaseRest<Array<{ id: string; order_number?: string }>>(
          `orders?select=id,order_number&user_id=eq.${encodeURIComponent(targetProfile.id)}&limit=5`
        );
        if (ordersRes.ok && Array.isArray(ordersRes.data) && ordersRes.data.length > 0) {
          const nums = ordersRes.data.map((o) => o.order_number || o.id).join(', ');
          res.status(409).json({
            error: 'USER_HAS_LINKED_ORDERS',
            message: `This user still has linked order record(s) (${nums}). Delete any pre-launch test orders from the Orders tab first, or suspend the account instead.`,
          });
          return;
        }
      }

      const timestamp = new Date().toISOString();
      const targetDisplay = targetEmail || targetName || rawTargetId;

      // Record immutable audit BEFORE deletion
      const auditResult = await recordImmutableDeleteAudit({
        action: 'DELETE_USER_ACCOUNT',
        actorUid: actor.uid,
        actorProfileId: actor.profileId,
        actorEmail: actor.email,
        targetType: 'user',
        targetId: targetProfile?.id || targetAuthUserId || rawTargetId,
        details: `Super Admin permanently deleted user account ${targetName || targetDisplay} (${targetEmail || 'no email'}) [profileId=${targetProfile?.id || 'none'}, authUserId=${targetAuthUserId || 'none'}${targetStaffRole ? `, staffRole=${targetStaffRole}` : ''}].`,
        reason,
        metadata: {
          targetUserId: rawTargetId,
          targetProfileId: targetProfile?.id || null,
          targetAuthUserId: targetAuthUserId || null,
          targetEmail: targetEmail || null,
          targetDisplayName: targetName || null,
          targetStaffRole: targetStaffRole || null,
        },
      });
      if (!auditResult.ok) {
        res.status(500).json({
          error: 'AUDIT_LOG_FAILED',
          message: auditResult.errorMessage || 'Audit log write failed; deletion aborted.',
        });
        return;
      }

      // Safely unlink historical attribution, referral, and audit references (preserving history!)
      if (targetProfile?.id) {
        const encProf = encodeURIComponent(targetProfile.id);

        const unlinkPatches: Array<{ path: string; body: Record<string, unknown> }> = [
          { path: `customer_referral_codes?customer_profile_id=eq.${encProf}`, body: { customer_profile_id: null } },
          { path: `customer_registration_attributions?customer_profile_id=eq.${encProf}`, body: { customer_profile_id: null } },
          { path: `customer_registration_attributions?staff_profile_id=eq.${encProf}`, body: { staff_profile_id: null } },
          { path: `customer_registration_attributions?referrer_profile_id=eq.${encProf}`, body: { referrer_profile_id: null } },
          { path: `staff_referral_codes?staff_profile_id=eq.${encProf}`, body: { staff_profile_id: null, is_active: false } },
          { path: `staff_referral_codes?created_by=eq.${encProf}`, body: { created_by: null } },
          { path: `staff_referral_codes?deactivated_by=eq.${encProf}`, body: { deactivated_by: null } },
          { path: `product_change_requests?requested_by_profile_id=eq.${encProf}`, body: { requested_by_profile_id: null } },
          { path: `product_change_requests?reviewed_by_profile_id=eq.${encProf}`, body: { reviewed_by_profile_id: null } },
          { path: `pricing_rate_audit_logs?actor_profile_id=eq.${encProf}`, body: { actor_profile_id: null } },
          { path: `payment_verification_audit?staff_profile_id=eq.${encProf}`, body: { staff_profile_id: null } },
          { path: `launch_audit_logs?actor_profile_id=eq.${encProf}`, body: { actor_profile_id: null } },
          { path: `installation_assignments?customer_profile_id=eq.${encProf}`, body: { customer_profile_id: null } },
          { path: `installation_assignments?technician_profile_id=eq.${encProf}`, body: { technician_profile_id: null } },
          { path: `installation_assignments?assigned_by_profile_id=eq.${encProf}`, body: { assigned_by_profile_id: null } },
          { path: `installation_bookings?assigned_technician_profile_id=eq.${encProf}`, body: { assigned_technician_profile_id: null } },
          { path: `installation_bookings?assigned_by_profile_id=eq.${encProf}`, body: { assigned_by_profile_id: null } },
          { path: `installation_bookings?last_updated_by_profile_id=eq.${encProf}`, body: { last_updated_by_profile_id: null } },
          { path: `inventory?updated_by=eq.${encProf}`, body: { updated_by: null } },
          { path: `delivery_records?updated_by=eq.${encProf}`, body: { updated_by: null } },
          { path: `solar_packages?assigned_user_id=eq.${encProf}`, body: { assigned_user_id: null } },
          { path: `profiles?registered_by_staff_id=eq.${encProf}`, body: { registered_by_staff_id: null } },
          { path: `customers?registered_by_staff_id=eq.${encProf}`, body: { registered_by_staff_id: null } },
        ];

        for (const item of unlinkPatches) {
          const patchRes = await fetchSupabaseRest(item.path, {
            method: 'PATCH',
            prefer: 'return=minimal',
            useSecret: true,
            body: item.body,
          });
          if (!patchRes.ok && !isIgnorableMissingTableOrColumn(patchRes)) {
            res.status(500).json({
              error: 'USER_UNLINK_FAILED',
              message: patchRes.message || 'Unable to unlink historical references before deleting user.',
            });
            return;
          }
        }

        // Remove user-owned disposable rows before deleting profile
        const ownedCleanupPaths = [
          `customer_activation_tokens?profile_id=eq.${encProf}`,
          `saved_addresses?user_id=eq.${encProf}`,
          `notifications?user_id=eq.${encProf}`,
          `reviews?user_id=eq.${encProf}`,
          `launch_notification_jobs?user_id=eq.${encProf}`,
          `launch_notification_jobs?profile_id=eq.${encProf}`,
          `customers?profile_id=eq.${encProf}`,
          `admin_users?profile_id=eq.${encProf}`,
        ];
        for (const delPath of ownedCleanupPaths) {
          const delRes = await fetchSupabaseRest(delPath, {
            method: 'DELETE',
            prefer: 'return=minimal',
            useSecret: true,
          });
          if (!delRes.ok && !isIgnorableMissingTableOrColumn(delRes)) {
            res.status(500).json({
              error: 'USER_CLEANUP_FAILED',
              message: delRes.message || 'Unable to clean up account child records.',
            });
            return;
          }
        }

        const profDelRes = await fetchSupabaseRest(`profiles?id=eq.${encProf}`, {
          method: 'DELETE',
          prefer: 'return=minimal',
          useSecret: true,
        });
        if (!profDelRes.ok) {
          res.status(500).json({
            error: 'PROFILE_DELETE_FAILED',
            message: profDelRes.message || 'Unable to delete user profile record.',
          });
          return;
        }
      }

      if (targetAuthUserId) {
        const authDelResp = await fetchImpl(
          `${sb.url}/auth/v1/admin/users/${encodeURIComponent(targetAuthUserId)}`,
          {
            method: 'DELETE',
            headers: buildSupabaseAdminHeaders(sb.secretKey),
          }
        );
        if (!authDelResp.ok && authDelResp.status !== 404) {
          const authErr = (await authDelResp.json().catch(() => ({}))) as {
            msg?: string;
            message?: string;
          };
          res.status(502).json({
            error: 'AUTH_DELETE_FAILED',
            message:
              authErr.msg ||
              authErr.message ||
              'Profile removed, but Supabase Auth deletion failed.',
          });
          return;
        }
      }

      res.json({
        ok: true,
        deletedUserId: targetProfile?.id || rawTargetId,
        deletedAuthUserId: targetAuthUserId || null,
        deletedEmail: targetEmail || null,
        deletedAt: timestamp,
      });
    } catch (err) {
      res.status(500).json({
        error: 'DELETE_USER_ERROR',
        message: err instanceof Error ? err.message : 'Unable to delete user account.',
      });
    }
  });

  // 2. Super-Admin-Only Permanent Order Deletion (Pre-Launch Test Orders Cleanup)
  app.delete('/api/admin/orders/:orderId', async (req: Request, res: Response) => {
    try {
      const actor = await requireStrictSuperAdmin(req, res);
      if (!actor) return;

      const rawOrderId = String(req.params.orderId || '').trim();
      if (!rawOrderId || rawOrderId.length > 128) {
        res.status(400).json({
          error: 'INVALID_ORDER_ID',
          message: 'A valid order ID is required.',
        });
        return;
      }

      const reason = extractDeleteReason(req);
      if (reason.length < 3) {
        res.status(400).json({
          error: 'INVALID_REASON',
          message: 'A short deletion reason (minimum 3 characters) is required for the audit log.',
        });
        return;
      }

      const encOrderId = encodeURIComponent(rawOrderId);
      const ordRes = await fetchSupabaseRest<
        Array<{
          id: string;
          order_number?: string;
          user_id?: string;
          customer_name?: string;
          customer_email?: string;
          total_amount_ngn?: number;
          amount_paid_ngn?: number;
          order_status?: string;
          payment_status?: string;
        }>
      >(
        `orders?select=id,order_number,user_id,customer_name,customer_email,total_amount_ngn,amount_paid_ngn,order_status,payment_status&id=eq.${encOrderId}&limit=1`
      );

      if (!ordRes.ok) {
        res.status(500).json({
          error: 'ORDER_LOOKUP_FAILED',
          message: ordRes.message || 'Unable to verify target order.',
        });
        return;
      }

      const orderRow = Array.isArray(ordRes.data) ? ordRes.data[0] : null;
      if (!orderRow) {
        res.status(404).json({
          error: 'ORDER_NOT_FOUND',
          message: 'Target order was not found.',
        });
        return;
      }

      const orderNumber = String(orderRow.order_number || orderRow.id);
      const totalAmountNgn = Number(orderRow.total_amount_ngn) || 0;
      const amountPaidNgn = Number(orderRow.amount_paid_ngn) || 0;
      const orderStatus = String(orderRow.order_status || 'AWAITING_PAYMENT');
      const timestamp = new Date().toISOString();

      // Record immutable audit BEFORE deleting order or child records
      const auditResult = await recordImmutableDeleteAudit({
        action: 'DELETE_TEST_ORDER',
        actorUid: actor.uid,
        actorProfileId: actor.profileId,
        actorEmail: actor.email,
        targetType: 'order',
        targetId: orderRow.id,
        details: `Super Admin permanently deleted order ${orderNumber} (${orderRow.customer_name || 'Customer'}, total ₦${totalAmountNgn.toLocaleString('en-NG')}, paid ₦${amountPaidNgn.toLocaleString('en-NG')}, status ${orderStatus}).`,
        reason,
        metadata: {
          orderId: orderRow.id,
          orderNumber,
          userId: orderRow.user_id || null,
          customerEmail: orderRow.customer_email || null,
          totalAmountNgn,
          amountPaidNgn,
          orderStatus,
          paymentStatus: orderRow.payment_status || null,
        },
      });
      if (!auditResult.ok) {
        res.status(500).json({
          error: 'AUDIT_LOG_FAILED',
          message: auditResult.errorMessage || 'Audit log write failed; order deletion aborted.',
        });
        return;
      }

      // Preserve notifications (unlink order_id) & clean only this specific order's linked child rows
      const notifUnlink = await fetchSupabaseRest(`notifications?order_id=eq.${encOrderId}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        useSecret: true,
        body: { order_id: null },
      });
      if (!notifUnlink.ok && !isIgnorableMissingTableOrColumn(notifUnlink)) {
        res.status(500).json({
          error: 'ORDER_UNLINK_FAILED',
          message: notifUnlink.message || 'Unable to unlink notifications from order.',
        });
        return;
      }

      const childDeletePaths = [
        `payment_verification_audit?order_id=eq.${encOrderId}`,
        `refund_requests?order_id=eq.${encOrderId}`,
        `payment_transactions?order_id=eq.${encOrderId}`,
        `instalment_payments?order_id=eq.${encOrderId}`,
        `instalment_plans?order_id=eq.${encOrderId}`,
        `delivery_records?order_id=eq.${encOrderId}`,
        `installation_assignments?order_id=eq.${encOrderId}`,
        `installation_bookings?order_id=eq.${encOrderId}`,
        `order_items?order_id=eq.${encOrderId}`,
      ];

      for (const delPath of childDeletePaths) {
        const delRes = await fetchSupabaseRest(delPath, {
          method: 'DELETE',
          prefer: 'return=minimal',
          useSecret: true,
        });
        if (!delRes.ok && !isIgnorableMissingTableOrColumn(delRes)) {
          res.status(500).json({
            error: 'ORDER_CHILD_DELETE_FAILED',
            message: delRes.message || `Unable to remove linked order records (${delPath.split('?')[0]}).`,
          });
          return;
        }
      }

      const ordDelRes = await fetchSupabaseRest(`orders?id=eq.${encOrderId}`, {
        method: 'DELETE',
        prefer: 'return=minimal',
        useSecret: true,
      });
      if (!ordDelRes.ok) {
        res.status(500).json({
          error: 'ORDER_DELETE_FAILED',
          message: ordDelRes.message || 'Unable to delete order record.',
        });
        return;
      }

      res.json({
        ok: true,
        deletedOrderId: orderRow.id,
        deletedOrderNumber: orderNumber,
        deletedAt: timestamp,
      });
    } catch (err) {
      res.status(500).json({
        error: 'DELETE_ORDER_ERROR',
        message: err instanceof Error ? err.message : 'Unable to delete order.',
      });
    }
  });
}
