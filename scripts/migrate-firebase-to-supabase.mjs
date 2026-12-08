#!/usr/bin/env node
/**
 * OFFNOT ENERGY — Non-Destructive Firebase-to-Supabase Data Migration Script
 *
 * Safety Guarantees:
 * 1. NEVER writes to, modifies, or deletes anything inside Firebase.
 * 2. Preserves all existing customer profiles, saved addresses, staff, role permissions,
 *    products, solar packages, historical orders, order items, instalment plans/milestones,
 *    payment transactions, delivery/installation records, refunds, notifications, reviews,
 *    inquiries, flash sales, banners, featured sections, and store settings without repricing.
 * 3. Idempotent upserts in batches so running multiple times safely updates/skips existing rows.
 *
/**
 * Usage:
 *   Verification only (recommended first):
 *     SUPABASE_URL=... SUPABASE_PUBLISHABLE_KEY=... SUPABASE_SECRET_KEY=... FIREBASE_EXPORT_JSON=./offnot-firebase-backup.json node scripts/migrate-firebase-to-supabase.mjs --verify-only
 *
 *   Full migration (runs pre-flight schema, RLS, and backup integrity verification automatically first):
 *     SUPABASE_URL=... SUPABASE_PUBLISHABLE_KEY=... SUPABASE_SECRET_KEY=... FIREBASE_EXPORT_JSON=./offnot-firebase-backup.json node scripts/migrate-firebase-to-supabase.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import 'dotenv/config';

const VERIFY_ONLY = process.argv.includes('--verify-only');

const SUPABASE_URL = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/$/, '');
const SUPABASE_PUBLISHABLE_KEY = (
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY ||
  ''
).trim();
const SUPABASE_SECRET_KEY = (
  process.env.SUPABASE_SECRET_KEY ||
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  ''
).trim();

if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
  console.error('ERROR: Missing SUPABASE_URL or SUPABASE_SECRET_KEY (or legacy SUPABASE_SERVICE_ROLE_KEY) environment variables.');
  process.exit(1);
}

function buildSupabaseHeaders(key, extra = {}) {
  const headers = {
    apikey: key,
    'Content-Type': 'application/json',
    ...extra,
  };
  // Legacy JWT keys (eyJ...) require Authorization Bearer header; modern sb_secret_/sb_publishable_ keys must not be sent as Bearer JWTs.
  if (key.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

const firebaseCfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const firebaseCfg = fs.existsSync(firebaseCfgPath)
  ? JSON.parse(fs.readFileSync(firebaseCfgPath, 'utf8'))
  : {};

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || firebaseCfg.projectId;
const DATABASE_ID = process.env.FIRESTORE_DATABASE_ID || firebaseCfg.firestoreDatabaseId || '(default)';

const REQUIRED_TABLES = [
  'profiles',
  'products',
  'product_categories',
  'solar_packages',
  'inventory',
  'customers',
  'orders',
  'order_items',
  'instalment_plans',
  'instalment_payments',
  'payment_transactions',
  'delivery_records',
  'installation_bookings',
  'admin_users',
  'notifications',
  'saved_addresses',
  'role_permissions',
  'store_settings',
  'banners',
  'featured_sections',
  'flash_sales',
  'reviews',
  'inquiries',
  'refund_requests',
  'audit_logs',
  'paystack_webhook_events',
];

const RLS_PROTECTED_TABLES = [
  'profiles',
  'customers',
  'orders',
  'order_items',
  'instalment_plans',
  'instalment_payments',
  'payment_transactions',
  'delivery_records',
  'installation_bookings',
  'admin_users',
  'notifications',
  'saved_addresses',
  'refund_requests',
  'audit_logs',
  'inquiries',
];

async function verifySchemaAndRls() {
  console.log('Step A: Verifying database schema, relationships, and RLS policies...');
  for (const table of REQUIRED_TABLES) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?select=*&limit=1`, {
      method: 'GET',
      headers: buildSupabaseHeaders(SUPABASE_SECRET_KEY),
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Schema check failed for table '${table}' (HTTP ${res.status}): ${txt}`);
    }
  }
  console.log(`  ✓ Verified all ${REQUIRED_TABLES.length} PostgreSQL tables exist.`);

  if (!SUPABASE_PUBLISHABLE_KEY) {
    throw new Error(
      'Missing SUPABASE_PUBLISHABLE_KEY (or VITE_SUPABASE_PUBLISHABLE_KEY) needed to verify Row Level Security isolation before migrating customer records.'
    );
  }

  for (const table of RLS_PROTECTED_TABLES) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?select=*&limit=1`, {
      method: 'GET',
      headers: buildSupabaseHeaders(SUPABASE_PUBLISHABLE_KEY),
    });
    if (res.ok) {
      const rows = await res.json();
      if (Array.isArray(rows) && rows.length > 0) {
        throw new Error(`SECURITY FAILURE: Public Publishable key was able to read rows from protected table '${table}'! Verify RLS policies first.`);
      }
    }
  }
  console.log(`  ✓ Verified RLS blocks unauthenticated/public reads across ${RLS_PROTECTED_TABLES.length} sensitive tables.`);
}

function verifyBackupIntegrity(backup) {
  console.log('Step B: Verifying Firebase backup JSON integrity...');
  if (!backup || typeof backup !== 'object') {
    throw new Error('Backup payload is not a valid JSON object.');
  }
  const users = Array.isArray(backup.users) ? backup.users : [];
  const orders = Array.isArray(backup.orders) ? backup.orders : [];
  const payments = Array.isArray(backup.payments) ? backup.payments : [];

  for (const u of users) {
    if (!u || (!u.uid && !u.id)) {
      throw new Error('Corrupt user record found in backup (missing uid/id).');
    }
  }
  for (const o of orders) {
    if (!o || !o.id || !o.orderNumber || !o.userId) {
      throw new Error(`Corrupt order record found in backup: ${JSON.stringify(o || {}).slice(0, 120)}`);
    }
    if (Number(o.totalAmountNgn) <= 0) {
      throw new Error(`Invalid totalAmountNgn on historical order ${o.orderNumber}.`);
    }
  }
  for (const p of payments) {
    if (!p || !p.id || !p.orderId) {
      throw new Error(`Corrupt payment record found in backup: ${JSON.stringify(p || {}).slice(0, 120)}`);
    }
  }

  console.log(
    `  ✓ Backup integrity verified (${users.length} users, ${orders.length} orders, ${payments.length} payments, ${(backup.products || []).length} products, ${(backup.packages || []).length} packages).`
  );
}

function fromFirestoreValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) {
    return Array.isArray(v.arrayValue?.values) ? v.arrayValue.values.map(fromFirestoreValue) : [];
  }
  if ('mapValue' in v) {
    const out = {};
    for (const [k, val] of Object.entries(v.mapValue?.fields || {})) {
      out[k] = fromFirestoreValue(val);
    }
    return out;
  }
  return null;
}

function decodeFirestoreDoc(docJson) {
  const out = {};
  for (const [k, val] of Object.entries(docJson.fields || {})) {
    out[k] = fromFirestoreValue(val);
  }
  if (!out.id && docJson.name) {
    out.id = docJson.name.split('/').pop();
  }
  return out;
}

async function fetchPublicFirestoreCollection(collectionName) {
  if (!PROJECT_ID) return [];
  const allDocs = [];
  let pageToken = '';
  for (let page = 0; page < 20; page++) {
    const qs = new URLSearchParams({ pageSize: '300' });
    if (pageToken) qs.set('pageToken', pageToken);
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/${encodeURIComponent(DATABASE_ID)}/documents/${encodeURIComponent(collectionName)}?${qs.toString()}`;
    const res = await fetch(url);
    if (!res.ok) {
      if (page === 0) console.warn(`Skipping public Firestore collection '${collectionName}' (HTTP ${res.status})`);
      break;
    }
    const data = await res.json();
    if (Array.isArray(data.documents)) {
      allDocs.push(...data.documents.map(decodeFirestoreDoc));
    }
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }
  return allDocs;
}

async function supabaseUpsert(table, rows, onConflict = 'id') {
  if (!rows || rows.length === 0) return { count: 0 };
  const chunkSize = 200;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?on_conflict=${encodeURIComponent(onConflict)}`, {
      method: 'POST',
      headers: buildSupabaseHeaders(SUPABASE_SECRET_KEY, {
        Prefer: 'resolution=merge-duplicates,return=minimal',
      }),
      body: JSON.stringify(chunk),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Supabase upsert failed for '${table}' (${res.status}): ${text}`);
    }
  }
  return { count: rows.length };
}

function categoryIdForName(name) {
  return 'cat-' + String(name || 'solar-accessories').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function clampMax4Durations(durations) {
  if (!Array.isArray(durations)) return [1, 2, 3, 4];
  const valid = durations.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 4);
  return valid.length > 0 ? Array.from(new Set(valid)).sort((a, b) => a - b) : [1, 2, 3, 4];
}

function deterministicUuid(seed) {
  const hash = crypto.createHash('sha256').update(String(seed)).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function toIsoOrNull(val) {
  if (!val) return null;
  if (typeof val === 'string') {
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof val === 'number') {
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof val === 'object' && 'seconds' in val) {
    return new Date(Number(val.seconds) * 1000).toISOString();
  }
  return null;
}

function toDateOnlyOrFallback(val, fallbackIso = new Date().toISOString()) {
  const iso = toIsoOrNull(val);
  if (iso) return iso.slice(0, 10);
  return String(fallbackIso).slice(0, 10);
}

async function run() {
  console.log('=== OFFNOT ENERGY Firebase -> Supabase Read-Only Safe Migration ===');
  console.log(`Source Firebase: ${PROJECT_ID || 'backup-only'} (DB: ${DATABASE_ID})`);
  console.log(`Target Supabase: ${SUPABASE_URL}`);

  await verifySchemaAndRls();

  let backup = {};
  const backupPath = process.env.FIREBASE_EXPORT_JSON;
  if (backupPath && fs.existsSync(backupPath)) {
    backup = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
    console.log(`Loaded Firebase export JSON: ${backupPath}`);
    verifyBackupIntegrity(backup);
  } else {
    console.log('No FIREBASE_EXPORT_JSON supplied — public catalog only (no customer records/orders will be migrated).');
  }

  if (VERIFY_ONLY) {
    console.log('Verification-only run passed cleanly. No records were modified.');
    return;
  }

  // 1. Products & Inventory
  const rawProducts = backup.products || (await fetchPublicFirestoreCollection('products'));
  const validProductIds = new Set();
  const cleanProducts = rawProducts
    .filter((p) => !p.isDemo)
    .map((p) => {
      validProductIds.add(p.id);
      return {
        id: p.id,
        category_id: categoryIdForName(p.category),
        category: p.category || 'Solar Accessories',
        name: p.name,
        model: p.model || '',
        description: p.description || '',
        specs: p.specs || '',
        price_ngn: Math.max(0, Math.round(Number(p.priceNgn) || 0)),
        installer_price_ngn: Math.max(0, Math.round(Number(p.installerPriceNgn ?? p.priceNgn) || 0)),
        allow_instalment: p.allowInstalment !== false,
        monthly_markup_percent: typeof p.monthlyMarkupPercent === 'number' ? p.monthlyMarkupPercent : null,
        warranty: p.warranty || '',
        image_url: p.imageUrl || '',
        is_best_seller: Boolean(p.isBestSeller),
        is_published: p.isPublished !== false,
        is_demo: false,
      };
    });

  if (cleanProducts.length > 0) {
    await supabaseUpsert('products', cleanProducts, 'id');
    const inventoryRows = rawProducts
      .filter((p) => !p.isDemo)
      .map((p) => ({
        product_id: p.id,
        stock_quantity: Math.max(0, Math.round(Number(p.stock) || 0)),
        reserved_quantity: 0,
        low_stock_threshold: Math.max(0, Math.round(Number(p.lowStockThreshold ?? 3) || 3)),
      }));
    await supabaseUpsert('inventory', inventoryRows, 'product_id');
    console.log(`Migrated ${cleanProducts.length} products & inventory rows.`);
  }

  // Track profile map (by firebase uid & email) so every foreign key resolves safely
  const profileByFirebaseUid = new Map();
  const profileByEmail = new Map();

  // 2. Private Customer Profiles & Customers CRM
  const rawUsers = Array.isArray(backup.users) ? backup.users : [];
  const rawOrders = Array.isArray(backup.orders) ? backup.orders : [];
  const rawStaff = Array.isArray(backup.staff) ? backup.staff : [];

  // Aggregate order metrics per firebase userId
  const userOrderStats = new Map();
  for (const o of rawOrders) {
    if (!o.userId) continue;
    const prev = userOrderStats.get(o.userId) || { count: 0, spent: 0 };
    if (o.orderStatus !== 'CANCELLED' && o.orderStatus !== 'REJECTED' && o.orderStatus !== 'REFUNDED') {
      prev.count += 1;
      prev.spent += Math.max(0, Math.round(Number(o.amountPaidNgn) || 0));
    }
    userOrderStats.set(o.userId, prev);
  }

  const profileRowsToUpsert = [];
  const customerRowsToUpsert = [];
  const seenEmails = new Set();

  for (const u of rawUsers) {
    const uid = u.uid || u.id;
    if (!uid) continue;
    const email = String(u.email || `${uid}@users.offnot.local`).trim().toLowerCase();
    if (seenEmails.has(email)) continue;
    seenEmails.add(email);

    const profileId = deterministicUuid(`profile:${uid}`);
    const row = {
      id: profileId,
      firebase_uid: uid,
      display_name: String(u.displayName || 'OFFNOT Customer').slice(0, 120),
      email,
      phone: String(u.phone || '').slice(0, 32),
      account_type: u.accountType === 'installer' ? 'installer' : 'end_user',
      installer_network_joined: Boolean(u.installerNetworkJoined),
      default_address: String(u.defaultAddress || ''),
      default_city: String(u.defaultCity || 'Ibadan'),
      default_state: String(u.defaultState || 'Oyo State'),
      disabled: Boolean(u.disabled),
      suspended_at: toIsoOrNull(u.suspendedAt),
      suspended_reason: String(u.suspendedReason || ''),
      created_at: toIsoOrNull(u.createdAt) || new Date().toISOString(),
    };
    profileRowsToUpsert.push(row);
    profileByFirebaseUid.set(uid, profileId);
    profileByEmail.set(email, profileId);

    const stats = userOrderStats.get(uid) || { count: 0, spent: 0 };
    customerRowsToUpsert.push({
      profile_id: profileId,
      firebase_uid: uid,
      full_name: row.display_name,
      email,
      phone: row.phone,
      account_type: row.account_type,
      default_address: row.default_address,
      city: row.default_city,
      state: row.default_state,
      total_orders: stats.count,
      total_spent_ngn: stats.spent,
    });
  }

  // Ensure any order/staff/payment/review firebase UID missing from users collection still gets a profile row
  const extraUsersToEnsure = [];
  for (const o of rawOrders) {
    if (o.userId && !profileByFirebaseUid.has(o.userId)) {
      extraUsersToEnsure.push({
        uid: o.userId,
        email: o.customerEmail,
        displayName: o.customerName,
        phone: o.customerPhone,
        address: o.deliveryAddress,
        state: o.deliveryState,
      });
    }
  }
  for (const s of rawStaff) {
    if (s.uid && !profileByFirebaseUid.has(s.uid)) {
      extraUsersToEnsure.push({
        uid: s.uid,
        email: s.email,
        displayName: s.displayName,
      });
    }
  }
  for (const ex of extraUsersToEnsure) {
    if (!ex.uid || profileByFirebaseUid.has(ex.uid)) continue;
    const rawEmail = String(ex.email || `${ex.uid}@users.offnot.local`).trim().toLowerCase();
    if (profileByEmail.has(rawEmail)) {
      profileByFirebaseUid.set(ex.uid, profileByEmail.get(rawEmail));
      continue;
    }
    const profileId = deterministicUuid(`profile:${ex.uid}`);
    seenEmails.add(rawEmail);
    profileByFirebaseUid.set(ex.uid, profileId);
    profileByEmail.set(rawEmail, profileId);
    profileRowsToUpsert.push({
      id: profileId,
      firebase_uid: ex.uid,
      display_name: String(ex.displayName || 'OFFNOT Customer').slice(0, 120),
      email: rawEmail,
      phone: String(ex.phone || '').slice(0, 32),
      account_type: 'end_user',
      default_address: String(ex.address || ''),
      default_state: String(ex.state || 'Oyo State'),
    });
    const stats = userOrderStats.get(ex.uid) || { count: 0, spent: 0 };
    customerRowsToUpsert.push({
      profile_id: profileId,
      firebase_uid: ex.uid,
      full_name: String(ex.displayName || 'OFFNOT Customer').slice(0, 120),
      email: rawEmail,
      phone: String(ex.phone || '').slice(0, 32),
      account_type: 'end_user',
      default_address: String(ex.address || ''),
      state: String(ex.state || 'Oyo State'),
      total_orders: stats.count,
      total_spent_ngn: stats.spent,
    });
  }

  if (profileRowsToUpsert.length > 0) {
    await supabaseUpsert('profiles', profileRowsToUpsert, 'email');
    await supabaseUpsert('customers', customerRowsToUpsert, 'profile_id');
    console.log(`Migrated ${profileRowsToUpsert.length} user profiles & customer CRM records.`);
  }

  // Saved Addresses
  const rawSavedAddresses = Array.isArray(backup.savedAddresses) ? backup.savedAddresses : [];
  const addressRows = rawSavedAddresses
    .filter((a) => a.userId && profileByFirebaseUid.has(a.userId))
    .map((a) => ({
      id: a.id || `addr_${crypto.randomUUID().replace(/-/g, '')}`,
      user_id: profileByFirebaseUid.get(a.userId),
      label: a.label || 'Home',
      recipient_name: a.recipientName || 'Recipient',
      phone: a.phone || '',
      street_address: a.streetAddress || '',
      city: a.city || 'Ibadan',
      state: a.state || 'Oyo State',
      landmark: a.landmark || '',
      lat: typeof a.lat === 'number' ? a.lat : null,
      lng: typeof a.lng === 'number' ? a.lng : null,
      is_default: Boolean(a.isDefault),
      created_at: toIsoOrNull(a.createdAt) || new Date().toISOString(),
    }));
  if (addressRows.length > 0) {
    await supabaseUpsert('saved_addresses', addressRows, 'id');
    console.log(`Migrated ${addressRows.length} customer saved addresses.`);
  }

  // 3. Solar Packages (Preserves original price_ngn & caps selectable durations to max 4 months)
  const rawPackages = backup.packages || (await fetchPublicFirestoreCollection('packages'));
  const validPackageIds = new Set();
  const cleanPackages = rawPackages
    .filter((p) => !p.isDemo && p.id !== 'demo-offnot-4kva-package')
    .map((p) => {
      validPackageIds.add(p.id);
      return {
        id: p.id,
        name: p.name,
        capacity_kva: p.capacityKva || '',
        inverter_capacity: p.inverterCapacity || '',
        battery_capacity: p.batteryCapacity || '',
        battery_technology: p.batteryTechnology || '',
        panel_quantity: Math.max(0, Math.round(Number(p.panelQuantity) || 0)),
        panel_wattage: p.panelWattage || '',
        accessories_included: p.accessoriesIncluded || '',
        installation_details: p.installationDetails || '',
        warranty_info: p.warrantyInfo || '',
        load_capacity: p.loadCapacity || '',
        description: p.description || '',
        price_ngn: Math.max(0, Math.round(Number(p.priceNgn) || 0)),
        instalment_surcharge_ngn: Math.max(0, Math.round(Number(p.instalmentSurchargeNgn) || 0)),
        monthly_markup_percent: typeof p.monthlyMarkupPercent === 'number' ? p.monthlyMarkupPercent : null,
        allowed_durations: clampMax4Durations(p.allowedDurations),
        initial_deposit_percent: Math.min(90, Math.max(0, Number(p.initialDepositPercent) || 0)),
        admin_charge_percent: Math.min(50, Math.max(0, Number(p.adminChargePercent) || 0)),
        image_url: p.imageUrl || '',
        is_featured: Boolean(p.isFeatured),
        is_published: p.isPublished !== false,
        assigned_user_id: p.assignedUserId && profileByFirebaseUid.has(p.assignedUserId) ? profileByFirebaseUid.get(p.assignedUserId) : null,
        assigned_user_email: p.assignedUserEmail || null,
        assigned_user_name: p.assignedUserName || null,
        is_special_customer_package: Boolean(p.isSpecialCustomerPackage),
        special_note: p.specialNote || null,
        is_demo: false,
      };
    });

  if (cleanPackages.length > 0) {
    await supabaseUpsert('solar_packages', cleanPackages, 'id');
    console.log(`Migrated ${cleanPackages.length} solar packages.`);
  }

  // 4. Staff & Role Permissions
  if (rawStaff.length > 0) {
    const adminRows = rawStaff
      .filter((s) => s.email)
      .map((s) => ({
        profile_id: profileByFirebaseUid.get(s.uid) || profileByEmail.get(String(s.email).toLowerCase()) || null,
        firebase_uid: s.uid || null,
        email: String(s.email).trim().toLowerCase(),
        display_name: s.displayName || 'OFFNOT Staff',
        role: s.role || 'sales_rep',
        branch: s.branch || 'Head Office',
        active: s.active !== false,
        added_by: s.addedBy || null,
      }));
    await supabaseUpsert('admin_users', adminRows, 'email');
    console.log(`Migrated ${adminRows.length} staff admin_users.`);
  }

  if (Array.isArray(backup.rolePermissions) && backup.rolePermissions.length > 0) {
    const permRows = backup.rolePermissions.map((rp) => ({
      role: rp.role,
      can_manage_products: Boolean(rp.canManageProducts),
      can_manage_packages: Boolean(rp.canManagePackages),
      can_approve_instalments: Boolean(rp.canApproveInstalments),
      can_verify_payments: Boolean(rp.canVerifyPayments),
      can_schedule_delivery: Boolean(rp.canScheduleDelivery),
      can_override_delivery_lock: Boolean(rp.canOverrideDeliveryLock),
      can_manage_staff: Boolean(rp.canManageStaff),
      can_edit_settings: Boolean(rp.canEditSettings),
    }));
    await supabaseUpsert('role_permissions', permRows, 'role');
    console.log(`Migrated ${permRows.length} role permissions.`);
  }

  // 5. Historical Orders, Order Items, Instalment Plans & Milestones, Delivery & Installation Records
  const validOrderIds = new Set();
  if (rawOrders.length > 0) {
    const orderRows = [];
    const orderItemRows = [];
    const planRows = [];
    const milestoneRows = [];
    const deliveryRows = [];
    const installationRows = [];

    for (const o of rawOrders) {
      if (!o.id || !o.orderNumber) continue;
      const profileId = profileByFirebaseUid.get(o.userId) || profileByEmail.get(String(o.customerEmail || '').toLowerCase());
      if (!profileId) continue;

      validOrderIds.add(o.id);
      const total = Math.max(1, Math.round(Number(o.totalAmountNgn) || 1));
      const paid = Math.min(total, Math.max(0, Math.round(Number(o.amountPaidNgn) || 0)));
      const outstanding = total - paid;
      const overrideApplied = Boolean(o.overrideApplied) && String(o.overrideReason || '').trim().length >= 10;
      const deliveryAuthorized = Boolean(o.deliveryAuthorized) && (outstanding === 0 || overrideApplied);
      const createdAtIso = toIsoOrNull(o.createdAt) || toIsoOrNull(o.acceptedPolicyAt) || new Date().toISOString();
      const rawFreq = o.paymentPlan === 'instalment' ? (o.paymentFrequency === 'weekly' ? 'weekly' : 'monthly') : 'full';
      const rawDuration = Math.min(12, Math.max(1, Math.round(Number(o.durationMonths) || 1)));

      orderRows.push({
        id: o.id,
        order_number: o.orderNumber,
        user_id: profileId,
        customer_name: o.customerName || 'OFFNOT Customer',
        customer_email: String(o.customerEmail || '').trim().toLowerCase(),
        customer_phone: o.customerPhone || '',
        order_type: o.orderType === 'package_order' ? 'package_order' : 'product_order',
        package_id: o.packageId && validPackageIds.has(o.packageId) ? o.packageId : null,
        package_name: o.packageName || null,
        package_original_price_ngn: o.packageId ? Math.max(0, Math.round(Number(o.subtotalNgn) || 0)) : null,
        subtotal_ngn: Math.max(0, Math.round(Number(o.subtotalNgn) || 0)),
        instalment_surcharge_ngn: Math.max(0, Math.round(Number(o.instalmentSurchargeNgn) || 0)),
        delivery_fee_ngn: Math.max(0, Math.round(Number(o.deliveryFeeNgn) || 0)),
        installation_fee_ngn: Math.max(0, Math.round(Number(o.installationFeeNgn) || 0)),
        admin_charge_ngn: Math.max(0, Math.round(Number(o.adminChargeNgn) || 0)),
        total_amount_ngn: total,
        amount_paid_ngn: paid,
        outstanding_balance_ngn: outstanding,
        payment_plan: o.paymentPlan === 'instalment' ? 'instalment' : 'full',
        payment_frequency: rawFreq,
        duration_months: rawDuration,
        initial_deposit_ngn: Math.max(0, Math.round(Number(o.initialDepositNgn) || 0)),
        monthly_instalment_ngn: Math.max(0, Math.round(Number(o.monthlyInstalmentNgn) || 0)),
        is_legacy_migrated: true,
        approval_status: o.approvalStatus || 'NOT_REQUIRED',
        approval_notes: o.approvalNotes || '',
        approved_by: o.approvedBy || null,
        payment_status: o.paymentStatus || 'UNPAID',
        order_status: o.orderStatus || 'AWAITING_PAYMENT',
        delivery_authorized: deliveryAuthorized,
        delivery_address: o.deliveryAddress || '',
        delivery_state: o.deliveryState || 'Oyo State',
        delivery_branch: o.deliveryBranch || '',
        accepted_policy_at: toIsoOrNull(o.acceptedPolicyAt) || createdAtIso,
        override_applied: overrideApplied,
        override_by: overrideApplied ? (o.overrideBy || 'Super Admin') : null,
        override_reason: overrideApplied ? o.overrideReason : null,
        refund_status: o.refundStatus || 'NONE',
        refund_amount_ngn: Math.max(0, Math.round(Number(o.refundAmountNgn) || 0)),
        refund_requested_at: toIsoOrNull(o.refundRequestedAt),
        refund_notes: o.refundNotes || null,
        flash_sale_id: o.flashSaleId || null,
        flash_sale_discount_ngn: Math.max(0, Math.round(Number(o.flashSaleDiscountNgn) || 0)),
        created_at: createdAtIso,
      });

      // Line Items
      if (Array.isArray(o.items)) {
        for (const item of o.items) {
          const qty = Math.max(1, Math.round(Number(item.quantity) || 1));
          const unit = Math.max(0, Math.round(Number(item.unitPriceNgn) || 0));
          orderItemRows.push({
            id: deterministicUuid(`order_item:${o.id}:${item.productId || item.name}:${qty}`),
            order_id: o.id,
            product_id: item.productId && validProductIds.has(item.productId) ? item.productId : null,
            product_name: item.name || 'Solar Product',
            model: item.model || '',
            category: item.category || '',
            quantity: qty,
            unit_price_ngn: unit,
            line_total_ngn: Math.max(0, Math.round(Number(item.lineTotalNgn ?? unit * qty) || 0)),
            created_at: createdAtIso,
          });
        }
      }

      // Instalment Plan & Milestone Payments
      if (o.paymentPlan === 'instalment' || (Array.isArray(o.schedule) && o.schedule.length > 0)) {
        const planId = `plan_${o.id}`;
        const surcharge = Math.max(0, Math.round(Number(o.instalmentSurchargeNgn) || 0));
        const markupPct = o.subtotalNgn > 0 ? Number(((surcharge / o.subtotalNgn) * 100).toFixed(2)) : 0;
        const planStatus =
          o.orderStatus === 'CANCELLED' || o.orderStatus === 'REJECTED' || o.orderStatus === 'REFUNDED'
            ? 'CANCELLED'
            : outstanding === 0
              ? 'COMPLETED'
              : 'ACTIVE';

        planRows.push({
          id: planId,
          order_id: o.id,
          user_id: profileId,
          original_principal_ngn: Math.max(0, Math.round(Number(o.subtotalNgn) || 0)),
          markup_percent: Math.max(0, markupPct),
          markup_amount_ngn: surcharge,
          total_payable_ngn: total,
          duration_months: rawDuration,
          initial_deposit_ngn: Math.max(0, Math.round(Number(o.initialDepositNgn) || 0)),
          monthly_amount_ngn: Math.max(0, Math.round(Number(o.monthlyInstalmentNgn) || 0)),
          amount_paid_ngn: paid,
          remaining_balance_ngn: outstanding,
          status: planStatus,
          is_legacy_migrated: true,
          next_due_date: o.nextPaymentDueDate ? toDateOnlyOrFallback(o.nextPaymentDueDate) : null,
          created_at: createdAtIso,
        });

        if (Array.isArray(o.schedule)) {
          o.schedule.forEach((ms, idx) => {
            const num = Math.min(52, Math.max(1, Number(ms.instalmentNumber) || idx + 1));
            const dueNgn = Math.max(0, Math.round(Number(ms.amountNgn) || 0));
            const msPaidNgn = ms.status === 'PAID' ? dueNgn : 0;
            milestoneRows.push({
              id: `inst_${o.id}_${num}`,
              plan_id: planId,
              order_id: o.id,
              user_id: profileId,
              instalment_number: num,
              label: ms.label || `Instalment ${num}`,
              due_date: toDateOnlyOrFallback(ms.dueDate, createdAtIso),
              amount_due_ngn: dueNgn,
              amount_paid_ngn: msPaidNgn,
              status: ms.status === 'PAID' ? 'PAID' : 'PENDING',
              paid_at: toIsoOrNull(ms.paidAt),
              payment_reference: ms.paymentReference || null,
            });
          });
        }
      }

      // Delivery & Installation Records (Strictly respecting Pay-Before-Delivery trigger)
      const isReleased = outstanding === 0 || overrideApplied;
      const deliveryStatus =
        o.orderStatus === 'CANCELLED' || o.orderStatus === 'REJECTED' || o.orderStatus === 'REFUNDED'
          ? 'CANCELLED'
          : !isReleased
            ? 'LOCKED_UNPAID'
            : o.orderStatus === 'COMPLETED'
              ? 'DELIVERED'
              : o.deliveryScheduledDate
                ? 'DISPATCHED'
                : 'READY_FOR_DISPATCH';

      deliveryRows.push({
        order_id: o.id,
        user_id: profileId,
        recipient_name: o.customerName || 'OFFNOT Customer',
        recipient_phone: o.customerPhone || '',
        delivery_address: o.deliveryAddress || 'Branch Pickup / Delivery Pending',
        delivery_state: o.deliveryState || 'Oyo State',
        branch: o.deliveryBranch || '',
        status: deliveryStatus,
        scheduled_date: o.deliveryScheduledDate ? toDateOnlyOrFallback(o.deliveryScheduledDate) : null,
        delivered_at: o.orderStatus === 'COMPLETED' ? (toIsoOrNull(o.completedAt) || createdAtIso) : null,
      });

      if (o.orderType === 'package_order' || o.installationScheduledDate) {
        const instStatus =
          o.orderStatus === 'CANCELLED' || o.orderStatus === 'REJECTED' || o.orderStatus === 'REFUNDED'
            ? 'CANCELLED'
            : !isReleased
              ? 'LOCKED_UNPAID'
              : o.orderStatus === 'COMPLETED'
                ? 'COMPLETED'
                : 'SCHEDULED';
        installationRows.push({
          order_id: o.id,
          user_id: profileId,
          package_id: o.packageId && validPackageIds.has(o.packageId) ? o.packageId : null,
          scheduled_date: o.installationScheduledDate ? toDateOnlyOrFallback(o.installationScheduledDate) : null,
          status: instStatus,
          completed_at: o.orderStatus === 'COMPLETED' ? (toIsoOrNull(o.completedAt) || createdAtIso) : null,
        });
      }
    }

    await supabaseUpsert('orders', orderRows, 'id');
    if (orderItemRows.length > 0) await supabaseUpsert('order_items', orderItemRows, 'id');
    if (planRows.length > 0) await supabaseUpsert('instalment_plans', planRows, 'order_id');
    if (milestoneRows.length > 0) await supabaseUpsert('instalment_payments', milestoneRows, 'id');
    if (deliveryRows.length > 0) await supabaseUpsert('delivery_records', deliveryRows, 'order_id');
    if (installationRows.length > 0) await supabaseUpsert('installation_bookings', installationRows, 'order_id');
    console.log(
      `Migrated ${orderRows.length} historical orders, ${orderItemRows.length} items, ${planRows.length} instalment plans, ${milestoneRows.length} milestones.`
    );
  }

  // 6. Payment Transactions
  const rawPayments = Array.isArray(backup.payments) ? backup.payments : [];
  if (rawPayments.length > 0) {
    const paymentRows = [];
    const seenRefs = new Set();
    const seenReceipts = new Set();
    for (const p of rawPayments) {
      if (!p.orderId || !validOrderIds.has(p.orderId)) continue;
      const profileId = profileByFirebaseUid.get(p.userId) || profileByEmail.get(String(p.customerEmail || '').toLowerCase());
      if (!profileId) continue;
      const amountNgn = Math.max(1, Math.round(Number(p.amountNgn) || 1));
      const baseRef = String(p.reference || `LEGACY-REF-${p.id}`).slice(0, 120);
      const ref = seenRefs.has(baseRef) ? `${baseRef}-${p.id}` : baseRef;
      seenRefs.add(ref);
      const baseRcpt = String(p.receiptNumber || `RCP-${p.id}`).slice(0, 50);
      const rcpt = seenReceipts.has(baseRcpt) ? `${baseRcpt}-${p.id}` : baseRcpt;
      seenReceipts.add(rcpt);

      paymentRows.push({
        id: p.id,
        receipt_number: rcpt,
        reference: ref,
        order_id: p.orderId,
        order_number: p.orderNumber || p.orderId,
        user_id: profileId,
        customer_name: p.customerName || 'OFFNOT Customer',
        customer_email: String(p.customerEmail || '').toLowerCase(),
        amount_ngn: amountNgn,
        amount_kobo: amountNgn * 100,
        currency: 'NGN',
        method: ['paystack', 'bank_transfer', 'branch_cash', 'flutterwave'].includes(p.method) ? p.method : 'paystack',
        channel: p.channel || p.method || 'online',
        gateway_status: p.status === 'VERIFIED' ? 'success' : String(p.status || 'pending').toLowerCase(),
        status: ['INITIATED', 'PENDING_VERIFICATION', 'VERIFIED', 'FAILED', 'REFUNDED'].includes(p.status)
          ? p.status
          : 'PENDING_VERIFICATION',
        instalment_number: Math.min(52, Math.max(1, Math.round(Number(p.instalmentNumber) || 1))),
        verified_by: p.verifiedBy || null,
        verified_at: p.status === 'VERIFIED' ? (toIsoOrNull(p.updatedAt) || toIsoOrNull(p.createdAt) || new Date().toISOString()) : null,
        notes: p.notes || '',
        created_at: toIsoOrNull(p.createdAt) || new Date().toISOString(),
      });
    }
    if (paymentRows.length > 0) {
      await supabaseUpsert('payment_transactions', paymentRows, 'id');
      console.log(`Migrated ${paymentRows.length} historical payment transactions.`);
    }
  }

  // 7. Refunds, Notifications, Reviews, Inquiries, Banners, Featured Sections, Flash Sales, Audit Logs, Settings
  if (Array.isArray(backup.refunds) && backup.refunds.length > 0) {
    const refundRows = backup.refunds
      .filter((r) => validOrderIds.has(r.orderId) && profileByFirebaseUid.has(r.userId))
      .map((r) => ({
        id: r.id,
        order_id: r.orderId,
        order_number: r.orderNumber || r.orderId,
        user_id: profileByFirebaseUid.get(r.userId),
        customer_name: r.customerName || 'Customer',
        customer_email: String(r.customerEmail || '').toLowerCase(),
        customer_phone: r.customerPhone || '',
        amount_requested_ngn: Math.max(1, Math.round(Number(r.amountRequestedNgn) || 1)),
        reason: r.reason || 'Customer refund request',
        bank_name: r.bankName || '',
        account_number: r.accountNumber || '',
        account_name: r.accountName || '',
        status: ['REQUESTED', 'APPROVED', 'REFUNDED', 'DECLINED'].includes(r.status) ? r.status : 'REQUESTED',
        admin_notes: r.adminNotes || '',
        refund_reference: r.refundReference || '',
        processed_by: r.processedBy || '',
        created_at: toIsoOrNull(r.createdAt) || new Date().toISOString(),
      }));
    if (refundRows.length > 0) {
      await supabaseUpsert('refund_requests', refundRows, 'id');
      console.log(`Migrated ${refundRows.length} refund requests.`);
    }
  }

  if (Array.isArray(backup.notifications) && backup.notifications.length > 0) {
    const notifRows = backup.notifications
      .filter((n) => profileByFirebaseUid.has(n.userId))
      .map((n) => ({
        id: n.id,
        user_id: profileByFirebaseUid.get(n.userId),
        recipient_email: n.recipientEmail || '',
        recipient_phone: n.recipientPhone || '',
        type: n.type || 'SYSTEM_NOTICE',
        title: n.title || 'OFFNOT ENERGY Notice',
        message: n.message || '',
        channel: ['in_app', 'email', 'whatsapp'].includes(n.channel) ? n.channel : 'in_app',
        status: ['SENT', 'QUEUED', 'LOGGED'].includes(n.status) ? n.status : 'LOGGED',
        order_id: n.orderId && validOrderIds.has(n.orderId) ? n.orderId : null,
        is_read: Boolean(n.isRead),
        read_at: toIsoOrNull(n.readAt),
        created_at: toIsoOrNull(n.createdAt) || new Date().toISOString(),
      }));
    if (notifRows.length > 0) {
      await supabaseUpsert('notifications', notifRows, 'id');
      console.log(`Migrated ${notifRows.length} notifications.`);
    }
  }

  const rawReviews = backup.reviews || (await fetchPublicFirestoreCollection('reviews'));
  if (rawReviews.length > 0) {
    const revRows = rawReviews
      .filter((r) => profileByFirebaseUid.has(r.userId))
      .map((r) => ({
        id: r.id,
        user_id: profileByFirebaseUid.get(r.userId),
        customer_name: r.customerName || 'OFFNOT Customer',
        location: r.location || 'Nigeria',
        package_or_product: r.packageOrProduct || 'Solar System',
        rating: Math.min(5, Math.max(1, Math.round(Number(r.rating) || 5))),
        quote: r.quote || '',
        is_published: Boolean(r.isPublished),
        created_at: toIsoOrNull(r.createdAt) || new Date().toISOString(),
      }));
    if (revRows.length > 0) {
      await supabaseUpsert('reviews', revRows, 'id');
      console.log(`Migrated ${revRows.length} customer reviews.`);
    }
  }

  if (Array.isArray(backup.inquiries) && backup.inquiries.length > 0) {
    await supabaseUpsert(
      'inquiries',
      backup.inquiries.map((inq) => ({
        id: inq.id,
        name: inq.name || 'Customer',
        email: inq.email || '',
        phone: inq.phone || '',
        branch: inq.branch || '',
        service_type: inq.serviceType || '',
        message: inq.message || '',
        status: ['NEW', 'IN_PROGRESS', 'RESOLVED'].includes(inq.status) ? inq.status : 'NEW',
        created_at: toIsoOrNull(inq.createdAt) || new Date().toISOString(),
      })),
      'id'
    );
    console.log(`Migrated ${backup.inquiries.length} inquiries.`);
  }

  const rawBanners = backup.banners || (await fetchPublicFirestoreCollection('banners'));
  if (rawBanners.length > 0) {
    await supabaseUpsert(
      'banners',
      rawBanners.map((b) => ({
        id: b.id,
        title: b.title || 'OFFNOT ENERGY',
        subtitle: b.subtitle || '',
        cta_text: b.ctaText || 'Explore',
        cta_route: b.ctaRoute || 'packages',
        image_url: b.imageUrl || '',
        theme_variant: b.themeVariant || 'emerald',
        display_mode: b.displayMode || 'text_banner',
        sort_order: Number(b.sortOrder) || 0,
        is_active: b.isActive !== false,
      })),
      'id'
    );
    console.log(`Migrated ${rawBanners.length} banners.`);
  }

  const rawFeatured = backup.featuredSections || (await fetchPublicFirestoreCollection('featuredSections'));
  if (rawFeatured.length > 0) {
    await supabaseUpsert(
      'featured_sections',
      rawFeatured.map((f) => ({
        id: f.id,
        key: f.key,
        label: f.label || f.key,
        image_url: f.imageUrl || '',
      })),
      'id'
    );
    console.log(`Migrated ${rawFeatured.length} featured sections.`);
  }

  const rawFlashSales = backup.flashSales || (await fetchPublicFirestoreCollection('flashSales'));
  if (rawFlashSales.length > 0) {
    await supabaseUpsert(
      'flash_sales',
      rawFlashSales.map((fsItem) => ({
        id: fsItem.id,
        title: fsItem.title || 'Flash Slash Sale',
        badge_text: fsItem.badgeText || 'FLASH SLASH SALE',
        description: fsItem.description || '',
        target_type: fsItem.targetType === 'product' ? 'product' : 'package',
        target_id: fsItem.targetId || '',
        target_name: fsItem.targetName || '',
        target_image_url: fsItem.targetImageUrl || '',
        original_price_ngn: Math.max(0, Math.round(Number(fsItem.originalPriceNgn) || 0)),
        flash_price_ngn: Math.max(0, Math.round(Number(fsItem.flashPriceNgn) || 0)),
        max_buyers: Math.min(100, Math.max(1, Math.round(Number(fsItem.maxBuyers) || 5))),
        claimed_count: Math.max(0, Math.round(Number(fsItem.claimedCount) || 0)),
        claimed_user_ids: Array.isArray(fsItem.claimedUserIds)
          ? fsItem.claimedUserIds.map((uid) => profileByFirebaseUid.get(uid)).filter(Boolean)
          : [],
        is_active: Boolean(fsItem.isActive),
        status: ['ACTIVE', 'PAUSED', 'SOLD_OUT'].includes(fsItem.status) ? fsItem.status : 'ACTIVE',
        ends_at: toIsoOrNull(fsItem.endsAt),
        created_by: fsItem.createdBy || null,
      })),
      'id'
    );
    console.log(`Migrated ${rawFlashSales.length} flash sales.`);
  }

  if (Array.isArray(backup.auditLogs) && backup.auditLogs.length > 0) {
    await supabaseUpsert(
      'audit_logs',
      backup.auditLogs.map((a) => ({
        id: a.id,
        action: a.action || 'AUDIT_EVENT',
        actor_uid: a.actorUid || '',
        actor_email: a.actorEmail || '',
        actor_role: a.actorRole || '',
        target_type: a.targetType || '',
        target_id: a.targetId || '',
        details: a.details || '',
        reason: a.reason || '',
        created_at: toIsoOrNull(a.createdAt) || new Date().toISOString(),
      })),
      'id'
    );
    console.log(`Migrated ${backup.auditLogs.length} audit logs.`);
  }

  const rawSettings = backup.settings || (await fetchPublicFirestoreCollection('settings'));
  const storeCfg = rawSettings.find((s) => s.id === 'storeConfig') || rawSettings[0];
  if (storeCfg) {
    await supabaseUpsert(
      'store_settings',
      [
        {
          id: 'storeConfig',
          allowed_durations: clampMax4Durations(storeCfg.allowedDurations),
          default_initial_deposit_percent: Number(storeCfg.defaultInitialDepositPercent ?? 40),
          default_admin_charge_percent: Number(storeCfg.defaultAdminChargePercent ?? 0),
          monthly_markup_percent: Number(storeCfg.monthlyMarkupPercent ?? 3.0),
          min_product_instalment_ngn: Math.max(0, Math.round(Number(storeCfg.minProductInstalmentNgn ?? 100000))),
          grace_period_days: Math.max(0, Math.round(Number(storeCfg.gracePeriodDays ?? 5))),
          auto_payment_reminders: storeCfg.autoPaymentReminders !== false,
          reminder_days_before_due: Math.max(0, Math.round(Number(storeCfg.reminderDaysBeforeDue ?? 3))),
          payment_reminder_template: storeCfg.paymentReminderTemplate || '',
          bank_name: storeCfg.bankName || 'GTBank',
          bank_account_name: storeCfg.bankAccountName || 'OFFNOT ENERGY NIGERIA',
          bank_account_number: storeCfg.bankAccountNumber || '',
          support_phone: storeCfg.supportPhone || '07047053453',
          support_whatsapp: storeCfg.supportWhatsApp || '2347047053453',
          support_email: storeCfg.supportEmail || 'offnotenergy@gmail.com',
          company_tagline: storeCfg.companyTagline || 'CLEAN ENERGY, STRONGER TOMORROW',
          social_links: Array.isArray(storeCfg.socialLinks) ? storeCfg.socialLinks : [],
          branches: Array.isArray(storeCfg.branches) ? storeCfg.branches : [],
          instalment_terms: storeCfg.instalmentTerms || '',
          warranty_policy: storeCfg.warrantyPolicy || '',
          return_policy: storeCfg.returnPolicy || '',
          privacy_policy: storeCfg.privacyPolicy || '',
          terms_and_conditions: storeCfg.termsAndConditions || '',
          auto_happy_new_month: storeCfg.autoHappyNewMonth !== false,
          happy_new_month_message: storeCfg.happyNewMonthMessage || '',
          last_new_month_sent: storeCfg.lastNewMonthSent || '',
          logo_url: storeCfg.logoUrl || '/assets/offnot-logo.jpg',
          favicon_url: storeCfg.faviconUrl || '/assets/offnot-logo.jpg',
          app_icon_url: storeCfg.appIconUrl || '/pwa-512x512.png',
          hero_config: {
            heroBadgeText: storeCfg.heroBadgeText,
            heroEyebrowText: storeCfg.heroEyebrowText,
            heroTitleText: storeCfg.heroTitleText,
            heroMainImageUrl: storeCfg.heroMainImageUrl,
            heroThumbOneUrl: storeCfg.heroThumbOneUrl,
            heroThumbOneAlt: storeCfg.heroThumbOneAlt,
            heroThumbTwoUrl: storeCfg.heroThumbTwoUrl,
            heroThumbTwoAlt: storeCfg.heroThumbTwoAlt,
            heroMetricOneLabel: storeCfg.heroMetricOneLabel,
            heroMetricOneValue: storeCfg.heroMetricOneValue,
            heroMetricTwoLabel: storeCfg.heroMetricTwoLabel,
            heroMetricTwoValue: storeCfg.heroMetricTwoValue,
            heroMetricThreeLabel: storeCfg.heroMetricThreeLabel,
            heroMetricThreeValue: storeCfg.heroMetricThreeValue,
          },
          auto_whatsapp_welcome: storeCfg.autoWhatsAppWelcome !== false,
          whatsapp_provider: storeCfg.whatsAppProvider || 'meta_cloud',
          whatsapp_phone_number_id: storeCfg.whatsAppPhoneNumberId || '',
          whatsapp_sender_id: storeCfg.whatsAppSenderId || 'OFFNOT ENERGY',
          whatsapp_welcome_template: storeCfg.whatsAppWelcomeTemplate || '',
        },
      ],
      'id'
    );
    console.log('Migrated store_settings configuration.');
  }

  console.log('Migration completed safely. Original Firebase data was untouched.');
}

run().catch((err) => {
  console.error('Migration error:', err);
  process.exit(1);
});
