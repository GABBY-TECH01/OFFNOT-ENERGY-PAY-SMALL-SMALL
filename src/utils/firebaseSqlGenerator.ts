import {
  OFFNOT_SCHEMA_PART_1_TABLES_SQL,
  OFFNOT_SCHEMA_PART_2_RLS_SQL,
  OFFNOT_SCHEMA_PART_3_RPCS_SEED_SQL,
  OFFNOT_SUPABASE_SCHEMA_SQL,
} from './supabaseSchemaSql';

export interface SqlEditorBatch {
  label: string;
  description: string;
  sql: string;
  bytes: number;
}

export interface FirebaseBackupInput {
  source?: string;
  exportedAt?: string;
  users?: Array<Record<string, unknown>>;
  savedAddresses?: Array<Record<string, unknown>>;
  staff?: Array<Record<string, unknown>>;
  rolePermissions?: Array<Record<string, unknown>>;
  products?: Array<Record<string, unknown>>;
  packages?: Array<Record<string, unknown>>;
  orders?: Array<Record<string, unknown>>;
  payments?: Array<Record<string, unknown>>;
  refunds?: Array<Record<string, unknown>>;
  notifications?: Array<Record<string, unknown>>;
  reviews?: Array<Record<string, unknown>>;
  inquiries?: Array<Record<string, unknown>>;
  banners?: Array<Record<string, unknown>>;
  featuredSections?: Array<Record<string, unknown>>;
  flashSales?: Array<Record<string, unknown>>;
  auditLogs?: Array<Record<string, unknown>>;
  settings?: Array<Record<string, unknown>>;
}

function hashHex32(seed: string): string {
  // Deterministic 128-bit hash formatted as valid UUID v4 (works identically in browser & Node)
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  let h3 = 0x85ebca6b;
  let h4 = 0xc2b2ae35;
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
    h3 = Math.imul(h3 ^ (ch * 31), 0xc2b2ae35) >>> 0;
    h4 = Math.imul(h4 ^ (ch ^ (i << 3)), 0x27d4eb2f) >>> 0;
  }
  const hex =
    h1.toString(16).padStart(8, '0') +
    h2.toString(16).padStart(8, '0') +
    h3.toString(16).padStart(8, '0') +
    h4.toString(16).padStart(8, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function sqlStr(val: unknown, maxLen?: number): string {
  let s = String(val ?? '').replace(/\0/g, '');
  if (typeof maxLen === 'number' && s.length > maxLen) {
    s = s.slice(0, maxLen);
  }
  return `'${s.replace(/'/g, "''")}'`;
}

function sqlNullableStr(val: unknown, maxLen?: number): string {
  if (val === null || val === undefined || String(val).trim() === '') return 'NULL';
  return sqlStr(val, maxLen);
}

function sqlInt(val: unknown, min = 0, max?: number): number {
  const n = Math.round(Number(val) || 0);
  const clampedMin = Math.max(min, n);
  return typeof max === 'number' ? Math.min(max, clampedMin) : clampedMin;
}

function sqlNum(val: unknown, min?: number, max?: number): string {
  const n = Number(val);
  if (!Number.isFinite(n)) return 'NULL';
  let out = n;
  if (typeof min === 'number') out = Math.max(min, out);
  if (typeof max === 'number') out = Math.min(max, out);
  return Number(out.toFixed(2)).toString();
}

function sqlBool(val: unknown): string {
  return val ? 'true' : 'false';
}

function toIsoOrNull(val: unknown): string | null {
  if (!val) return null;
  if (typeof val === 'string' || typeof val === 'number') {
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof val === 'object' && val !== null) {
    if ('toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
      const d = (val as { toDate: () => Date }).toDate();
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
    if ('seconds' in val) {
      const d = new Date(Number((val as { seconds: number }).seconds) * 1000);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
    if ('_seconds' in val) {
      const d = new Date(Number((val as { _seconds: number })._seconds) * 1000);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
  }
  return null;
}

function sqlTs(val: unknown, fallbackIso?: string): string {
  const iso = toIsoOrNull(val) || fallbackIso || null;
  return iso ? `${sqlStr(iso)}::timestamptz` : 'NULL';
}

function sqlDate(val: unknown, fallbackIso?: string): string {
  const iso = toIsoOrNull(val) || fallbackIso || null;
  return iso ? `${sqlStr(iso.slice(0, 10))}::date` : 'NULL';
}

function sqlJsonb(val: unknown): string {
  return `${sqlStr(JSON.stringify(val ?? {}))}::jsonb`;
}

function sqlIntArray(val: unknown, fallback = [1, 2, 3, 4]): string {
  const arr = Array.isArray(val)
    ? Array.from(new Set(val.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 4))).sort(
        (a, b) => a - b
      )
    : [];
  const finalArr = arr.length > 0 ? arr : fallback;
  return `array[${finalArr.join(',')}]::integer[]`;
}

function slugCategoryId(categoryName: string): string {
  return (
    'cat-' +
    (categoryName || 'solar-accessories')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
  );
}

function profileLookupExpr(firebaseUid?: string | null, email?: string | null): string {
  const uid = (firebaseUid || '').trim();
  const cleanEmail = (email || '').trim().toLowerCase();
  const fallbackUuid = hashHex32(`profile:${uid || cleanEmail || 'unknown'}`);
  if (uid && cleanEmail) {
    return `coalesce((select id from public.profiles where firebase_uid = ${sqlStr(uid)} limit 1), (select id from public.profiles where lower(email) = lower(${sqlStr(cleanEmail)}) limit 1), ${sqlStr(fallbackUuid)}::uuid)`;
  }
  if (uid) {
    return `coalesce((select id from public.profiles where firebase_uid = ${sqlStr(uid)} limit 1), ${sqlStr(fallbackUuid)}::uuid)`;
  }
  if (cleanEmail) {
    return `coalesce((select id from public.profiles where lower(email) = lower(${sqlStr(cleanEmail)}) limit 1), ${sqlStr(fallbackUuid)}::uuid)`;
  }
  return `${sqlStr(fallbackUuid)}::uuid`;
}

function stripLargeBase64FromJson(val: unknown): unknown {
  if (typeof val === 'string') {
    return /^data:image\//i.test(val) && val.length > 1000 ? '' : val;
  }
  if (Array.isArray(val)) return val.map(stripLargeBase64FromJson);
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = stripLargeBase64FromJson(v);
    }
    return out;
  }
  return val;
}

export function generateSupabaseMigrationSql(
  backup: FirebaseBackupInput,
  options?: { includeSchema?: boolean; omitInlineBase64Images?: boolean }
): string {
  const includeSchema = options?.includeSchema !== false;
  const omitBase64 = options?.omitInlineBase64Images === true;
  const sqlImageStr = (val: unknown, fallback = ''): string => {
    const raw = String(val ?? fallback);
    if (omitBase64 && /^data:image\//i.test(raw) && raw.length > 1000) {
      return sqlStr(fallback);
    }
    return sqlStr(raw);
  };
  const lines: string[] = [];
  const generatedAt = new Date().toISOString();

  lines.push('-- ============================================================================');
  lines.push('-- OFFNOT ENERGY — Firebase Firestore to Supabase PostgreSQL Data Migration');
  lines.push(`-- Generated: ${generatedAt}`);
  lines.push(`-- Source: ${backup.source || 'firebase_firestore'}`);
  lines.push(
    includeSchema
      ? '-- Self-Contained & Idempotent: Creates schema, RLS, RPCs, buckets & migrates data'
      : '-- Data-Only Migration: Run after Schema Parts 1–3'
  );
  lines.push('-- ============================================================================');
  lines.push('');

  if (includeSchema) {
    lines.push(OFFNOT_SUPABASE_SCHEMA_SQL.trim());
    lines.push('');
  }

  lines.push('BEGIN;');
  lines.push('');

  // 1. Store Settings
  const settingsDocs = Array.isArray(backup.settings) ? backup.settings : [];
  if (settingsDocs.length > 0) {
    const s = settingsDocs.find((d) => String(d.id || '') === 'storeConfig') || settingsDocs[0];
    if (s) {
      lines.push('-- 1. STORE SETTINGS');
      lines.push(`INSERT INTO public.store_settings (
  id, allowed_durations, default_initial_deposit_percent, default_admin_charge_percent,
  monthly_markup_percent, min_product_instalment_ngn, grace_period_days,
  auto_payment_reminders, reminder_days_before_due, payment_reminder_template,
  bank_name, bank_account_name, bank_account_number,
  support_phone, support_whatsapp, support_email, company_tagline,
  social_links, branches, instalment_terms, warranty_policy, return_policy,
  privacy_policy, terms_and_conditions, auto_happy_new_month, happy_new_month_message,
  last_new_month_sent, logo_url, favicon_url, app_icon_url, hero_config,
  auto_whatsapp_welcome, whatsapp_provider, whatsapp_phone_number_id,
  whatsapp_sender_id, whatsapp_welcome_template
) VALUES (
  'storeConfig',
  ${sqlIntArray(s.allowedDurations, [1, 2, 3, 4])},
  ${sqlNum(s.defaultInitialDepositPercent ?? 40, 0, 90)},
  ${sqlNum(s.defaultAdminChargePercent ?? 0, 0, 50)},
  ${sqlNum(s.monthlyMarkupPercent ?? 3, 0, 50)},
  ${sqlInt(s.minProductInstalmentNgn ?? 100000, 0)},
  ${sqlInt(s.gracePeriodDays ?? 5, 0)},
  ${sqlBool(s.autoPaymentReminders !== false)},
  ${sqlInt(s.reminderDaysBeforeDue ?? 3, 0)},
  ${sqlStr(s.paymentReminderTemplate ?? '')},
  ${sqlStr(s.bankName ?? 'GTBank')},
  ${sqlStr(s.bankAccountName ?? 'OFFNOT ENERGY NIGERIA')},
  ${sqlStr(s.bankAccountNumber ?? '')},
  ${sqlStr(s.supportPhone ?? '07047053453')},
  ${sqlStr(s.supportWhatsapp ?? '2347047053453')},
  ${sqlStr(s.supportEmail ?? 'offnotenergy@gmail.com')},
  ${sqlStr(s.companyTagline ?? 'CLEAN ENERGY, STRONGER TOMORROW')},
  ${sqlJsonb(Array.isArray(s.socialLinks) ? s.socialLinks : [])},
  ${sqlJsonb(Array.isArray(s.branches) ? s.branches : [])},
  ${sqlStr(s.instalmentTerms ?? '')},
  ${sqlStr(s.warrantyPolicy ?? '')},
  ${sqlStr(s.returnPolicy ?? '')},
  ${sqlStr(s.privacyPolicy ?? '')},
  ${sqlStr(s.termsAndConditions ?? '')},
  ${sqlBool(s.autoHappyNewMonth !== false)},
  ${sqlStr(s.happyNewMonthMessage ?? '')},
  ${sqlStr(s.lastNewMonthSent ?? '')},
  ${sqlImageStr(s.logoUrl, '/assets/offnot-logo.jpg')},
  ${sqlImageStr(s.faviconUrl, '/assets/offnot-logo.jpg')},
  ${sqlImageStr(s.appIconUrl, '/pwa-512x512.png')},
  ${sqlJsonb(
    s.heroConfig && typeof s.heroConfig === 'object'
      ? omitBase64
        ? stripLargeBase64FromJson(s.heroConfig)
        : s.heroConfig
      : {}
  )},
  ${sqlBool(s.autoWhatsAppWelcome !== false)},
  ${sqlStr(s.whatsAppProvider ?? 'meta_cloud')},
  ${sqlStr(s.whatsAppPhoneNumberId ?? '')},
  ${sqlStr(s.whatsAppSenderId ?? 'OFFNOT ENERGY')},
  ${sqlStr(s.whatsAppWelcomeTemplate ?? '')}
)
ON CONFLICT (id) DO UPDATE SET
  allowed_durations = EXCLUDED.allowed_durations,
  default_initial_deposit_percent = EXCLUDED.default_initial_deposit_percent,
  default_admin_charge_percent = EXCLUDED.default_admin_charge_percent,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  min_product_instalment_ngn = EXCLUDED.min_product_instalment_ngn,
  grace_period_days = EXCLUDED.grace_period_days,
  auto_payment_reminders = EXCLUDED.auto_payment_reminders,
  reminder_days_before_due = EXCLUDED.reminder_days_before_due,
  payment_reminder_template = EXCLUDED.payment_reminder_template,
  bank_name = EXCLUDED.bank_name,
  bank_account_name = EXCLUDED.bank_account_name,
  bank_account_number = EXCLUDED.bank_account_number,
  support_phone = EXCLUDED.support_phone,
  support_whatsapp = EXCLUDED.support_whatsapp,
  support_email = EXCLUDED.support_email,
  company_tagline = EXCLUDED.company_tagline,
  social_links = EXCLUDED.social_links,
  branches = EXCLUDED.branches,
  instalment_terms = EXCLUDED.instalment_terms,
  warranty_policy = EXCLUDED.warranty_policy,
  return_policy = EXCLUDED.return_policy,
  privacy_policy = EXCLUDED.privacy_policy,
  terms_and_conditions = EXCLUDED.terms_and_conditions,
  auto_happy_new_month = EXCLUDED.auto_happy_new_month,
  happy_new_month_message = EXCLUDED.happy_new_month_message,
  last_new_month_sent = EXCLUDED.last_new_month_sent,
  logo_url = EXCLUDED.logo_url,
  favicon_url = EXCLUDED.favicon_url,
  app_icon_url = EXCLUDED.app_icon_url,
  hero_config = EXCLUDED.hero_config,
  auto_whatsapp_welcome = EXCLUDED.auto_whatsapp_welcome,
  whatsapp_provider = EXCLUDED.whatsapp_provider,
  whatsapp_phone_number_id = EXCLUDED.whatsapp_phone_number_id,
  whatsapp_sender_id = EXCLUDED.whatsapp_sender_id,
  whatsapp_welcome_template = EXCLUDED.whatsapp_welcome_template,
  updated_at = now();`);
      lines.push('');
    }
  }

  // 2. Role Permissions
  const rolePerms = Array.isArray(backup.rolePermissions) ? backup.rolePermissions : [];
  if (rolePerms.length > 0) {
    const validRoles = new Set([
      'super_admin',
      'ceo',
      'managing_director',
      'manager',
      'sales_rep',
      'sales_staff',
      'accounts_staff',
    ]);
    const validRows = rolePerms.filter((r) => validRoles.has(String(r.role || r.id || '')));
    if (validRows.length > 0) {
      lines.push('-- 2. ROLE PERMISSIONS');
      for (const rp of validRows) {
        const role = String(rp.role || rp.id);
        lines.push(`INSERT INTO public.role_permissions (
  role, can_manage_products, can_manage_packages, can_approve_instalments,
  can_verify_payments, can_schedule_delivery, can_override_delivery_lock,
  can_manage_staff, can_edit_settings
) VALUES (
  ${sqlStr(role)},
  ${sqlBool(rp.canManageProducts)},
  ${sqlBool(rp.canManagePackages)},
  ${sqlBool(rp.canApproveInstalments)},
  ${sqlBool(rp.canVerifyPayments)},
  ${sqlBool(rp.canScheduleDelivery)},
  ${sqlBool(rp.canOverrideDeliveryLock)},
  ${sqlBool(rp.canManageStaff)},
  ${sqlBool(rp.canEditSettings)}
)
ON CONFLICT (role) DO UPDATE SET
  can_manage_products = EXCLUDED.can_manage_products,
  can_manage_packages = EXCLUDED.can_manage_packages,
  can_approve_instalments = EXCLUDED.can_approve_instalments,
  can_verify_payments = EXCLUDED.can_verify_payments,
  can_schedule_delivery = EXCLUDED.can_schedule_delivery,
  can_override_delivery_lock = EXCLUDED.can_override_delivery_lock,
  can_manage_staff = EXCLUDED.can_manage_staff,
  can_edit_settings = EXCLUDED.can_edit_settings,
  updated_at = now();`);
      }
      lines.push('');
    }
  }

  // 3. Profiles & Customers (collated from users, orders, staff)
  const rawUsers = Array.isArray(backup.users) ? backup.users : [];
  const rawOrders = Array.isArray(backup.orders) ? backup.orders : [];
  const rawStaff = Array.isArray(backup.staff) ? backup.staff : [];

  const orderStatsByUid = new Map<string, { count: number; spent: number }>();
  for (const o of rawOrders) {
    const uid = String(o.userId || '');
    if (!uid) continue;
    const prev = orderStatsByUid.get(uid) || { count: 0, spent: 0 };
    if (!['CANCELLED', 'REJECTED', 'REFUNDED'].includes(String(o.orderStatus || ''))) {
      prev.count += 1;
      prev.spent += sqlInt(o.amountPaidNgn, 0);
    }
    orderStatsByUid.set(uid, prev);
  }

  interface MergedUser {
    uid: string;
    email: string;
    displayName: string;
    phone: string;
    accountType: 'end_user' | 'installer';
    installerNetworkJoined: boolean;
    defaultAddress: string;
    defaultCity: string;
    defaultState: string;
    disabled: boolean;
    suspendedAt: unknown;
    suspendedReason: string;
    createdAt: unknown;
  }

  const userByUid = new Map<string, MergedUser>();
  const userByEmail = new Map<string, MergedUser>();

  const registerMergedUser = (u: Partial<MergedUser> & { uid: string }) => {
    const email = (u.email || `${u.uid}@users.offnot.local`).trim().toLowerCase();
    if (userByUid.has(u.uid) || userByEmail.has(email)) return;
    const entry: MergedUser = {
      uid: u.uid,
      email,
      displayName: (u.displayName || email.split('@')[0] || 'OFFNOT Customer').slice(0, 120) || 'OFFNOT Customer',
      phone: String(u.phone || '').slice(0, 32),
      accountType: u.accountType === 'installer' ? 'installer' : 'end_user',
      installerNetworkJoined: Boolean(u.installerNetworkJoined),
      defaultAddress: String(u.defaultAddress || ''),
      defaultCity: String(u.defaultCity || 'Ibadan'),
      defaultState: String(u.defaultState || 'Oyo State'),
      disabled: Boolean(u.disabled),
      suspendedAt: u.suspendedAt || null,
      suspendedReason: String(u.suspendedReason || ''),
      createdAt: u.createdAt || null,
    };
    userByUid.set(u.uid, entry);
    userByEmail.set(email, entry);
  };

  for (const u of rawUsers) {
    const uid = String(u.uid || u.id || '');
    if (!uid) continue;
    registerMergedUser({
      uid,
      email: u.email ? String(u.email) : undefined,
      displayName: u.displayName ? String(u.displayName) : undefined,
      phone: u.phone ? String(u.phone) : undefined,
      accountType: u.accountType === 'installer' ? 'installer' : 'end_user',
      installerNetworkJoined: Boolean(u.installerNetworkJoined),
      defaultAddress: u.defaultAddress ? String(u.defaultAddress) : undefined,
      defaultCity: u.defaultCity ? String(u.defaultCity) : undefined,
      defaultState: u.defaultState ? String(u.defaultState) : undefined,
      disabled: Boolean(u.disabled),
      suspendedAt: u.suspendedAt,
      suspendedReason: u.suspendedReason ? String(u.suspendedReason) : undefined,
      createdAt: u.createdAt,
    });
  }
  for (const o of rawOrders) {
    const uid = String(o.userId || '');
    if (!uid) continue;
    registerMergedUser({
      uid,
      email: o.customerEmail ? String(o.customerEmail) : undefined,
      displayName: o.customerName ? String(o.customerName) : undefined,
      phone: o.customerPhone ? String(o.customerPhone) : undefined,
      defaultAddress: o.deliveryAddress ? String(o.deliveryAddress) : undefined,
      defaultState: o.deliveryState ? String(o.deliveryState) : undefined,
      createdAt: o.createdAt,
    });
  }
  for (const s of rawStaff) {
    const uid = String(s.uid || s.id || '');
    if (!uid) continue;
    registerMergedUser({
      uid,
      email: s.email ? String(s.email) : undefined,
      displayName: s.displayName ? String(s.displayName) : undefined,
    });
  }

  const allUsers = Array.from(userByUid.values());
  if (allUsers.length > 0) {
    lines.push('-- 3. CUSTOMER & STAFF PROFILES + CRM SUMMARIES (Collision-Safe by Email & Firebase UID)');
    for (const u of allUsers) {
      const detId = hashHex32(`profile:${u.uid}`);
      const stats = orderStatsByUid.get(u.uid) || { count: 0, spent: 0 };
      lines.push(`DO $$
DECLARE
  v_prof_id uuid;
BEGIN
  SELECT id INTO v_prof_id
  FROM public.profiles
  WHERE firebase_uid = ${sqlStr(u.uid)} OR lower(email) = lower(${sqlStr(u.email)})
  LIMIT 1;

  IF v_prof_id IS NOT NULL THEN
    UPDATE public.profiles SET
      firebase_uid = coalesce(firebase_uid, ${sqlStr(u.uid)}),
      display_name = CASE WHEN trim(display_name) = '' THEN ${sqlStr(u.displayName, 120)} ELSE display_name END,
      phone = CASE WHEN trim(phone) = '' THEN ${sqlStr(u.phone, 32)} ELSE phone END,
      account_type = ${sqlStr(u.accountType)},
      installer_network_joined = (installer_network_joined OR ${sqlBool(u.installerNetworkJoined)}),
      default_address = CASE WHEN trim(default_address) = '' THEN ${sqlStr(u.defaultAddress)} ELSE default_address END,
      default_city = CASE WHEN trim(default_city) = '' THEN ${sqlStr(u.defaultCity)} ELSE default_city END,
      default_state = CASE WHEN trim(default_state) = '' THEN ${sqlStr(u.defaultState)} ELSE default_state END,
      disabled = ${sqlBool(u.disabled)},
      suspended_at = coalesce(suspended_at, ${sqlTs(u.suspendedAt)}),
      suspended_reason = CASE WHEN trim(suspended_reason) = '' THEN ${sqlStr(u.suspendedReason)} ELSE suspended_reason END,
      updated_at = now()
    WHERE id = v_prof_id;
  ELSE
    v_prof_id := ${sqlStr(detId)}::uuid;
    INSERT INTO public.profiles (
      id, firebase_uid, display_name, email, phone, account_type,
      installer_network_joined, default_address, default_city, default_state,
      disabled, suspended_at, suspended_reason, created_at
    ) VALUES (
      v_prof_id, ${sqlStr(u.uid)}, ${sqlStr(u.displayName, 120)}, ${sqlStr(u.email)}, ${sqlStr(u.phone, 32)},
      ${sqlStr(u.accountType)}, ${sqlBool(u.installerNetworkJoined)}, ${sqlStr(u.defaultAddress)},
      ${sqlStr(u.defaultCity)}, ${sqlStr(u.defaultState)}, ${sqlBool(u.disabled)},
      ${sqlTs(u.suspendedAt)}, ${sqlStr(u.suspendedReason)}, ${sqlTs(u.createdAt, generatedAt)}
    );
  END IF;

  INSERT INTO public.customers (
    profile_id, firebase_uid, full_name, email, phone, account_type,
    default_address, city, state, total_orders, total_spent_ngn
  ) VALUES (
    v_prof_id, ${sqlStr(u.uid)}, ${sqlStr(u.displayName, 120)}, ${sqlStr(u.email)}, ${sqlStr(u.phone, 32)},
    ${sqlStr(u.accountType)}, ${sqlStr(u.defaultAddress)}, ${sqlStr(u.defaultCity)},
    ${sqlStr(u.defaultState)}, ${stats.count}, ${stats.spent}
  )
  ON CONFLICT (profile_id) DO UPDATE SET
    firebase_uid = coalesce(public.customers.firebase_uid, EXCLUDED.firebase_uid),
    full_name = EXCLUDED.full_name,
    phone = CASE WHEN trim(public.customers.phone) = '' THEN EXCLUDED.phone ELSE public.customers.phone END,
    account_type = EXCLUDED.account_type,
    total_orders = GREATEST(public.customers.total_orders, EXCLUDED.total_orders),
    total_spent_ngn = GREATEST(public.customers.total_spent_ngn, EXCLUDED.total_spent_ngn),
    updated_at = now();
END $$;`);
    }
    lines.push('');
  }

  // 4. Saved Addresses
  const rawAddrs = Array.isArray(backup.savedAddresses) ? backup.savedAddresses : [];
  if (rawAddrs.length > 0) {
    lines.push('-- 4. SAVED DELIVERY ADDRESSES');
    for (const a of rawAddrs) {
      const uid = String(a.userId || '');
      if (!uid) continue;
      const aid = String(a.id || `addr_${hashHex32(`addr:${uid}:${a.streetAddress || ''}`)}`);
      const matchedUser = userByUid.get(uid);
      lines.push(`INSERT INTO public.saved_addresses (
  id, user_id, label, recipient_name, phone, street_address, city, state, landmark, lat, lng, is_default, created_at
) VALUES (
  ${sqlStr(aid)},
  ${profileLookupExpr(uid, matchedUser?.email)},
  ${sqlStr(a.label || 'Home')},
  ${sqlStr(a.recipientName || matchedUser?.displayName || 'Customer')},
  ${sqlStr(a.phone || matchedUser?.phone || '')},
  ${sqlStr(a.streetAddress || '')},
  ${sqlStr(a.city || 'Ibadan')},
  ${sqlStr(a.state || 'Oyo State')},
  ${sqlStr(a.landmark || '')},
  ${typeof a.lat === 'number' && Number.isFinite(a.lat) ? a.lat : 'NULL'},
  ${typeof a.lng === 'number' && Number.isFinite(a.lng) ? a.lng : 'NULL'},
  ${sqlBool(a.isDefault)},
  ${sqlTs(a.createdAt, generatedAt)}
)
ON CONFLICT (id) DO UPDATE SET
  label = EXCLUDED.label,
  recipient_name = EXCLUDED.recipient_name,
  phone = EXCLUDED.phone,
  street_address = EXCLUDED.street_address,
  city = EXCLUDED.city,
  state = EXCLUDED.state,
  landmark = EXCLUDED.landmark,
  is_default = EXCLUDED.is_default;`);
    }
    lines.push('');
  }

  // 5. Admin & Staff Accounts
  if (rawStaff.length > 0) {
    lines.push('-- 5. ADMIN & STAFF ACCOUNTS');
    const validStaffRoles = new Set([
      'super_admin',
      'ceo',
      'managing_director',
      'manager',
      'sales_rep',
      'sales_staff',
      'accounts_staff',
    ]);
    for (const s of rawStaff) {
      const email = String(s.email || '').trim().toLowerCase();
      if (!email) continue;
      const uid = String(s.uid || s.id || '');
      const role = validStaffRoles.has(String(s.role || '')) ? String(s.role) : 'sales_rep';
      lines.push(`DO $$
DECLARE
  v_prof_id uuid;
BEGIN
  v_prof_id := ${profileLookupExpr(uid, email)};
  IF EXISTS (SELECT 1 FROM public.admin_users WHERE lower(email) = lower(${sqlStr(email)}) OR profile_id = v_prof_id) THEN
    UPDATE public.admin_users SET
      profile_id = coalesce(profile_id, v_prof_id),
      firebase_uid = coalesce(firebase_uid, ${sqlNullableStr(uid)}),
      display_name = ${sqlStr(s.displayName || 'OFFNOT Staff')},
      role = ${sqlStr(role)},
      branch = ${sqlStr(s.branch || 'Head Office')},
      active = ${sqlBool(s.active !== false)},
      added_by = coalesce(added_by, ${sqlNullableStr(s.addedBy)}),
      updated_at = now()
    WHERE lower(email) = lower(${sqlStr(email)}) OR profile_id = v_prof_id;
  ELSE
    INSERT INTO public.admin_users (profile_id, firebase_uid, email, display_name, role, branch, active, added_by)
    VALUES (
      v_prof_id, ${sqlNullableStr(uid)}, ${sqlStr(email)}, ${sqlStr(s.displayName || 'OFFNOT Staff')},
      ${sqlStr(role)}, ${sqlStr(s.branch || 'Head Office')}, ${sqlBool(s.active !== false)}, ${sqlNullableStr(s.addedBy)}
    );
  END IF;
END $$;`);
    }
    lines.push('');
  }

  // 6. Product Categories & Products + Inventory
  const rawProducts = Array.isArray(backup.products) ? backup.products : [];
  const validProducts = rawProducts.filter((p) => !p.isDemo && p.id);
  const validProdIds = new Set(validProducts.map((p) => String(p.id)));
  if (validProducts.length > 0) {
    lines.push('-- 6. PRODUCT CATEGORIES, PRODUCTS & INVENTORY');
    const seenCats = new Map<string, string>();
    for (const p of validProducts) {
      const catName = String(p.category || 'Solar Accessories').trim() || 'Solar Accessories';
      seenCats.set(slugCategoryId(catName), catName);
    }
    for (const [catId, catName] of seenCats.entries()) {
      lines.push(`INSERT INTO public.product_categories (id, name, slug, is_active)
VALUES (${sqlStr(catId)}, ${sqlStr(catName)}, ${sqlStr(catId.replace(/^cat-/, ''))}, true)
ON CONFLICT (id) DO NOTHING;`);
    }
    lines.push('');

    for (const p of validProducts) {
      const pid = String(p.id);
      const catName = String(p.category || 'Solar Accessories').trim() || 'Solar Accessories';
      const catId = slugCategoryId(catName);
      const price = sqlInt(p.priceNgn, 0);
      const instPrice = sqlInt(p.installerPriceNgn ?? price, 0);
      lines.push(`INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  ${sqlStr(pid)}, ${sqlStr(catId)}, ${sqlStr(catName)},
  ${sqlStr(p.name || 'Solar Product')}, ${sqlStr(p.model || '')},
  ${sqlStr(p.description || '')}, ${sqlStr(p.specs || '')},
  ${price}, ${instPrice}, ${sqlBool(p.allowInstalment !== false)},
  ${typeof p.monthlyMarkupPercent === 'number' ? sqlNum(p.monthlyMarkupPercent, 0, 50) : 'NULL'},
  ${sqlStr(p.warranty || '')}, ${sqlImageStr(p.imageUrl || '')},
  ${sqlBool(p.isBestSeller)}, ${sqlBool(p.isPublished !== false)}, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = CASE WHEN coalesce(EXCLUDED.image_url, '') <> '' THEN EXCLUDED.image_url ELSE public.products.image_url END,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES (${sqlStr(pid)}, ${sqlInt(p.stock, 0)}, 0, ${sqlInt(p.lowStockThreshold ?? 3, 0)})
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();`);
    }
    lines.push('');
  }

  // 7. Solar Packages
  const rawPackages = Array.isArray(backup.packages) ? backup.packages : [];
  const validPackages = rawPackages.filter(
    (p) => !p.isDemo && p.id && String(p.id) !== 'demo-offnot-4kva-package'
  );
  const validPkgIds = new Set(validPackages.map((p) => String(p.id)));
  if (validPackages.length > 0) {
    lines.push('-- 7. SOLAR PACKAGES');
    for (const p of validPackages) {
      const pkgId = String(p.id);
      const assignedUid = p.assignedUserId ? String(p.assignedUserId) : '';
      const assignedEmail = p.assignedUserEmail ? String(p.assignedUserEmail) : '';
      const assignedExpr =
        assignedUid || assignedEmail ? profileLookupExpr(assignedUid, assignedEmail) : 'NULL';
      lines.push(`INSERT INTO public.solar_packages (
  id, name, capacity_kva, inverter_capacity, battery_capacity, battery_technology,
  panel_quantity, panel_wattage, accessories_included, installation_details,
  warranty_info, load_capacity, description, price_ngn, instalment_surcharge_ngn,
  monthly_markup_percent, allowed_durations, initial_deposit_percent, admin_charge_percent,
  image_url, is_featured, is_published, assigned_user_id, assigned_user_email,
  assigned_user_name, is_special_customer_package, special_note, is_demo
) VALUES (
  ${sqlStr(pkgId)},
  ${sqlStr(p.name || 'Solar Package')},
  ${sqlStr(p.capacityKva || '')},
  ${sqlStr(p.inverterCapacity || '')},
  ${sqlStr(p.batteryCapacity || '')},
  ${sqlStr(p.batteryTechnology || '')},
  ${sqlInt(p.panelQuantity, 0)},
  ${sqlStr(p.panelWattage || '')},
  ${sqlStr(p.accessoriesIncluded || '')},
  ${sqlStr(p.installationDetails || '')},
  ${sqlStr(p.warrantyInfo || '')},
  ${sqlStr(p.loadCapacity || '')},
  ${sqlStr(p.description || '')},
  ${sqlInt(p.priceNgn, 0)},
  ${sqlInt(p.instalmentSurchargeNgn, 0)},
  ${typeof p.monthlyMarkupPercent === 'number' ? sqlNum(p.monthlyMarkupPercent, 0, 50) : 'NULL'},
  ${sqlIntArray(p.allowedDurations, [1, 2, 3, 4])},
  ${sqlNum(p.initialDepositPercent ?? 0, 0, 90)},
  ${sqlNum(p.adminChargePercent ?? 0, 0, 50)},
  ${sqlImageStr(p.imageUrl || '')},
  ${sqlBool(p.isFeatured)},
  ${sqlBool(p.isPublished !== false)},
  ${assignedExpr},
  ${sqlNullableStr(p.assignedUserEmail)},
  ${sqlNullableStr(p.assignedUserName)},
  ${sqlBool(p.isSpecialCustomerPackage)},
  ${sqlNullableStr(p.specialNote)},
  false
)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  capacity_kva = EXCLUDED.capacity_kva,
  inverter_capacity = EXCLUDED.inverter_capacity,
  battery_capacity = EXCLUDED.battery_capacity,
  battery_technology = EXCLUDED.battery_technology,
  panel_quantity = EXCLUDED.panel_quantity,
  panel_wattage = EXCLUDED.panel_wattage,
  accessories_included = EXCLUDED.accessories_included,
  installation_details = EXCLUDED.installation_details,
  warranty_info = EXCLUDED.warranty_info,
  load_capacity = EXCLUDED.load_capacity,
  description = EXCLUDED.description,
  price_ngn = EXCLUDED.price_ngn,
  instalment_surcharge_ngn = EXCLUDED.instalment_surcharge_ngn,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  allowed_durations = EXCLUDED.allowed_durations,
  initial_deposit_percent = EXCLUDED.initial_deposit_percent,
  admin_charge_percent = EXCLUDED.admin_charge_percent,
  image_url = CASE WHEN coalesce(EXCLUDED.image_url, '') <> '' THEN EXCLUDED.image_url ELSE public.solar_packages.image_url END,
  is_featured = EXCLUDED.is_featured,
  is_published = EXCLUDED.is_published,
  assigned_user_id = EXCLUDED.assigned_user_id,
  assigned_user_email = EXCLUDED.assigned_user_email,
  assigned_user_name = EXCLUDED.assigned_user_name,
  is_special_customer_package = EXCLUDED.is_special_customer_package,
  special_note = EXCLUDED.special_note,
  updated_at = now();`);
    }
    lines.push('');
  }

  // 8. Banners, Featured Sections, Flash Sales
  const rawBanners = Array.isArray(backup.banners) ? backup.banners : [];
  if (rawBanners.length > 0) {
    lines.push('-- 8. BANNERS');
    for (const b of rawBanners) {
      if (!b.id) continue;
      lines.push(`INSERT INTO public.banners (
  id, title, subtitle, cta_text, cta_route, image_url, theme_variant, display_mode, sort_order, is_active
) VALUES (
  ${sqlStr(b.id)}, ${sqlStr(b.title || 'OFFNOT ENERGY')}, ${sqlStr(b.subtitle || '')},
  ${sqlStr(b.ctaText || 'Explore')}, ${sqlStr(b.ctaRoute || 'packages')}, ${sqlImageStr(b.imageUrl || '')},
  ${sqlStr(b.themeVariant || 'emerald')}, ${sqlStr(b.displayMode || 'text_banner')},
  ${sqlInt(b.sortOrder, 0)}, ${sqlBool(b.isActive !== false)}
)
ON CONFLICT (id) DO UPDATE SET
  title = EXCLUDED.title,
  subtitle = EXCLUDED.subtitle,
  cta_text = EXCLUDED.cta_text,
  cta_route = EXCLUDED.cta_route,
  image_url = CASE WHEN coalesce(EXCLUDED.image_url, '') <> '' THEN EXCLUDED.image_url ELSE public.banners.image_url END,
  theme_variant = EXCLUDED.theme_variant,
  display_mode = EXCLUDED.display_mode,
  sort_order = EXCLUDED.sort_order,
  is_active = EXCLUDED.is_active,
  updated_at = now();`);
    }
    lines.push('');
  }

  const rawFeatured = Array.isArray(backup.featuredSections) ? backup.featuredSections : [];
  if (rawFeatured.length > 0) {
    lines.push('-- 9. FEATURED SECTIONS');
    for (const f of rawFeatured) {
      const fid = String(f.id || f.key || '');
      const fkey = String(f.key || f.id || '');
      if (!fid || !fkey) continue;
      lines.push(`INSERT INTO public.featured_sections (id, key, label, image_url)
VALUES (${sqlStr(fid)}, ${sqlStr(fkey)}, ${sqlStr(f.label || fkey)}, ${sqlImageStr(f.imageUrl || '')})
ON CONFLICT (key) DO UPDATE SET
  label = EXCLUDED.label,
  image_url = CASE WHEN coalesce(EXCLUDED.image_url, '') <> '' THEN EXCLUDED.image_url ELSE public.featured_sections.image_url END,
  updated_at = now();`);
    }
    lines.push('');
  }

  const rawFlashSales = Array.isArray(backup.flashSales) ? backup.flashSales : [];
  if (rawFlashSales.length > 0) {
    lines.push('-- 10. FLASH SALES');
    for (const fs of rawFlashSales) {
      if (!fs.id) continue;
      const targetType = fs.targetType === 'product' ? 'product' : 'package';
      const maxBuyers = sqlInt(fs.maxBuyers ?? 10, 1, 100);
      const claimedCount = Math.min(maxBuyers, sqlInt(fs.claimedCount ?? 0, 0));
      const status = ['ACTIVE', 'PAUSED', 'SOLD_OUT'].includes(String(fs.status || ''))
        ? String(fs.status)
        : 'ACTIVE';
      lines.push(`INSERT INTO public.flash_sales (
  id, title, badge_text, description, target_type, target_id, target_name, target_image_url,
  original_price_ngn, flash_price_ngn, max_buyers, claimed_count, is_active, status, ends_at, created_by
) VALUES (
  ${sqlStr(fs.id)}, ${sqlStr(fs.title || 'Flash Sale')}, ${sqlStr(fs.badgeText || 'FLASH SLASH SALE')},
  ${sqlStr(fs.description || '')}, ${sqlStr(targetType)}, ${sqlStr(fs.targetId || '')},
  ${sqlStr(fs.targetName || '')}, ${sqlImageStr(fs.targetImageUrl || '')},
  ${sqlInt(fs.originalPriceNgn, 0)}, ${sqlInt(fs.flashPriceNgn, 0)},
  ${maxBuyers}, ${claimedCount}, ${sqlBool(fs.isActive !== false)}, ${sqlStr(status)},
  ${sqlTs(fs.endsAt)}, ${sqlNullableStr(fs.createdBy)}
)
ON CONFLICT (id) DO UPDATE SET
  title = EXCLUDED.title,
  flash_price_ngn = EXCLUDED.flash_price_ngn,
  max_buyers = EXCLUDED.max_buyers,
  claimed_count = EXCLUDED.claimed_count,
  is_active = EXCLUDED.is_active,
  status = EXCLUDED.status,
  updated_at = now();`);
    }
    lines.push('');
  }

  // 11. Historical Orders, Order Items, Instalment Plans, Milestones, Deliveries, Installations
  const validOrderIds = new Set<string>();
  const validApprovalStatuses = new Set(['NOT_REQUIRED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED']);
  const validPayStatuses = new Set(['UNPAID', 'AWAITING_VERIFICATION', 'PARTIALLY_PAID', 'FULLY_PAID', 'REFUNDED']);
  const validOrderStatuses = new Set([
    'PENDING_APPROVAL',
    'AWAITING_PAYMENT',
    'IN_INSTALMENT',
    'FULLY_PAID_AWAITING_DELIVERY',
    'SCHEDULED_FOR_INSTALLATION',
    'COMPLETED',
    'CANCELLED',
    'REJECTED',
    'REFUND_REQUESTED',
    'REFUNDED',
  ]);
  const validRefundStatuses = new Set(['NONE', 'REQUESTED', 'APPROVED', 'REFUNDED', 'DECLINED']);

  if (rawOrders.length > 0) {
    lines.push('-- 11. HISTORICAL ORDERS, ITEMS, INSTALMENT SCHEDULES & DELIVERY RECORDS');
    for (const o of rawOrders) {
      if (!o.id || !o.orderNumber) continue;
      const oid = String(o.id);
      validOrderIds.add(oid);
      const uid = String(o.userId || '');
      const custEmail = String(o.customerEmail || '').trim().toLowerCase();
      const profExpr = profileLookupExpr(uid, custEmail);
      const total = sqlInt(o.totalAmountNgn, 1);
      const paid = Math.min(total, sqlInt(o.amountPaidNgn, 0));
      const outstanding = total - paid;
      const overrideApplied = Boolean(o.overrideApplied) && String(o.overrideReason || '').trim().length >= 10;
      const deliveryAuthorized = Boolean(o.deliveryAuthorized) && (outstanding === 0 || overrideApplied);
      const createdIso = toIsoOrNull(o.createdAt) || toIsoOrNull(o.acceptedPolicyAt) || generatedAt;
      const payPlan = o.paymentPlan === 'instalment' ? 'instalment' : 'full';
      const payFreq = payPlan === 'instalment' ? (o.paymentFrequency === 'weekly' ? 'weekly' : 'monthly') : 'full';
      const duration = sqlInt(o.durationMonths ?? 1, 1, 12);
      const pkgId = o.packageId && validPkgIds.has(String(o.packageId)) ? String(o.packageId) : null;
      const appStatus = validApprovalStatuses.has(String(o.approvalStatus || ''))
        ? String(o.approvalStatus)
        : 'NOT_REQUIRED';
      const payStatus = validPayStatuses.has(String(o.paymentStatus || ''))
        ? String(o.paymentStatus)
        : paid >= total
          ? 'FULLY_PAID'
          : paid > 0
            ? 'PARTIALLY_PAID'
            : 'UNPAID';
      const ordStatus = validOrderStatuses.has(String(o.orderStatus || ''))
        ? String(o.orderStatus)
        : 'AWAITING_PAYMENT';
      const refStatus = validRefundStatuses.has(String(o.refundStatus || ''))
        ? String(o.refundStatus)
        : 'NONE';

      lines.push(`INSERT INTO public.orders (
  id, order_number, user_id, customer_name, customer_email, customer_phone,
  order_type, package_id, package_name, package_original_price_ngn,
  subtotal_ngn, instalment_surcharge_ngn, delivery_fee_ngn, installation_fee_ngn, admin_charge_ngn,
  total_amount_ngn, amount_paid_ngn, outstanding_balance_ngn,
  payment_plan, payment_frequency, duration_months, initial_deposit_ngn, monthly_instalment_ngn,
  is_legacy_migrated, approval_status, approval_notes, approved_by,
  payment_status, order_status, delivery_authorized, delivery_address, delivery_state, delivery_branch,
  accepted_policy_at, override_applied, override_by, override_reason,
  refund_status, refund_amount_ngn, refund_requested_at, refund_notes,
  flash_sale_id, flash_sale_discount_ngn, created_at
) VALUES (
  ${sqlStr(oid)}, ${sqlStr(o.orderNumber)}, ${profExpr},
  ${sqlStr(o.customerName || 'OFFNOT Customer')}, ${sqlStr(custEmail)}, ${sqlStr(o.customerPhone || '')},
  ${sqlStr(o.orderType === 'package_order' ? 'package_order' : 'product_order')},
  ${pkgId ? sqlStr(pkgId) : 'NULL'},
  ${sqlNullableStr(o.packageName)},
  ${o.packageId ? sqlInt(o.subtotalNgn, 0) : 'NULL'},
  ${sqlInt(o.subtotalNgn, 0)}, ${sqlInt(o.instalmentSurchargeNgn, 0)}, ${sqlInt(o.deliveryFeeNgn, 0)},
  ${sqlInt(o.installationFeeNgn, 0)}, ${sqlInt(o.adminChargeNgn, 0)},
  ${total}, ${paid}, ${outstanding},
  ${sqlStr(payPlan)}, ${sqlStr(payFreq)}, ${duration},
  ${sqlInt(o.initialDepositNgn, 0)}, ${sqlInt(o.monthlyInstalmentNgn, 0)},
  true, ${sqlStr(appStatus)}, ${sqlStr(o.approvalNotes || '')}, ${sqlNullableStr(o.approvedBy)},
  ${sqlStr(payStatus)}, ${sqlStr(ordStatus)}, ${sqlBool(deliveryAuthorized)},
  ${sqlStr(o.deliveryAddress || '')}, ${sqlStr(o.deliveryState || 'Oyo State')}, ${sqlStr(o.deliveryBranch || '')},
  ${sqlTs(o.acceptedPolicyAt, createdIso)}, ${sqlBool(overrideApplied)},
  ${overrideApplied ? sqlStr(o.overrideBy || 'Super Admin') : 'NULL'},
  ${overrideApplied ? sqlStr(o.overrideReason) : 'NULL'},
  ${sqlStr(refStatus)}, ${sqlInt(o.refundAmountNgn, 0)}, ${sqlTs(o.refundRequestedAt)}, ${sqlNullableStr(o.refundNotes)},
  ${sqlNullableStr(o.flashSaleId)}, ${sqlInt(o.flashSaleDiscountNgn, 0)}, ${sqlTs(o.createdAt, createdIso)}
)
ON CONFLICT (id) DO UPDATE SET
  amount_paid_ngn = EXCLUDED.amount_paid_ngn,
  outstanding_balance_ngn = EXCLUDED.outstanding_balance_ngn,
  payment_status = EXCLUDED.payment_status,
  order_status = EXCLUDED.order_status,
  delivery_authorized = EXCLUDED.delivery_authorized,
  updated_at = now();`);

      if (Array.isArray(o.items)) {
        for (let idx = 0; idx < o.items.length; idx++) {
          const item = o.items[idx] as Record<string, unknown>;
          const qty = sqlInt(item.quantity ?? 1, 1);
          const unit = sqlInt(item.unitPriceNgn, 0);
          const itemUuid = hashHex32(`order_item:${oid}:${idx}:${item.productId || item.name || ''}`);
          const prodId = item.productId && validProdIds.has(String(item.productId)) ? String(item.productId) : null;
          lines.push(`INSERT INTO public.order_items (
  id, order_id, product_id, product_name, model, category, quantity, unit_price_ngn, line_total_ngn, created_at
) VALUES (
  ${sqlStr(itemUuid)}::uuid, ${sqlStr(oid)}, ${prodId ? sqlStr(prodId) : 'NULL'},
  ${sqlStr(item.name || 'Solar Product')}, ${sqlStr(item.model || '')}, ${sqlStr(item.category || '')},
  ${qty}, ${unit}, ${sqlInt(item.lineTotalNgn ?? unit * qty, 0)}, ${sqlTs(createdIso, createdIso)}
)
ON CONFLICT (id) DO NOTHING;`);
        }
      }

      if (payPlan === 'instalment' || (Array.isArray(o.schedule) && o.schedule.length > 0)) {
        const planId = `plan_${oid}`;
        const surcharge = sqlInt(o.instalmentSurchargeNgn, 0);
        const sub = sqlInt(o.subtotalNgn, 0);
        const markupPct = sub > 0 ? Number(((surcharge / sub) * 100).toFixed(2)) : 0;
        const planStatus = ['CANCELLED', 'REJECTED', 'REFUNDED'].includes(ordStatus)
          ? 'CANCELLED'
          : outstanding === 0
            ? 'COMPLETED'
            : 'ACTIVE';
        lines.push(`INSERT INTO public.instalment_plans (
  id, order_id, user_id, original_principal_ngn, markup_percent, markup_amount_ngn,
  total_payable_ngn, duration_months, initial_deposit_ngn, monthly_amount_ngn,
  amount_paid_ngn, remaining_balance_ngn, status, is_legacy_migrated, next_due_date, created_at
) VALUES (
  ${sqlStr(planId)}, ${sqlStr(oid)}, ${profExpr}, ${sub}, ${markupPct}, ${surcharge},
  ${total}, ${duration}, ${sqlInt(o.initialDepositNgn, 0)}, ${sqlInt(o.monthlyInstalmentNgn, 0)},
  ${paid}, ${outstanding}, ${sqlStr(planStatus)}, true,
  ${o.nextPaymentDueDate ? sqlDate(o.nextPaymentDueDate, createdIso) : 'NULL'},
  ${sqlTs(createdIso, createdIso)}
)
ON CONFLICT (order_id) DO UPDATE SET
  amount_paid_ngn = EXCLUDED.amount_paid_ngn,
  remaining_balance_ngn = EXCLUDED.remaining_balance_ngn,
  status = EXCLUDED.status,
  next_due_date = EXCLUDED.next_due_date,
  updated_at = now();`);

        if (Array.isArray(o.schedule)) {
          (o.schedule as Array<Record<string, unknown>>).forEach((ms, idx) => {
            const num = sqlInt(ms.instalmentNumber ?? idx + 1, 1, 52);
            const dueNgn = sqlInt(ms.amountNgn, 0);
            const msPaid = ms.status === 'PAID' ? dueNgn : 0;
            const msStatus = ['PENDING', 'AWAITING_VERIFICATION', 'PAID', 'FAILED'].includes(
              String(ms.status || '')
            )
              ? String(ms.status)
              : 'PENDING';
            lines.push(`INSERT INTO public.instalment_payments (
  id, plan_id, order_id, user_id, instalment_number, label, due_date,
  amount_due_ngn, amount_paid_ngn, status, paid_at, payment_reference
) VALUES (
  ${sqlStr(`inst_${oid}_${num}`)}, ${sqlStr(planId)}, ${sqlStr(oid)}, ${profExpr},
  ${num}, ${sqlStr(ms.label || `Instalment ${num}`)}, ${sqlDate(ms.dueDate, createdIso)},
  ${dueNgn}, ${msPaid}, ${sqlStr(msStatus)}, ${sqlTs(ms.paidAt)}, ${sqlNullableStr(ms.paymentReference)}
)
ON CONFLICT (id) DO UPDATE SET
  amount_paid_ngn = EXCLUDED.amount_paid_ngn,
  status = EXCLUDED.status,
  paid_at = EXCLUDED.paid_at,
  payment_reference = EXCLUDED.payment_reference,
  updated_at = now();`);
          });
        }
      }

      const isReleased = outstanding === 0 || overrideApplied;
      const delStatus = ['CANCELLED', 'REJECTED', 'REFUNDED'].includes(ordStatus)
        ? 'CANCELLED'
        : !isReleased
          ? 'LOCKED_UNPAID'
          : ordStatus === 'COMPLETED'
            ? 'DELIVERED'
            : o.deliveryScheduledDate
              ? 'DISPATCHED'
              : 'READY_FOR_DISPATCH';

      lines.push(`INSERT INTO public.delivery_records (
  order_id, user_id, recipient_name, recipient_phone, delivery_address, delivery_state, branch,
  status, scheduled_date, delivered_at
) VALUES (
  ${sqlStr(oid)}, ${profExpr}, ${sqlStr(o.customerName || 'OFFNOT Customer')}, ${sqlStr(o.customerPhone || '')},
  ${sqlStr(o.deliveryAddress || 'Branch Pickup / Delivery Pending')}, ${sqlStr(o.deliveryState || 'Oyo State')},
  ${sqlStr(o.deliveryBranch || '')}, ${sqlStr(delStatus)},
  ${o.deliveryScheduledDate ? sqlDate(o.deliveryScheduledDate, createdIso) : 'NULL'},
  ${ordStatus === 'COMPLETED' ? sqlTs(o.completedAt, createdIso) : 'NULL'}
)
ON CONFLICT (order_id) DO UPDATE SET
  status = EXCLUDED.status,
  scheduled_date = EXCLUDED.scheduled_date,
  delivered_at = EXCLUDED.delivered_at,
  updated_at = now();`);

      if (o.orderType === 'package_order' || o.installationScheduledDate) {
        const instStatus = ['CANCELLED', 'REJECTED', 'REFUNDED'].includes(ordStatus)
          ? 'CANCELLED'
          : !isReleased
            ? 'LOCKED_UNPAID'
            : ordStatus === 'COMPLETED'
              ? 'COMPLETED'
              : 'SCHEDULED';
        lines.push(`INSERT INTO public.installation_bookings (
  order_id, user_id, package_id, scheduled_date, status, completed_at
) VALUES (
  ${sqlStr(oid)}, ${profExpr}, ${pkgId ? sqlStr(pkgId) : 'NULL'},
  ${o.installationScheduledDate ? sqlDate(o.installationScheduledDate, createdIso) : 'NULL'},
  ${sqlStr(instStatus)},
  ${ordStatus === 'COMPLETED' ? sqlTs(o.completedAt, createdIso) : 'NULL'}
)
ON CONFLICT (order_id) DO UPDATE SET
  status = EXCLUDED.status,
  scheduled_date = EXCLUDED.scheduled_date,
  completed_at = EXCLUDED.completed_at,
  updated_at = now();`);
      }
    }
    lines.push('');
  }

  // 12. Payment Transactions
  const rawPayments = Array.isArray(backup.payments) ? backup.payments : [];
  if (rawPayments.length > 0) {
    lines.push('-- 12. PAYMENT TRANSACTIONS');
    const seenRefs = new Set<string>();
    const seenReceipts = new Set<string>();
    for (const p of rawPayments) {
      const oid = String(p.orderId || '');
      if (!oid || !validOrderIds.has(oid)) continue;
      const pid = String(p.id || `pay_${hashHex32(`pay:${oid}:${p.reference || Math.random()}`)}`);
      const amountNgn = sqlInt(p.amountNgn, 1);
      const baseRef = String(p.reference || `LEGACY-REF-${pid}`).slice(0, 120);
      const ref = seenRefs.has(baseRef) ? `${baseRef}-${pid}` : baseRef;
      seenRefs.add(ref);
      const baseRcpt = String(p.receiptNumber || `RCP-${pid}`).slice(0, 50);
      const rcpt = seenReceipts.has(baseRcpt) ? `${baseRcpt}-${pid}` : baseRcpt;
      seenReceipts.add(rcpt);
      const method = ['paystack', 'bank_transfer', 'branch_cash', 'flutterwave'].includes(String(p.method || ''))
        ? String(p.method)
        : 'paystack';
      const status = ['INITIATED', 'PENDING_VERIFICATION', 'VERIFIED', 'FAILED', 'REFUNDED'].includes(
        String(p.status || '')
      )
        ? String(p.status)
        : 'PENDING_VERIFICATION';
      const custEmail = String(p.customerEmail || '').trim().toLowerCase();
      lines.push(`INSERT INTO public.payment_transactions (
  id, receipt_number, reference, order_id, order_number, user_id, customer_name, customer_email,
  amount_ngn, amount_kobo, currency, method, channel, gateway_status, status, instalment_number,
  verified_by, verified_at, notes, created_at
) VALUES (
  ${sqlStr(pid)}, ${sqlStr(rcpt)}, ${sqlStr(ref)}, ${sqlStr(oid)}, ${sqlStr(p.orderNumber || oid)},
  ${profileLookupExpr(String(p.userId || ''), custEmail)},
  ${sqlStr(p.customerName || 'OFFNOT Customer')}, ${sqlStr(custEmail)},
  ${amountNgn}, ${amountNgn * 100}, 'NGN', ${sqlStr(method)}, ${sqlStr(p.channel || method)},
  ${sqlStr(status === 'VERIFIED' ? 'success' : status.toLowerCase())}, ${sqlStr(status)},
  ${sqlInt(p.instalmentNumber ?? 1, 1, 52)}, ${sqlNullableStr(p.verifiedBy)},
  ${status === 'VERIFIED' ? sqlTs(p.updatedAt || p.createdAt, generatedAt) : 'NULL'},
  ${sqlStr(p.notes || '')}, ${sqlTs(p.createdAt, generatedAt)}
)
ON CONFLICT (id) DO UPDATE SET
  status = EXCLUDED.status,
  verified_by = EXCLUDED.verified_by,
  verified_at = EXCLUDED.verified_at,
  updated_at = now();`);
    }
    lines.push('');
  }

  // 13. Refunds, Notifications, Reviews, Inquiries, Audit Logs
  const rawRefunds = Array.isArray(backup.refunds) ? backup.refunds : [];
  if (rawRefunds.length > 0) {
    lines.push('-- 13. REFUND REQUESTS');
    for (const r of rawRefunds) {
      const oid = String(r.orderId || '');
      if (!r.id || !validOrderIds.has(oid)) continue;
      const status = ['REQUESTED', 'APPROVED', 'REFUNDED', 'DECLINED'].includes(String(r.status || ''))
        ? String(r.status)
        : 'REQUESTED';
      lines.push(`INSERT INTO public.refund_requests (
  id, order_id, order_number, user_id, customer_name, customer_email, customer_phone,
  amount_requested_ngn, reason, bank_name, account_number, account_name, status,
  admin_notes, refund_reference, processed_by, created_at
) VALUES (
  ${sqlStr(r.id)}, ${sqlStr(oid)}, ${sqlStr(r.orderNumber || oid)},
  ${profileLookupExpr(String(r.userId || ''), String(r.customerEmail || ''))},
  ${sqlStr(r.customerName || 'Customer')}, ${sqlStr(String(r.customerEmail || '').toLowerCase())},
  ${sqlStr(r.customerPhone || '')}, ${sqlInt(r.amountRequestedNgn, 1)}, ${sqlStr(r.reason || 'Customer refund request')},
  ${sqlStr(r.bankName || '')}, ${sqlStr(r.accountNumber || '')}, ${sqlStr(r.accountName || '')},
  ${sqlStr(status)}, ${sqlStr(r.adminNotes || '')}, ${sqlStr(r.refundReference || '')},
  ${sqlStr(r.processedBy || '')}, ${sqlTs(r.createdAt, generatedAt)}
)
ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, admin_notes = EXCLUDED.admin_notes, updated_at = now();`);
    }
    lines.push('');
  }

  const rawNotifs = Array.isArray(backup.notifications) ? backup.notifications : [];
  if (rawNotifs.length > 0) {
    lines.push('-- 14. NOTIFICATIONS');
    for (const n of rawNotifs) {
      if (!n.id || (!n.userId && !n.recipientEmail)) continue;
      const channel = ['in_app', 'email', 'whatsapp'].includes(String(n.channel || ''))
        ? String(n.channel)
        : 'in_app';
      const status = ['SENT', 'QUEUED', 'LOGGED'].includes(String(n.status || ''))
        ? String(n.status)
        : 'LOGGED';
      const oid = n.orderId && validOrderIds.has(String(n.orderId)) ? String(n.orderId) : null;
      lines.push(`INSERT INTO public.notifications (
  id, user_id, recipient_email, recipient_phone, type, title, message, channel, status, order_id, is_read, created_at
) VALUES (
  ${sqlStr(n.id)}, ${profileLookupExpr(String(n.userId || ''), String(n.recipientEmail || ''))},
  ${sqlStr(String(n.recipientEmail || '').toLowerCase())}, ${sqlStr(n.recipientPhone || '')},
  ${sqlStr(n.type || 'SYSTEM')}, ${sqlStr(n.title || 'Notification')}, ${sqlStr(n.message || '')},
  ${sqlStr(channel)}, ${sqlStr(status)}, ${oid ? sqlStr(oid) : 'NULL'},
  ${sqlBool(n.isRead)}, ${sqlTs(n.createdAt, generatedAt)}
)
ON CONFLICT (id) DO NOTHING;`);
    }
    lines.push('');
  }

  const rawReviews = Array.isArray(backup.reviews) ? backup.reviews : [];
  if (rawReviews.length > 0) {
    lines.push('-- 15. CUSTOMER REVIEWS');
    for (const rev of rawReviews) {
      if (!rev.id || !rev.userId) continue;
      lines.push(`INSERT INTO public.reviews (
  id, user_id, customer_name, location, package_or_product, rating, quote, is_published, created_at
) VALUES (
  ${sqlStr(rev.id)}, ${profileLookupExpr(String(rev.userId || ''), undefined)},
  ${sqlStr(rev.customerName || 'Customer')}, ${sqlStr(rev.location || 'Nigeria')},
  ${sqlStr(rev.packageOrProduct || 'OFFNOT Solar')}, ${sqlInt(rev.rating ?? 5, 1, 5)},
  ${sqlStr(rev.quote || '')}, ${sqlBool(rev.isPublished)}, ${sqlTs(rev.createdAt, generatedAt)}
)
ON CONFLICT (id) DO NOTHING;`);
    }
    lines.push('');
  }

  const rawInquiries = Array.isArray(backup.inquiries) ? backup.inquiries : [];
  if (rawInquiries.length > 0) {
    lines.push('-- 16. INQUIRIES');
    for (const inq of rawInquiries) {
      if (!inq.id) continue;
      const status = ['NEW', 'IN_PROGRESS', 'RESOLVED'].includes(String(inq.status || ''))
        ? String(inq.status)
        : 'NEW';
      lines.push(`INSERT INTO public.inquiries (
  id, name, email, phone, branch, service_type, message, status, created_at
) VALUES (
  ${sqlStr(inq.id)}, ${sqlStr(inq.name || 'Customer')}, ${sqlStr(inq.email || '')}, ${sqlStr(inq.phone || '')},
  ${sqlStr(inq.branch || '')}, ${sqlStr(inq.serviceType || '')}, ${sqlStr(inq.message || '')},
  ${sqlStr(status)}, ${sqlTs(inq.createdAt, generatedAt)}
)
ON CONFLICT (id) DO NOTHING;`);
    }
    lines.push('');
  }

  const rawAudit = Array.isArray(backup.auditLogs) ? backup.auditLogs : [];
  if (rawAudit.length > 0) {
    lines.push('-- 17. AUDIT LOGS');
    for (const a of rawAudit) {
      if (!a.id) continue;
      lines.push(`INSERT INTO public.audit_logs (
  id, action, actor_uid, actor_email, actor_role, target_type, target_id, details, reason, created_at
) VALUES (
  ${sqlStr(a.id)}, ${sqlStr(a.action || 'EVENT')}, ${sqlStr(a.actorUid || '')},
  ${sqlStr(a.actorEmail || '')}, ${sqlStr(a.actorRole || 'staff')},
  ${sqlStr(a.targetType || 'record')}, ${sqlStr(a.targetId || '')},
  ${sqlStr(a.details || '')}, ${sqlStr(a.reason || '')}, ${sqlTs(a.createdAt, generatedAt)}
)
ON CONFLICT (id) DO NOTHING;`);
    }
    lines.push('');
  }

  lines.push('COMMIT;');
  return lines.join('\n');
}

export function splitSqlForSupabaseEditor(sql: string, maxBytes = 32000): string[] {
  const statements: string[] = [];
  let current = '';
  let inSingleQuote = false;
  let dollarTag: string | null = null;
  let inLineComment = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1] || '';

    if (inLineComment) {
      current += ch;
      if (ch === '\n') inLineComment = false;
      continue;
    }

    if (!inSingleQuote && !dollarTag && ch === '-' && next === '-') {
      inLineComment = true;
      current += ch;
      continue;
    }

    if (!dollarTag && ch === "'") {
      current += ch;
      if (inSingleQuote && next === "'") {
        current += next;
        i++;
      } else {
        inSingleQuote = !inSingleQuote;
      }
      continue;
    }

    if (!inSingleQuote && ch === '$') {
      const rest = sql.slice(i);
      const tagMatch = rest.match(/^(\$[A-Za-z0-9_]*\$)/);
      if (tagMatch) {
        const tag = tagMatch[1];
        current += tag;
        i += tag.length - 1;
        if (dollarTag === tag) {
          dollarTag = null;
        } else if (!dollarTag) {
          dollarTag = tag;
        }
        continue;
      }
    }

    current += ch;

    if (!inSingleQuote && !dollarTag && ch === ';') {
      const trimmed = current.trim();
      current = '';
      if (
        trimmed &&
        !/^(?:--[^\n]*\n\s*)*BEGIN\s*;$/i.test(trimmed) &&
        !/^(?:--[^\n]*\n\s*)*COMMIT\s*;$/i.test(trimmed)
      ) {
        statements.push(trimmed);
      }
    }
  }

  const tail = current.trim();
  if (tail && !/^(--[^\n]*\s*)+$/m.test(tail)) {
    statements.push(tail);
  }

  const batches: string[] = [];
  let buf = '';
  for (const stmt of statements) {
    const candidate = buf ? `${buf}\n\n${stmt}` : stmt;
    if (buf && candidate.length > maxBytes) {
      batches.push(buf);
      buf = stmt;
    } else {
      buf = candidate;
    }
  }
  if (buf) batches.push(buf);
  return batches;
}

export function generateSqlEditorBatches(backup: FirebaseBackupInput): SqlEditorBatch[] {
  const batches: SqlEditorBatch[] = [
    {
      label: 'Part 1: Tables & Triggers',
      description: 'Creates all 26 OFFNOT tables, constraints, triggers, and storage buckets.',
      sql: OFFNOT_SCHEMA_PART_1_TABLES_SQL,
      bytes: OFFNOT_SCHEMA_PART_1_TABLES_SQL.length,
    },
    {
      label: 'Part 2: Security (RLS)',
      description: 'Enables Row Level Security and staff/customer access policies.',
      sql: OFFNOT_SCHEMA_PART_2_RLS_SQL,
      bytes: OFFNOT_SCHEMA_PART_2_RLS_SQL.length,
    },
    {
      label: 'Part 3: RPCs & Categories',
      description: 'Installs Paystack verification RPCs, auth sync trigger & base categories.',
      sql: OFFNOT_SCHEMA_PART_3_RPCS_SEED_SQL,
      bytes: OFFNOT_SCHEMA_PART_3_RPCS_SEED_SQL.length,
    },
  ];

  const dataOnlyCompact = generateSupabaseMigrationSql(backup, {
    includeSchema: false,
    omitInlineBase64Images: true,
  });
  const dataChunks = splitSqlForSupabaseEditor(dataOnlyCompact, 30000);
  dataChunks.forEach((chunk, idx) => {
    batches.push({
      label: `Part ${4 + idx}: Store & Customer Data (${idx + 1}/${dataChunks.length})`,
      description:
        idx === 0
          ? 'Imports store settings, roles, staff & customer profiles/addresses.'
          : 'Imports catalog, historical orders, instalment plans & Paystack payment records.',
      sql: chunk,
      bytes: chunk.length,
    });
  });

  return batches;
}
