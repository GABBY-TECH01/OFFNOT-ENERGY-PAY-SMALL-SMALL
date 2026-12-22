import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import {
  APPROVED_MONTHLY_DURATIONS,
  ALL_WEEKLY_CONFIG_DURATIONS,
  applyDefaultPricingRates,
  computeAuthoritativeInstalmentPricing,
  createDefaultInstalmentPricingConfig,
  getDefaultMonthlyServiceChargePercent,
  getDefaultWeeklyServiceChargePercent,
  normalizePricingConfig,
  resolveEffectiveItemPricingConfig,
} from '../src/shared/instalmentPricing.ts';
import { sanitizeCsvCell, serializeCsvRows } from '../src/utils/instalments.ts';
import {
  buildStaffReferralPrefix,
  computeProductDiff,
  formatLagosYmd,
  generateCandidateCustomerReferralCode,
  generateCandidateStaffReferralCode,
  getLagosDateBoundaries,
  LEGACY_REFERRAL_CODE_REGEX,
  normalizeReferralCodeInput,
  REFERRAL_ALPHABET,
  REFERRAL_CODE_FORMAT_REGEX,
  registerPhase4Routes,
  SHORT_REFERRAL_CODE_REGEX,
} from '../serverPhase4.ts';

// ---------------------------------------------------------------------------
// 1. INSTALMENT DURATION & PRICING ENGINE TESTS
// ---------------------------------------------------------------------------

test('Default monthly & weekly rates seed at 0% (weekly inactive until configured) and preserve custom overrides', () => {
  for (const m of APPROVED_MONTHLY_DURATIONS) {
    assert.equal(getDefaultMonthlyServiceChargePercent(m), 0);
  }
  assert.equal(getDefaultWeeklyServiceChargePercent(1), 0);
  assert.equal(getDefaultWeeklyServiceChargePercent(2), 0);
  assert.equal(getDefaultWeeklyServiceChargePercent(52), 0);

  const defaults = createDefaultInstalmentPricingConfig();
  assert.equal(Object.keys(defaults.monthlyRates).length, 12);
  assert.equal(Object.keys(defaults.weeklyRates).length, 52);
  for (const m of APPROVED_MONTHLY_DURATIONS) {
    assert.equal(defaults.monthlyRates[String(m)].active, true);
    assert.equal(defaults.monthlyRates[String(m)].percent, 0);
  }
  for (const w of ALL_WEEKLY_CONFIG_DURATIONS) {
    assert.equal(defaults.weeklyRates[String(w)].percent, 0);
    assert.equal(defaults.weeklyRates[String(w)].active, false);
  }

  // Preserves deliberate 0% or custom DB percentages without inventing fees
  const customNormalized = normalizePricingConfig({
    maxApprovedMonths: 12,
    monthlyRates: {
      '1': { percent: 0, active: true },
      '3': { percent: 7.5, active: false },
    },
    weeklyRates: {
      '4': { percent: 0, active: true },
      '8': { percent: 4.25, active: true },
    },
  });
  assert.equal(customNormalized.monthlyRates['1'].percent, 0);
  assert.equal(customNormalized.monthlyRates['1'].active, true);
  assert.equal(customNormalized.monthlyRates['3'].percent, 7.5);
  assert.equal(customNormalized.monthlyRates['3'].active, false);
  // Missing keys remain 0% / inactive cleanly
  assert.equal(customNormalized.monthlyRates['6'].percent, 0);
  assert.equal(customNormalized.monthlyRates['6'].active, false);
  assert.equal(customNormalized.weeklyRates['4'].percent, 0);
  assert.equal(customNormalized.weeklyRates['8'].percent, 4.25);

  // applyDefaultPricingRates resets rates to 0% while preserving active checkboxes
  const resetRates = applyDefaultPricingRates(customNormalized);
  assert.equal(resetRates.monthlyRates['1'].percent, 0);
  assert.equal(resetRates.monthlyRates['3'].active, false);
  assert.equal(resetRates.monthlyRates['3'].percent, 0);
  assert.equal(resetRates.weeklyRates['8'].active, true);
  assert.equal(resetRates.weeklyRates['8'].percent, 0);
  assert.equal(resetRates.weeklyRates['52'].active, false);
});

test('Non-compounded instalment pricing, Pay Once = 0%, and final-period remainder adjustment', () => {
  const cfg = normalizePricingConfig({
    maxApprovedMonths: 12,
    monthlyRates: {
      '1': { percent: 2, active: true },
      '2': { percent: 3, active: true },
      '3': { percent: 4, active: true },
    },
    weeklyRates: {},
  });

  const payOnce = computeAuthoritativeInstalmentPricing({
    originalPriceNgn: 150000,
    paymentFrequency: 'full',
    durationCount: 1,
    pricingConfig: cfg,
  });
  assert.equal(payOnce.approvedServiceChargePercent, 0);
  assert.equal(payOnce.serviceChargeNgn, 0);
  assert.equal(payOnce.totalPayableNgn, 150000);
  assert.equal(payOnce.schedule.length, 1);

  // 3 months => 4% configured => 100,000 + 4,000 = 104,000 / 3 = 34,666 + 34,666 + 34,668
  const threeMonths = computeAuthoritativeInstalmentPricing({
    originalPriceNgn: 100000,
    paymentFrequency: 'monthly',
    durationCount: 3,
    pricingConfig: cfg,
    startDate: new Date('2026-12-01T10:00:00.000Z'),
  });
  assert.equal(threeMonths.approvedServiceChargePercent, 4);
  assert.equal(threeMonths.serviceChargeNgn, 4000);
  assert.equal(threeMonths.totalPayableNgn, 104000);
  assert.equal(threeMonths.schedule.length, 3);
  assert.equal(threeMonths.perInstalmentNgn, 34666);
  assert.equal(threeMonths.finalInstalmentNgn, 34668);
  assert.equal(
    threeMonths.schedule.reduce((s, x) => s + x.amountNgn, 0),
    104000
  );
  assert.equal(threeMonths.snapshot.version, 1);
  assert.equal(threeMonths.snapshot.originalProductPriceNgn, 100000);
  assert.equal(threeMonths.snapshot.serviceChargeNgn, 4000);
});

test('Per-product and per-package duration restrictions work independently and honor explicit empty [] arrays', () => {
  const globalCfg = normalizePricingConfig({
    maxApprovedMonths: 12,
    monthlyRates: Object.fromEntries(APPROVED_MONTHLY_DURATIONS.map((m) => [String(m), { percent: 0, active: true }])),
    weeklyRates: {
      '2': { percent: 0, active: true },
      '4': { percent: 0, active: true },
      '8': { percent: 0, active: true },
      '12': { percent: 0, active: true },
    },
  });

  // Explicitly empty monthly array disables monthly without falling back to all 12
  const weeklyOnly = resolveEffectiveItemPricingConfig(globalCfg, {
    allowInstalment: true,
    allowedMonthlyDurations: [],
    allowedWeeklyDurations: [4, 8, 12],
  });
  for (const m of APPROVED_MONTHLY_DURATIONS) {
    assert.equal(weeklyOnly.monthlyRates[String(m)].active, false);
  }
  assert.equal(weeklyOnly.weeklyRates['4'].active, true);
  assert.equal(weeklyOnly.weeklyRates['8'].active, true);
  assert.equal(weeklyOnly.weeklyRates['12'].active, true);
  assert.equal(weeklyOnly.weeklyRates['2'].active, false);

  // Explicit empty weekly array disables weekly without blocking monthly
  const monthlyOnly = resolveEffectiveItemPricingConfig(globalCfg, {
    allowInstalment: true,
    allowedMonthlyDurations: [1, 3, 6],
    allowedWeeklyDurations: [],
  });
  assert.equal(monthlyOnly.monthlyRates['1'].active, true);
  assert.equal(monthlyOnly.monthlyRates['3'].active, true);
  assert.equal(monthlyOnly.monthlyRates['6'].active, true);
  assert.equal(monthlyOnly.monthlyRates['2'].active, false);
  assert.equal(monthlyOnly.weeklyRates['4'].active, false);
});

// ---------------------------------------------------------------------------
// 2. AFRICA/LAGOS DATE FILTER BOUNDARIES & CSV FORMULA SAFETY TESTS
// ---------------------------------------------------------------------------

test('Africa/Lagos (UTC+01:00) date filter math handles midnight boundaries accurately', () => {
  // 2026-12-16T10:00:00 WAT = 2026-12-16T09:00:00Z
  const refNow = new Date('2026-12-16T09:00:00.000Z');
  const todayBounds = getLagosDateBoundaries('today', undefined, undefined, refNow);
  assert.equal(todayBounds.lagosTodayYmd, '2026-12-16');
  // Midnight WAT on 2026-12-16 = 2026-12-15T23:00:00.000Z
  assert.equal(todayBounds.startIso, '2026-12-15T23:00:00.000Z');
  assert.equal(todayBounds.endExclusiveIso, '2026-12-16T23:00:00.000Z');

  // Timestamp at 22:59:00Z on Dec 15 = 23:59 WAT Dec 15 (Yesterday!)
  assert.equal(formatLagosYmd('2026-12-15T22:59:00.000Z'), '2026-12-15');
  // Timestamp at 23:01:00Z on Dec 15 = 00:01 WAT Dec 16 (Today!)
  assert.equal(formatLagosYmd('2026-12-15T23:01:00.000Z'), '2026-12-16');

  const yesterdayBounds = getLagosDateBoundaries('yesterday', undefined, undefined, refNow);
  assert.equal(yesterdayBounds.startIso, '2026-12-14T23:00:00.000Z');
  assert.equal(yesterdayBounds.endExclusiveIso, '2026-12-15T23:00:00.000Z');

  const customBounds = getLagosDateBoundaries('custom', '2026-12-01', '2026-12-07', refNow);
  assert.equal(customBounds.startIso, '2026-11-30T23:00:00.000Z');
  assert.equal(customBounds.endExclusiveIso, '2026-12-07T23:00:00.000Z');
});

test('CSV export neutralizes formula-injection payloads (=, +, -, @, tab, cr)', () => {
  assert.equal(sanitizeCsvCell('=CMD("calc")'), '"\'=CMD(""calc"")"');
  assert.equal(sanitizeCsvCell('+1+1'), '"\'+1+1"');
  assert.equal(sanitizeCsvCell('-2*3'), '"\'-2*3"');
  assert.equal(sanitizeCsvCell('@SUM(A1:A2)'), '"\'@SUM(A1:A2)"');
  assert.equal(sanitizeCsvCell('\twhoami'), '"\'\twhoami"');
  assert.equal(sanitizeCsvCell('Safe Text'), '"Safe Text"');

  const csv = serializeCsvRows([
    { Staff: '=EVIL()', Customer: 'Amina Bello', Code: 'OFF-ADH-K7M2P' },
  ]);
  assert.ok(csv.includes('"\'=EVIL()"'));
  assert.ok(csv.includes('"Amina Bello"'));
});

test('Referral code normalization, 5-char alphanumeric generation format, and legacy OFF-* compatibility', () => {
  assert.equal(normalizeReferralCodeInput('  off - sls - k7m2p  '), 'OFF-SLS-K7M2P');
  assert.equal(normalizeReferralCodeInput('  k4 m9p '), 'K4M9P');
  assert.equal(buildStaffReferralPrefix('ad_hoc_staff'), 'ADH');
  assert.equal(buildStaffReferralPrefix('sales_rep'), 'SLS');
  assert.equal(buildStaffReferralPrefix('technician'), 'TCH');
  assert.equal(REFERRAL_ALPHABET.includes('0'), false);
  assert.equal(REFERRAL_ALPHABET.includes('O'), false);
  assert.equal(REFERRAL_ALPHABET.includes('1'), false);
  assert.equal(REFERRAL_ALPHABET.includes('I'), false);

  for (let i = 0; i < 20; i++) {
    const staffCode = generateCandidateStaffReferralCode('ad_hoc_staff');
    assert.match(staffCode, SHORT_REFERRAL_CODE_REGEX);
    assert.match(staffCode, REFERRAL_CODE_FORMAT_REGEX);
    assert.equal(staffCode.length, 5);
    assert.equal(/[-0O1I]/.test(staffCode), false);

    const custCode = generateCandidateCustomerReferralCode();
    assert.match(custCode, SHORT_REFERRAL_CODE_REGEX);
    assert.match(custCode, REFERRAL_CODE_FORMAT_REGEX);
    assert.equal(custCode.length, 5);
    assert.equal(/[-0O1I]/.test(custCode), false);
  }

  // Legacy prefixed codes remain accepted
  assert.match('OFF-SUP-87YC3', LEGACY_REFERRAL_CODE_REGEX);
  assert.match('OFF-SUP-87YC3', REFERRAL_CODE_FORMAT_REGEX);
  assert.match('OFF-CUS-K7M2P', REFERRAL_CODE_FORMAT_REGEX);
});

// ---------------------------------------------------------------------------
// 3. PRODUCT CHANGE DIFF + FULL EXPRESS API WORKFLOW HARNESS
// ---------------------------------------------------------------------------

test('computeProductDiff preserves images when not changed and ignores identical values', () => {
  const { proposedChanges, diffs } = computeProductDiff(
    {
      name: '5kVA Hybrid Inverter',
      model: 'OFF-5K-HYB',
      category: 'Hybrid Inverters',
      priceNgn: 850000,
      installerPriceNgn: 790000,
      stock: 10,
      imageUrl: 'https://cdn.offnotenergy.com/products/inv5k.webp',
      galleryImages: ['https://cdn.offnotenergy.com/products/inv5k-2.webp'],
    },
    {
      name: '5kVA Hybrid Inverter',
      priceNgn: 880000,
      stock: 12,
    }
  );
  assert.equal(diffs.length, 2);
  assert.deepEqual(
    diffs.map((d) => d.field),
    ['priceNgn', 'stock']
  );
  assert.equal(proposedChanges.imageUrl, undefined);
  assert.equal(proposedChanges.galleryImages, undefined);
});

test('Phase 4 Express API endpoints enforce referrals, portal stats, Lagos analytics, and Sales Rep approval workflow', async () => {
  // In-memory mock store representing Supabase tables
  const db = {
    profiles: [
      {
        id: 'prof_cust_1',
        email: 'customer1@example.com',
        display_name: 'Tunde Adeyemi',
        phone: '08031112222',
        phone_normalized: '2348031112222',
        account_type: 'end_user',
        waitlist_status: 'WAITLIST',
        disabled: false,
      },
      {
        id: 'prof_adhoc_1',
        email: 'adhoc@offnotenergy.com',
        display_name: 'Chidi Field',
        phone: '08035556666',
        phone_normalized: '2348035556666',
        account_type: 'end_user',
        disabled: false,
      },
      {
        id: 'prof_sales_1',
        email: 'sales@offnotenergy.com',
        display_name: 'Ngozi Sales',
        phone: '08037778888',
        phone_normalized: '2348037778888',
        account_type: 'end_user',
        disabled: false,
      },
      {
        id: 'prof_cust_2',
        email: 'customer2@example.com',
        display_name: 'Kemi Balogun',
        phone: '08032223333',
        phone_normalized: '2348032223333',
        account_type: 'end_user',
        waitlist_status: 'WAITLIST',
        disabled: false,
      },
      {
        id: 'prof_cust_3',
        email: 'customer3@example.com',
        display_name: 'Sadiq Musa',
        phone: '08034445555',
        phone_normalized: '2348034445555',
        account_type: 'end_user',
        waitlist_status: 'WAITLIST',
        disabled: false,
      },
      {
        id: 'prof_mgr_1',
        email: 'manager@offnotenergy.com',
        display_name: 'Ade Manager',
        phone: '08039990000',
        phone_normalized: '2348039990000',
        account_type: 'end_user',
        disabled: false,
      },
    ] as Array<Record<string, unknown>>,
    admin_users: [
      {
        id: 'adm_adhoc',
        profile_id: 'prof_adhoc_1',
        email: 'adhoc@offnotenergy.com',
        display_name: 'Chidi Field',
        role: 'ad_hoc_staff',
        branch: 'Ibadan Main',
        active: true,
      },
      {
        id: 'adm_sales',
        profile_id: 'prof_sales_1',
        email: 'sales@offnotenergy.com',
        display_name: 'Ngozi Sales',
        role: 'sales_rep',
        branch: 'Ibadan Main',
        active: true,
      },
      {
        id: 'adm_mgr',
        profile_id: 'prof_mgr_1',
        email: 'manager@offnotenergy.com',
        display_name: 'Ade Manager',
        role: 'manager',
        branch: 'Head Office',
        active: true,
      },
    ] as Array<Record<string, unknown>>,
    staff_referral_codes: [
      {
        id: 'ref_adhoc_1',
        staff_profile_id: 'prof_adhoc_1',
        staff_email: 'adhoc@offnotenergy.com',
        staff_name: 'Chidi Field',
        staff_role: 'ad_hoc_staff',
        branch: 'Ibadan Main',
        referral_code: 'OFF-ADH-K7M2P',
        is_active: true,
        deactivated_at: null,
        created_at: '2026-12-01T08:00:00.000Z',
      },
    ] as Array<Record<string, unknown>>,
    customer_referral_codes: [] as Array<Record<string, unknown>>,
    customer_registration_attributions: [
      {
        id: 'attr_past_1',
        customer_profile_id: 'prof_cust_old',
        customer_name: 'Old Customer',
        customer_phone: '08030001111',
        customer_email: 'old@example.com',
        staff_profile_id: 'prof_adhoc_1',
        staff_name: 'Chidi Field',
        staff_email: 'adhoc@offnotenergy.com',
        staff_role: 'ad_hoc_staff',
        branch: 'Ibadan Main',
        registration_source: 'STAFF_ASSISTED',
        referral_code_used: 'OFF-ADH-K7M2P',
        referral_code_id: 'ref_adhoc_1',
        waitlist_status: 'WAITLIST',
        account_status: 'WAITLIST',
        activation_status: 'ACTIVATED',
        created_at: new Date().toISOString(),
      },
    ] as Array<Record<string, unknown>>,
    customers: [
      { id: 'cust_1', profile_id: 'prof_cust_1' },
      { id: 'cust_2', profile_id: 'prof_cust_2' },
      { id: 'cust_3', profile_id: 'prof_cust_3' },
    ] as Array<Record<string, unknown>>,
    products: [
      {
        id: 'prod_1',
        name: '10kWh LiFePO4 Battery',
        model: 'OFF-BAT-10K',
        category: 'Lithium Batteries',
        description: '48V 200Ah Lithium Pack',
        specs: '48V 200Ah',
        price_ngn: 2100000,
        installer_price_ngn: 1980000,
        stock: 5,
        warranty: '5 Years',
        allow_instalment: true,
        requires_installation: true,
        is_best_seller: true,
        is_published: true,
        image_url: 'https://cdn.offnotenergy.com/products/bat10k.webp',
        gallery_images: ['https://cdn.offnotenergy.com/products/bat10k-g1.webp'],
        updated_at: '2026-12-10T12:00:00.000Z',
        inventory: [{ stock_quantity: 5, low_stock_threshold: 2 }],
      },
    ] as Array<Record<string, unknown>>,
    inventory: [{ product_id: 'prod_1', stock_quantity: 5, low_stock_threshold: 2 }] as Array<
      Record<string, unknown>
    >,
    product_change_requests: [] as Array<Record<string, unknown>>,
    audit_logs: [] as Array<Record<string, unknown>>,
    notifications: [] as Array<Record<string, unknown>>,
  };

  function matchFilters(row: Record<string, unknown>, query: URLSearchParams): boolean {
    for (const [k, rawVal] of query.entries()) {
      if (['select', 'order', 'limit', 'on_conflict'].includes(k)) continue;
      if (k === 'or') {
        const inner = rawVal.slice(1, -1); // strip (...)
        const parts = inner.split(',');
        const anyMatch = parts.some((part) => {
          const [col, op, ...rest] = part.split('.');
          const val = rest.join('.').replace(/^"|"$/g, '');
          if (op === 'eq') return String(row[col] ?? '') === val;
          if (op === 'ilike') return String(row[col] ?? '').toLowerCase() === val.toLowerCase();
          return false;
        });
        if (!anyMatch) return false;
        continue;
      }
      const dotIdx = rawVal.indexOf('.');
      const op = rawVal.slice(0, dotIdx);
      const val = rawVal.slice(dotIdx + 1);
      if (op === 'eq' && String(row[k] ?? '') !== val) return false;
      if (op === 'neq' && String(row[k] ?? '') === val) return false;
      if (op === 'ilike' && String(row[k] ?? '').toLowerCase() !== val.toLowerCase()) return false;
    }
    return true;
  }

  const fetchSupabaseRest = async <T>(
    pathAndQuery: string,
    options?: { method?: string; body?: unknown }
  ): Promise<{ ok: boolean; status: number; data: T | null; message?: string }> => {
    const [tableName, qStr = ''] = pathAndQuery.split('?');
    const params = new URLSearchParams(qStr);
    const method = (options?.method || 'GET').toUpperCase();
    const rows = (db as Record<string, Array<Record<string, unknown>>>)[tableName];
    if (!rows) return { ok: false, status: 404, data: null, message: `Unknown table ${tableName}` };

    if (method === 'GET') {
      const filtered = rows.filter((r) => matchFilters(r, params));
      return { ok: true, status: 200, data: filtered as unknown as T };
    }
    if (method === 'POST') {
      const bodyObj = { ...(options?.body as Record<string, unknown>) };
      if (!bodyObj.created_at) bodyObj.created_at = new Date().toISOString();
      if (tableName === 'inventory') {
        const idx = rows.findIndex((r) => r.product_id === bodyObj.product_id);
        if (idx >= 0) {
          rows[idx] = { ...rows[idx], ...bodyObj };
        } else {
          rows.push(bodyObj);
        }
        return { ok: true, status: 201, data: [bodyObj] as unknown as T };
      }
      rows.push(bodyObj);
      return { ok: true, status: 201, data: [bodyObj] as unknown as T };
    }
    if (method === 'PATCH') {
      const patch = (options?.body || {}) as Record<string, unknown>;
      const updated: Array<Record<string, unknown>> = [];
      for (const r of rows) {
        if (matchFilters(r, params)) {
          Object.assign(r, patch);
          updated.push(r);
        }
      }
      return { ok: true, status: 200, data: updated as unknown as T };
    }
    return { ok: false, status: 400, data: null };
  };

  const tokenUserMap: Record<string, { uid: string; email: string; displayName: string }> = {
    'tok-cust': { uid: 'prof_cust_1', email: 'customer1@example.com', displayName: 'Tunde Adeyemi' },
    'tok-cust2': { uid: 'prof_cust_2', email: 'customer2@example.com', displayName: 'Kemi Balogun' },
    'tok-cust3': { uid: 'prof_cust_3', email: 'customer3@example.com', displayName: 'Sadiq Musa' },
    'tok-adhoc': { uid: 'prof_adhoc_1', email: 'adhoc@offnotenergy.com', displayName: 'Chidi Field' },
    'tok-sales': { uid: 'prof_sales_1', email: 'sales@offnotenergy.com', displayName: 'Ngozi Sales' },
    'tok-mgr': { uid: 'prof_mgr_1', email: 'manager@offnotenergy.com', displayName: 'Ade Manager' },
  };

  const app = express();
  app.use(express.json());
  registerPhase4Routes(app, {
    getSupabaseServerConfig: () => ({
      url: 'https://mock.supabase.co',
      publishableKey: 'sb_publishable_mock',
      secretKey: 'sb_secret_mock',
      secretFormat: 'sb_secret',
    }),
    fetchSupabaseRest,
    verifyCallerFromRequest: async (req) => {
      const tok = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
      const u = tokenUserMap[tok];
      if (!u) throw new Error('UNAUTHORIZED:Invalid test token');
      return { uid: u.uid, email: u.email, emailVerified: true, displayName: u.displayName };
    },
    lookupSupabaseStaffAndProfile: async (uid, email) => {
      const prof = db.profiles.find(
        (p) => p.id === uid || String(p.email).toLowerCase() === email.toLowerCase()
      ) as any;
      const adm = db.admin_users.find(
        (a) => a.profile_id === uid || String(a.email).toLowerCase() === email.toLowerCase()
      ) as any;
      return {
        schemaReady: true,
        profile: prof || null,
        adminUser: adm || null,
      };
    },
    isSchemaCacheMissingColumnError: () => false,
    normalizePhoneE164Digits: (raw) => {
      const d = raw.replace(/\D/g, '');
      return d.startsWith('0') && d.length >= 10 ? `234${d.slice(1)}` : d;
    },
    getCanonicalUrl: () => 'https://www.offnotenergy.com',
  });

  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;

    // A. Validate blank referral code -> optionalEmpty: true
    const blankRes = await fetch(`${base}/api/auth/validate-referral-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ referralCode: '' }),
    });
    assert.equal(blankRes.status, 200);
    assert.equal((await blankRes.json()).optionalEmpty, true);

    // B. Validate lowercase / spaced valid referral code -> normalized & valid
    const validRes = await fetch(`${base}/api/auth/validate-referral-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        referralCode: ' off-adh-k7m2p ',
        email: 'customer1@example.com',
        phone: '08031112222',
      }),
    });
    assert.equal(validRes.status, 200);
    const validJson = await validRes.json();
    assert.equal(validJson.valid, true);
    assert.equal(validJson.referralCode, 'OFF-ADH-K7M2P');

    // C. Self-referral rejection (both email/phone and frontend customerEmail/customerPhone)
    const selfRefRes = await fetch(`${base}/api/auth/validate-referral-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        referralCode: 'OFF-ADH-K7M2P',
        email: 'adhoc@offnotenergy.com',
        phone: '08035556666',
      }),
    });
    assert.equal(selfRefRes.status, 400);
    assert.equal((await selfRefRes.json()).error, 'SELF_REFERRAL_FORBIDDEN');

    const frontendSelfRefRes = await fetch(`${base}/api/auth/validate-referral-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        referralCode: 'OFF-ADH-K7M2P',
        customerEmail: 'adhoc@offnotenergy.com',
        customerPhone: '08035556666',
      }),
    });
    assert.equal(frontendSelfRefRes.status, 400);
    assert.equal((await frontendSelfRefRes.json()).error, 'SELF_REFERRAL_FORBIDDEN');

    // D. Invalid code rejection
    const badRes = await fetch(`${base}/api/auth/validate-referral-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ referralCode: 'OFF-NOPE-00000' }),
    });
    assert.equal(badRes.status, 400);
    assert.equal((await badRes.json()).error, 'INVALID_REFERRAL_CODE');

    // E. Apply referral on customer signup -> STAFF_ASSISTED + waitlist preserved
    const applyRes = await fetch(`${base}/api/auth/apply-referral`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-cust',
      },
      body: JSON.stringify({ referralCode: 'OFF-ADH-K7M2P', name: 'Tunde Adeyemi', phone: '08031112222' }),
    });
    assert.equal(applyRes.status, 200);
    const applyJson = await applyRes.json();
    assert.equal(applyJson.registrationSource, 'STAFF_ASSISTED');
    assert.equal(applyJson.referralCodeUsed, 'OFF-ADH-K7M2P');
    assert.equal(db.profiles[0].waitlist_status, 'WAITLIST');

    // Single valid attribution deduplication
    const dupApplyRes = await fetch(`${base}/api/auth/apply-referral`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-cust',
      },
      body: JSON.stringify({ referralCode: 'OFF-ADH-K7M2P' }),
    });
    assert.equal((await dupApplyRes.json()).alreadyAttributed, true);

    // F. Staff My Referral Code portal stats
    const myCodeRes = await fetch(`${base}/api/staff/my-referral-code`, {
      headers: { Authorization: 'Bearer tok-adhoc' },
    });
    assert.equal(myCodeRes.status, 200);
    const myCodeJson = await myCodeRes.json();
    assert.equal(myCodeJson.codeInfo.referralCode, 'OFF-ADH-K7M2P');
    assert.equal(myCodeJson.totalCount, 2);
    assert.equal(myCodeJson.todayCount, 2);

    // G. Management deactivates code -> future validation rejects, past attribution count preserved
    const toggleRes = await fetch(`${base}/api/admin/referral-codes/toggle`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-mgr',
      },
      body: JSON.stringify({ referralCodeId: 'ref_adhoc_1', isActive: false, reason: 'Contract ended' }),
    });
    assert.equal(toggleRes.status, 200);
    const inactiveCheck = await fetch(`${base}/api/auth/validate-referral-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ referralCode: 'OFF-ADH-K7M2P' }),
    });
    assert.equal(inactiveCheck.status, 400);
    assert.equal((await inactiveCheck.json()).error, 'INACTIVE_REFERRAL_CODE');

    const perfRes = await fetch(`${base}/api/admin/referral-performance?range=today`, {
      headers: { Authorization: 'Bearer tok-mgr' },
    });
    assert.equal(perfRes.status, 200);
    const perfJson = await perfRes.json();
    const adhocRow = perfJson.staffPerformance.find((r: any) => r.staffEmail === 'adhoc@offnotenergy.com');
    assert.equal(adhocRow.totalReferrals, 2);
    assert.equal(adhocRow.codeActive, false);
    assert.ok(perfJson.adhocDailyComparison.length >= 1);

    // H. Non-management staff blocked from referral performance & approval decision
    const adhocPerfBlocked = await fetch(`${base}/api/admin/referral-performance`, {
      headers: { Authorization: 'Bearer tok-adhoc' },
    });
    assert.equal(adhocPerfBlocked.status, 403);

    // I. Sales Rep submits product change request (requires reason)
    const noReasonPcr = await fetch(`${base}/api/staff/product-change-requests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-sales',
      },
      body: JSON.stringify({ productId: 'prod_1', reason: '', proposed: { priceNgn: 2250000 } }),
    });
    assert.equal(noReasonPcr.status, 400);

    const submitPcr = await fetch(`${base}/api/staff/product-change-requests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-sales',
      },
      body: JSON.stringify({
        productId: 'prod_1',
        reason: 'Supplier FX rate adjustment',
        proposed: { priceNgn: 2250000, stock: 8 },
      }),
    });
    assert.equal(submitPcr.status, 201);
    const pcrJson = await submitPcr.json();
    const requestId = pcrJson.request.id;
    // Live product stays untouched until approval!
    assert.equal(db.products[0].price_ngn, 2100000);

    // Reject requires rejection reason
    const rejectMissingReason = await fetch(
      `${base}/api/admin/product-change-requests/${requestId}/decision`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-mgr',
        },
        body: JSON.stringify({ decision: 'REJECTED', rejectionReason: '' }),
      }
    );
    assert.equal(rejectMissingReason.status, 400);

    // Management approves -> live product updates AND images remain intact
    const approveRes = await fetch(
      `${base}/api/admin/product-change-requests/${requestId}/decision`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-mgr',
        },
        body: JSON.stringify({ decision: 'APPROVED' }),
      }
    );
    assert.equal(approveRes.status, 200);
    assert.equal(db.products[0].price_ngn, 2250000);
    assert.equal(db.inventory[0].stock_quantity, 8);
    assert.equal(db.products[0].image_url, 'https://cdn.offnotenergy.com/products/bat10k.webp');
    assert.deepEqual(db.products[0].gallery_images, [
      'https://cdn.offnotenergy.com/products/bat10k-g1.webp',
    ]);
    assert.ok(db.audit_logs.some((a) => a.action === 'APPROVE_PRODUCT_CHANGE_REQUEST'));
    assert.ok(db.notifications.some((n) => n.type === 'PRODUCT_CHANGE_REQUEST_APPROVED'));

    // J. Optimistic concurrency conflict (409 STALE_CHANGE_REQUEST)
    db.products[0].updated_at = '2026-12-16T01:00:00.000Z';
    const staleSubmit = await fetch(`${base}/api/staff/product-change-requests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-sales',
      },
      body: JSON.stringify({
        productId: 'prod_1',
        reason: 'Second price update proposal',
        proposed: { priceNgn: 2300000 },
      }),
    });
    const staleId = (await staleSubmit.json()).request.id;
    // Direct management edit happens before approval
    db.products[0].updated_at = '2026-12-16T05:00:00.000Z';
    const staleApprove = await fetch(
      `${base}/api/admin/product-change-requests/${staleId}/decision`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-mgr',
        },
        body: JSON.stringify({ decision: 'APPROVED' }),
      }
    );
    assert.equal(staleApprove.status, 409);
    assert.equal((await staleApprove.json()).error, 'STALE_CHANGE_REQUEST');

    // K. Customer Referral Code generation, self-referral protection, valid referral & non-blocking invalid fallback
    const custCodeRes = await fetch(`${base}/api/customer/my-referral-code`, {
      headers: { Authorization: 'Bearer tok-cust' },
    });
    assert.equal(custCodeRes.status, 200);
    const custCodeJson = await custCodeRes.json();
    const myCustomerCode = custCodeJson.codeInfo.referralCode;
    assert.match(myCustomerCode, SHORT_REFERRAL_CODE_REGEX);

    // Customer self-referral blocked by validate endpoint
    const custSelfVal = await fetch(`${base}/api/auth/validate-referral-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ referralCode: myCustomerCode, email: 'customer1@example.com' }),
    });
    assert.equal(custSelfVal.status, 400);
    assert.equal((await custSelfVal.json()).error, 'SELF_REFERRAL_FORBIDDEN');

    // Another customer applies customer1's code -> CUSTOMER_REFERRAL, referral_code_id null (staff FK safe)
    const applyCustRef = await fetch(`${base}/api/auth/apply-referral`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-cust2',
      },
      body: JSON.stringify({ referralCode: myCustomerCode, name: 'Kemi Balogun', phone: '08032223333' }),
    });
    assert.equal(applyCustRef.status, 200);
    const applyCustJson = await applyCustRef.json();
    assert.equal(applyCustJson.registrationSource, 'CUSTOMER_REFERRAL');
    assert.equal(applyCustJson.referralOwnerType, 'customer');
    assert.equal(applyCustJson.referralCodeUsed, myCustomerCode);
    const cust2Prof = db.profiles.find((p) => p.id === 'prof_cust_2') as Record<string, unknown>;
    assert.equal(cust2Prof.referrer_profile_id, 'prof_cust_1');
    assert.equal(cust2Prof.referral_code_id, null);

    // Invalid referral code during registration MUST NOT block customer3 -> SELF_REGISTRATION + warning
    const nonBlockingInvalid = await fetch(`${base}/api/auth/apply-referral`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-cust3',
      },
      body: JSON.stringify({ referralCode: 'INVALID-CODE-999', name: 'Sadiq Musa', phone: '08034445555' }),
    });
    assert.equal(nonBlockingInvalid.status, 200);
    const nonBlockingJson = await nonBlockingInvalid.json();
    assert.equal(nonBlockingJson.registrationSource, 'SELF_REGISTRATION');
    assert.equal(nonBlockingJson.referralApplied, false);
    assert.ok(typeof nonBlockingJson.referralWarning === 'string' && nonBlockingJson.referralWarning.length > 0);

    // Customer1's referral summary now lists Kemi Balogun
    const custCodeRefresh = await fetch(`${base}/api/customer/my-referral-code`, {
      headers: { Authorization: 'Bearer tok-cust' },
    });
    assert.equal(custCodeRefresh.status, 200);
    const custRefreshJson = await custCodeRefresh.json();
    assert.equal(custRefreshJson.totalCount, 1);
    assert.equal(custRefreshJson.referrals[0].customerName, 'Kemi Balogun');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

// ---------------------------------------------------------------------------
// 4. PHONE ACTIVATION UI REMOVAL STATIC CHECK
// ---------------------------------------------------------------------------

test('PhoneActivationModal and Activate Phone Account UI are removed from active registration & login flows', () => {
  const filesToCheck = [
    'src/pages/AuthPage.tsx',
    'src/pages/WaitlistLandingPage.tsx',
    'src/components/StaffCustomerRegistrationPanel.tsx',
    'src/App.tsx',
  ];
  for (const rel of filesToCheck) {
    const content = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
    assert.equal(
      content.includes('PhoneActivationModal'),
      false,
      `Found PhoneActivationModal reference in ${rel}`
    );
    assert.equal(
      content.includes('Activate Phone Account'),
      false,
      `Found Activate Phone Account UI text in ${rel}`
    );
    assert.equal(
      content.includes('Recover via Phone OTP'),
      false,
      `Found Recover via Phone OTP UI text in ${rel}`
    );
  }
});

// ---------------------------------------------------------------------------
// 5. AUDIT REGRESSION CHECKS: 12-MONTH DEFAULTS, EMPTY [], SQL & FETCH SAFETY
// ---------------------------------------------------------------------------

test('Legacy 0% configs are preserved untouched while empty [] selections are honored', () => {
  // Stored 0% and unchecked durations must NEVER be overwritten with invented percentages
  const preservedZero = normalizePricingConfig({
    maxApprovedMonths: 4,
    monthlyRates: {
      '1': { percent: 0, active: true },
      '2': { percent: 0, active: true },
      '3': { percent: 0, active: true },
      '4': { percent: 0, active: true },
      '5': { percent: 0, active: false },
      '6': { percent: 0, active: false },
      '9': { percent: 0, active: false },
      '12': { percent: 0, active: false },
    },
    weeklyRates: {
      '2': { percent: 0, active: true },
      '4': { percent: 0, active: true },
      '24': { percent: 0, active: false },
      '52': { percent: 0, active: false },
    },
  });
  assert.equal(preservedZero.maxApprovedMonths, 12);
  assert.equal(preservedZero.monthlyRates['1'].percent, 0);
  assert.equal(preservedZero.monthlyRates['1'].active, true);
  assert.equal(preservedZero.monthlyRates['5'].active, false);
  assert.equal(preservedZero.monthlyRates['12'].active, false);
  assert.equal(preservedZero.weeklyRates['4'].active, true);
  assert.equal(preservedZero.weeklyRates['52'].active, false);

  // Deliberately unchecked all 12 months & empty legacy allowedDurations array must NOT revert
  const allUnchecked = normalizePricingConfig({
    maxApprovedMonths: 12,
    monthlyRates: Object.fromEntries(
      APPROVED_MONTHLY_DURATIONS.map((m) => [String(m), { percent: 5, active: false }])
    ),
    weeklyRates: {},
  });
  for (const m of APPROVED_MONTHLY_DURATIONS) {
    assert.equal(allUnchecked.monthlyRates[String(m)].active, false);
    assert.equal(allUnchecked.monthlyRates[String(m)].percent, 5);
  }

  const pkgEmptyLegacy = resolveEffectiveItemPricingConfig(
    createDefaultInstalmentPricingConfig(),
    undefined,
    []
  );
  for (const m of APPROVED_MONTHLY_DURATIONS) {
    assert.equal(pkgEmptyLegacy.monthlyRates[String(m)].active, false);
  }
});

test('SQL migration 202612170001 follows dependency order, preserves history via ON DELETE SET NULL, avoids invented rates, and enforces 12m/52w constraints', () => {
  const sql = fs.readFileSync(
    path.join(process.cwd(), 'supabase/migrations/202612170001_instalments_approvals_referrals.sql'),
    'utf8'
  );
  const lower = sql.replace(/--[^\n]*/g, '').toLowerCase();

  // Transaction wrapping & no silent exception swallowers
  assert.ok(lower.includes('begin;'));
  assert.ok(lower.includes('commit;'));
  assert.equal(/exception\s+when\s+others/.test(lower), false);

  // Dependency ordering: parent tables created BEFORE functions, FK columns, policies, realtime
  const idxStaffRefTbl = lower.indexOf('create table if not exists public.staff_referral_codes');
  const idxCustRefTbl = lower.indexOf('create table if not exists public.customer_referral_codes');
  const idxPcrTbl = lower.indexOf('create table if not exists public.product_change_requests');
  const idxGenStaffFn = lower.indexOf('create or replace function public.generate_offnot_referral_code');
  const idxGenCustFn = lower.indexOf('create or replace function public.generate_offnot_customer_referral_code');
  const idxProfileFks = lower.indexOf('add column if not exists referral_code_id text references public.staff_referral_codes');

  assert.ok(idxStaffRefTbl > 0 && idxCustRefTbl > 0 && idxPcrTbl > 0);
  assert.ok(idxGenStaffFn > idxStaffRefTbl);
  assert.ok(idxGenCustFn > idxCustRefTbl);
  assert.ok(idxProfileFks > idxStaffRefTbl && idxProfileFks > idxCustRefTbl);

  // Historical preservation (ON DELETE SET NULL, no ON DELETE CASCADE on referral/approval tables)
  assert.ok(lower.includes('references public.profiles(id) on delete set null'));
  assert.ok(lower.includes('references public.products(id) on delete set null'));
  assert.equal(
    /product_change_requests[\s\S]{0,400}on delete cascade/.test(lower),
    false,
    'product_change_requests must not cascade-delete approval history'
  );
  assert.equal(
    /customer_referral_codes[\s\S]{0,400}on delete cascade/.test(lower),
    false,
    'customer_referral_codes must not cascade-delete referral history'
  );

  // Reconciled pricing_rate_audit_logs schema & RLS
  assert.ok(lower.includes('actor_profile_id'));
  assert.ok(lower.includes('actor_email'));
  assert.ok(lower.includes('actor_role'));

  // No invented percentage fees & non-destructive store_settings initialization
  assert.equal(lower.includes('v_m + 1'), false);
  assert.equal(lower.includes('0.5 +'), false);
  assert.ok(lower.includes('if found and v_cfg is null then'));

  // Customer referral trigger & backfill
  assert.ok(lower.includes('trg_profiles_provision_customer_referral'));
  assert.ok(lower.includes('provision_customer_referral_code_for_profile'));

  // Guard triggers attached + dynamic products/inventory non-SELECT drop
  assert.ok(lower.includes('trg_guard_profile_columns'));
  assert.ok(lower.includes('trg_guard_customer_columns'));
  assert.ok(lower.includes("create policy \"products_manager_insert\""));
  assert.ok(lower.includes("create policy \"inventory_manager_insert\""));

  // Order & instalment composite duration rules + legacy preservation
  assert.ok(lower.includes('duration_months between 1 and 12'));
  assert.ok(lower.includes('enforce_new_order_instalment_rules'));
  assert.ok(lower.includes('trg_orders_instalment_rules'));
  assert.ok(lower.includes('trg_plans_instalment_rules'));
  assert.ok(lower.includes("create policy \"instalment_plans_owner_insert\""));
  assert.ok(sql.includes("'CUSTOMER_REFERRAL'"));
  assert.ok(lower.includes("notify pgrst, 'reload schema';"));
});

test('Application code never assigns window.fetch or calls legacy getIdToken', () => {
  const srcFiles = [
    'index.html',
    'src/main.tsx',
    'src/App.tsx',
    'src/context/AuthContext.tsx',
    'src/context/StoreContext.tsx',
    'src/pages/AdminDashboardPage.tsx',
    'src/pages/CustomerDashboardPage.tsx',
  ];
  for (const rel of srcFiles) {
    const content = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
    assert.equal(
      /window\.fetch\s*=/.test(content),
      false,
      `Unexpected window.fetch assignment found in ${rel}`
    );
    assert.equal(
      /\.getIdToken\s*\(/.test(content),
      false,
      `Legacy .getIdToken() call still exists in ${rel}`
    );
  }
});

test('Vercel routing config enforces single apex->www redirect without asset redirects, excludes static assets from SPA fallback, and sets strict CSP headers', () => {
  const vercelCfg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'vercel.json'), 'utf8')) as {
    redirects?: Array<{
      source?: string;
      destination?: string;
      permanent?: boolean;
      statusCode?: number;
      has?: Array<{ value?: string }>;
    }>;
    rewrites?: Array<{ source?: string; destination?: string }>;
    headers?: Array<{ headers?: Array<{ key?: string; value?: string }> }>;
  };
  const apexRedirect = vercelCfg.redirects?.find(
    (r) =>
      (r.permanent === true || r.statusCode === 308) &&
      r.has?.some((h) => h.value === 'offnotenergy.com') &&
      r.destination?.includes('https://www.offnotenergy.com')
  );
  assert.ok(apexRedirect, 'Expected apex offnotenergy.com -> https://www.offnotenergy.com redirect');
  assert.ok(
    apexRedirect?.source?.includes('assets/') && apexRedirect?.source?.includes('ico'),
    'Apex redirect must exclude static assets and favicons from cross-host redirects'
  );
  assert.equal(
    vercelCfg.redirects?.some((r) => r.has?.some((h) => h.value === 'www.offnotenergy.com')),
    false,
    'www.offnotenergy.com must never redirect back to apex domain'
  );

  const spaRewrite = vercelCfg.rewrites?.find((r) => r.destination === '/index.html');
  assert.ok(spaRewrite?.source?.includes('assets/'));
  const cspHeader = vercelCfg.headers?.[0]?.headers?.find(
    (h) => h.key?.toLowerCase() === 'content-security-policy'
  );
  const cspVal = cspHeader?.value || '';
  assert.ok(cspVal.includes("script-src 'self' 'unsafe-inline'"));
  assert.equal(cspVal.includes('unsafe-eval'), false);
  assert.ok(cspVal.includes('https://maps.googleapis.com'));
  assert.ok(cspVal.includes('https://maps.gstatic.com'));
  assert.ok(cspVal.includes('https://js.paystack.co'));
  assert.ok(cspVal.includes('https://checkout.paystack.com'));
  assert.equal(cspVal.includes('https://fonts.googleapis.com'), false);
  assert.equal(cspVal.includes('https://fonts.gstatic.com'), false);
  assert.ok(cspVal.includes("manifest-src 'self' blob:"));
  assert.ok(cspVal.includes("worker-src 'self' blob:"));
  assert.ok(cspVal.includes('wss://*.supabase.in'));
});

test('Main Express createApp serves SEO XML, manifest, strict CSP, static assets without redirect loops, and apex->www canonical redirect', async () => {
  const prevVercel = process.env.VERCEL;
  const prevVercelEnv = process.env.VERCEL_ENV;
  process.env.VERCEL = '1';
  process.env.VERCEL_ENV = 'production';
  let server: Server | null = null;
  try {
    const { createApp } = await import('../server.ts');
    const app = createApp();
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;

    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.status, 200);
    const serverCsp = healthRes.headers.get('content-security-policy') || '';
    assert.match(serverCsp, /manifest-src 'self' blob:/);
    assert.equal(serverCsp.includes('unsafe-eval'), false);

    // www.offnotenergy.com over HTTPS must never redirect
    const wwwHomeRes = await fetch(`${base}/`, {
      headers: { 'x-forwarded-host': 'www.offnotenergy.com', 'x-forwarded-proto': 'https' },
      redirect: 'manual',
    });
    assert.equal(wwwHomeRes.status, 200);
    const wwwHtml = await wwwHomeRes.text();
    assert.ok(wwwHtml.includes('/assets/'), 'Built index.html should reference /assets/ bundles');

    // Apex root domain page request redirects ONCE to https://www.offnotenergy.com
    const apexPageRes = await fetch(`${base}/packages`, {
      headers: { 'x-forwarded-host': 'offnotenergy.com', 'x-forwarded-proto': 'https' },
      redirect: 'manual',
    });
    assert.equal(apexPageRes.status, 308);
    assert.equal(apexPageRes.headers.get('location'), 'https://www.offnotenergy.com/packages');

    // Static assets on apex or www must never trigger cross-host redirects
    for (const staticPath of [
      '/assets/offnot-logo.jpg',
      '/favicon.ico',
      '/favicon-48x48.png',
      '/favicon-96x96.png',
    ]) {
      const staticApexRes = await fetch(`${base}${staticPath}`, {
        headers: { 'x-forwarded-host': 'offnotenergy.com', 'x-forwarded-proto': 'https' },
        redirect: 'manual',
      });
      assert.equal(staticApexRes.status, 200, `${staticPath} should return 200 on apex without redirect`);
      const staticWwwRes = await fetch(`${base}${staticPath}`, {
        headers: { 'x-forwarded-host': 'www.offnotenergy.com', 'x-forwarded-proto': 'https' },
        redirect: 'manual',
      });
      assert.equal(staticWwwRes.status, 200, `${staticPath} should return 200 on www without redirect`);
    }

    const previewRes = await fetch(`${base}/`, {
      headers: {
        'x-forwarded-host': 'offnotenergy-pay-small.vercel.app',
        'x-forwarded-proto': 'https',
      },
      redirect: 'manual',
    });
    assert.equal(previewRes.status, 200);

    const robotsRes = await fetch(`${base}/robots.txt`, {
      headers: { 'x-forwarded-host': 'www.offnotenergy.com', 'x-forwarded-proto': 'https' },
    });
    assert.equal(robotsRes.status, 200);
    const robotsText = await robotsRes.text();
    assert.ok(robotsText.includes('Sitemap: https://www.offnotenergy.com/sitemap.xml'));

    const sitemapRes = await fetch(`${base}/sitemap.xml`, {
      headers: { 'x-forwarded-host': 'www.offnotenergy.com', 'x-forwarded-proto': 'https' },
    });
    assert.equal(sitemapRes.status, 200);
    assert.match(sitemapRes.headers.get('content-type') || '', /xml/i);
    const sitemapText = await sitemapRes.text();
    assert.ok(sitemapText.startsWith('<?xml'));
    assert.ok(sitemapText.includes('https://www.offnotenergy.com/'));

    const manifestRes = await fetch(`${base}/manifest.webmanifest`, {
      headers: { 'x-forwarded-host': 'www.offnotenergy.com', 'x-forwarded-proto': 'https' },
    });
    assert.equal(manifestRes.status, 200);
    assert.match(manifestRes.headers.get('content-type') || '', /json|manifest/i);

    const missingAssetRes = await fetch(`${base}/assets/nonexistent-bundle-xyz.js`, {
      headers: { 'x-forwarded-host': 'www.offnotenergy.com', 'x-forwarded-proto': 'https' },
    });
    assert.equal(missingAssetRes.status, 404);

    const pubCfgRes = await fetch(`${base}/api/public-config`, {
      headers: { 'x-forwarded-host': 'www.offnotenergy.com', 'x-forwarded-proto': 'https' },
    });
    assert.equal(pubCfgRes.status, 200);
    const pubCfgText = await pubCfgRes.text();
    assert.equal(pubCfgText.includes('sb_secret_'), false);
    assert.equal(pubCfgText.includes('service_role'), false);
    assert.equal(pubCfgText.includes('sk_live_'), false);
    assert.equal(pubCfgText.includes('sk_test_'), false);

    const payCfgRes = await fetch(`${base}/api/payments/config`);
    assert.equal(payCfgRes.status, 200);
    const payCfgJson = await payCfgRes.json();
    assert.equal(typeof payCfgJson.paystackConfigured, 'boolean');

    for (const [method, endpoint] of [
      ['POST', '/api/admin/pricing-config'],
      ['GET', '/api/staff/my-referral-code'],
      ['GET', '/api/customer/my-referral-code'],
      ['POST', '/api/staff/product-change-requests'],
      ['POST', '/api/admin/product-change-requests/req_test/decision'],
    ] as const) {
      const unauthRes = await fetch(`${base}${endpoint}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        ...(method === 'POST' ? { body: JSON.stringify({}) } : {}),
      });
      assert.ok(
        unauthRes.status === 401 || unauthRes.status === 503,
        `Expected 401 or 503 without Bearer token for ${method} ${endpoint}, got ${unauthRes.status}`
      );
    }
  } finally {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (prevVercel === undefined) {
      delete process.env.VERCEL;
    } else {
      process.env.VERCEL = prevVercel;
    }
    if (prevVercelEnv === undefined) {
      delete process.env.VERCEL_ENV;
    } else {
      process.env.VERCEL_ENV = prevVercelEnv;
    }
  }
});

test('Configurable Pay Once rate supports 0% default and custom Super Admin non-zero percentages', () => {
  const defaultPayOnceCfg = normalizePricingConfig({
    maxApprovedMonths: 12,
    monthlyRates: { '1': { percent: 0, active: true } },
    weeklyRates: {},
  });
  assert.equal(defaultPayOnceCfg.payOnceRate?.percent, 0);
  assert.equal(defaultPayOnceCfg.payOnceRate?.active, true);

  const customPayOnceCfg = normalizePricingConfig({
    maxApprovedMonths: 12,
    payOnceRate: { percent: 2.5, active: true },
    monthlyRates: { '3': { percent: 6, active: true } },
    weeklyRates: {},
  });
  assert.equal(customPayOnceCfg.payOnceRate?.percent, 2.5);

  const calc = computeAuthoritativeInstalmentPricing({
    originalPriceNgn: 200000,
    paymentFrequency: 'full',
    durationCount: 1,
    pricingConfig: customPayOnceCfg,
    feesNgn: 5000,
  });
  assert.equal(calc.approvedServiceChargePercent, 2.5);
  assert.equal(calc.serviceChargeNgn, 5000);
  assert.equal(calc.totalPayableNgn, 210000);
  assert.equal(calc.schedule.length, 1);
  assert.equal(calc.schedule[0]?.amountNgn, 210000);
});

test('Supabase client key helpers sanitize quoted env vars and detect URL vs JWT ref mismatches', async () => {
  const {
    sanitizeSupabaseEnvValue,
    extractSupabaseUrlProjectRef,
    detectSupabaseKeyProjectMismatch,
    isSafeBrowserSupabaseKey,
  } = await import('../src/lib/supabase.ts');

  assert.equal(sanitizeSupabaseEnvValue('  "sb_publishable_abc\\n"  '), 'sb_publishable_abc');
  assert.equal(
    extractSupabaseUrlProjectRef(' "https://projone123.supabase.co/\\r\\n" '),
    'projone123'
  );

  const makeFakeJwt = (payload: Record<string, unknown>) => {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${header}.${body}.sig`;
  };

  const mismatchedAnon = makeFakeJwt({ ref: 'wrongproj999', role: 'anon' });
  const mismatchCheck = detectSupabaseKeyProjectMismatch(
    'https://projone123.supabase.co',
    mismatchedAnon
  );
  assert.equal(mismatchCheck.mismatch, true);
  assert.equal(mismatchCheck.urlRef, 'projone123');
  assert.equal(mismatchCheck.keyRef, 'wrongproj999');

  const matchingAnon = makeFakeJwt({ ref: 'projone123', role: 'anon' });
  assert.equal(
    detectSupabaseKeyProjectMismatch('https://projone123.supabase.co', matchingAnon).mismatch,
    false
  );
  assert.equal(isSafeBrowserSupabaseKey(matchingAnon), true);
  assert.equal(
    isSafeBrowserSupabaseKey(makeFakeJwt({ ref: 'projone123', role: 'service_role' })),
    false
  );
  assert.equal(isSafeBrowserSupabaseKey('sb_secret_xyz'), false);
});


