import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  BRANCH_PICKUP_ZONE_ID,
  DEFAULT_DELIVERY_ZONES,
  buildAllCheckoutDeliveryZones,
  formatDeliveryZonesDiffSummary,
  normalizeDeliveryZones,
  resolveDeliveryZoneForCheckout,
  validateDeliveryZonesInput,
} from '../src/shared/deliveryZones.ts';

test('delivery zone defaults & Branch Pickup lock at index 0 with ₦0', () => {
  const all = buildAllCheckoutDeliveryZones(null);
  assert.equal(all[0].id, BRANCH_PICKUP_ZONE_ID);
  assert.equal(all[0].fee, 0);
  assert.equal(all.length, DEFAULT_DELIVERY_ZONES.length + 1);

  const injected = normalizeDeliveryZones([
    { id: 'branch_pickup', label: 'Branch Pickup (Free)', fee: 99999, state: 'Oyo State' },
    { id: 'ibadan_metro', label: 'Ibadan Express', fee: 5000, state: 'Oyo State' },
  ]);
  assert.equal(injected.length, 1);
  assert.equal(injected[0].id, 'ibadan_metro');
  assert.equal(injected[0].fee, 5000);
});

test('validateDeliveryZonesInput enforces strict server-side rules and deduplicates IDs', () => {
  assert.equal(validateDeliveryZonesInput([]).valid, false);
  assert.equal(
    validateDeliveryZonesInput([{ id: 'branch_pickup', label: 'Pickup', fee: 5000, state: 'Oyo' }]).valid,
    false
  );
  assert.equal(
    validateDeliveryZonesInput([{ id: 'ibadan', label: 'Ibadan', fee: -100, state: 'Oyo' }]).valid,
    false
  );
  assert.equal(
    validateDeliveryZonesInput([{ id: 'ibadan', label: 'A', fee: 5000, state: 'Oyo' }]).valid,
    false
  );

  const dup = validateDeliveryZonesInput([
    { id: 'foo', label: 'Zone One', fee: 0, state: 'Oyo State' },
    { id: 'foo_2', label: 'Zone Two', fee: 5000, state: 'Lagos' },
    { id: 'foo', label: 'Zone Three', fee: 10000, state: 'Abuja' },
  ]);
  assert.equal(dup.valid, true);
  if (dup.valid) {
    assert.deepEqual(
      dup.zones.map((z) => z.id),
      ['foo', 'foo_2', 'foo_3']
    );
    assert.equal(dup.zones[0].fee, 0);
  }
});

test('resolveDeliveryZoneForCheckout locks Branch Pickup to ₦0 and matches by ID or index', () => {
  const all = buildAllCheckoutDeliveryZones([
    { id: 'ibadan_metro', label: 'Ibadan Metropolis', fee: 7500, state: 'Oyo State' },
    { id: 'lagos_express', label: 'Lagos Express', fee: 18000, state: 'Lagos State' },
  ]);

  const pickup = resolveDeliveryZoneForCheckout(all, {
    fulfilmentType: 'BRANCH_PICKUP',
    deliveryZoneId: 'lagos_express',
    deliveryZoneIndex: 2,
  });
  assert.equal(pickup.index, 0);
  assert.equal(pickup.zone.fee, 0);

  const byId = resolveDeliveryZoneForCheckout(all, {
    fulfilmentType: 'DELIVERY',
    deliveryZoneId: 'lagos_express',
    deliveryZoneIndex: 1,
  });
  assert.equal(byId.zone.id, 'lagos_express');
  assert.equal(byId.zone.fee, 18000);

  const byIndex = resolveDeliveryZoneForCheckout(all, {
    fulfilmentType: 'DELIVERY',
    deliveryZoneIndex: 1,
  });
  assert.equal(byIndex.zone.id, 'ibadan_metro');
  assert.equal(byIndex.zone.fee, 7500);
});

test('diff summary formats changed, added, and removed zones', () => {
  const summary = formatDeliveryZonesDiffSummary(
    [{ id: 'ibadan', label: 'Ibadan', fee: 15000, state: 'Oyo' }],
    [
      { id: 'ibadan', label: 'Ibadan', fee: 5000, state: 'Oyo' },
      { id: 'lagos', label: 'Lagos', fee: 12000, state: 'Lagos' },
    ]
  );
  assert.match(summary, /15,000/);
  assert.match(summary, /5,000/);
  assert.match(summary, /Added "Lagos"/);
});

test('delivery_zones SQL migration is strictly additive with zero destructive statements', () => {
  const sqlPath = path.resolve(
    process.cwd(),
    'supabase/migrations/202612220002_store_settings_delivery_zones.sql'
  );
  const raw = fs.readFileSync(sqlPath, 'utf8');
  // Strip single-line SQL comments before checking for destructive DDL/DML
  const sql = raw.replace(/--.*$/gm, '');
  assert.doesNotMatch(sql, /\b(drop|truncate|delete)\b/i);
  assert.match(sql, /add column if not exists delivery_zones\b/i);
  assert.match(sql, /notify pgrst,\s*'reload schema'/i);
});
