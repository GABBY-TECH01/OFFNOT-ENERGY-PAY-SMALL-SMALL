/**
 * OFFNOT ENERGY — Shared Delivery Zone Configuration & Validation Helpers
 * Used by both frontend Checkout/Admin UI and backend authoritative pricing routes.
 * Branch Pickup is always locked to index 0 and ₦0 (free).
 */

export interface DeliveryZoneConfig {
  id: string;
  label: string;
  fee: number;
  state: string;
}

export const BRANCH_PICKUP_ZONE_ID = 'branch_pickup';

export const BRANCH_PICKUP_ZONE: DeliveryZoneConfig = {
  id: BRANCH_PICKUP_ZONE_ID,
  label: 'Branch Pickup (Free)',
  fee: 0,
  state: 'Oyo State',
};

export const DEFAULT_DELIVERY_ZONES: DeliveryZoneConfig[] = [
  {
    id: 'ibadan_metro',
    label: 'Ibadan Metropolis Delivery',
    fee: 15000,
    state: 'Oyo State',
  },
  {
    id: 'southwest_express',
    label: 'Oyo / Ogun / Lagos / Osun Express',
    fee: 35000,
    state: 'South West',
  },
  {
    id: 'nationwide_logistics',
    label: 'Nationwide Logistics Delivery',
    fee: 65000,
    state: 'Nigeria Nationwide',
  },
];

export const MAX_DELIVERY_ZONES = 12;
export const MAX_DELIVERY_FEE_NGN = 50_000_000;

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, maxLen);
}

function slugifyZoneId(label: string, fallbackIdx: number): string {
  const base = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return base || `zone_${fallbackIdx + 1}`;
}

/**
 * Normalizes any persisted delivery_zones payload into a safe non-empty list
 * of configurable paid/free delivery zones (excluding locked Branch Pickup).
 */
export function normalizeDeliveryZones(raw: unknown): DeliveryZoneConfig[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return DEFAULT_DELIVERY_ZONES.map((z) => ({ ...z }));
  }
  const seenIds = new Set<string>();
  const normalized: DeliveryZoneConfig[] = [];

  for (let i = 0; i < raw.length && normalized.length < MAX_DELIVERY_ZONES; i += 1) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const label = sanitizeText(obj.label, 100);
    if (!label) continue;

    const rawId = sanitizeText(obj.id, 64).toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    // Branch pickup is always injected separately at index 0 with ₦0 fee
    if (rawId === BRANCH_PICKUP_ZONE_ID || /^branch pickup/i.test(label)) {
      continue;
    }

    const numericFee = Number(obj.fee);
    if (!Number.isFinite(numericFee) || numericFee < 0 || numericFee > MAX_DELIVERY_FEE_NGN) {
      continue;
    }

    const baseId = rawId || slugifyZoneId(label, i);
    let id = baseId;
    let suffix = 2;
    while (seenIds.has(id) || id === BRANCH_PICKUP_ZONE_ID) {
      const suffixStr = `_${suffix}`;
      id = `${baseId.slice(0, 64 - suffixStr.length)}${suffixStr}`;
      suffix += 1;
    }
    seenIds.add(id);

    const state = sanitizeText(obj.state, 60) || 'Nigeria';
    normalized.push({
      id,
      label,
      fee: Math.round(numericFee),
      state,
    });
  }

  return normalized.length > 0
    ? normalized
    : DEFAULT_DELIVERY_ZONES.map((z) => ({ ...z }));
}

/**
 * Returns the full Checkout zone list with Branch Pickup locked at index 0 (₦0).
 */
export function buildAllCheckoutDeliveryZones(raw: unknown): DeliveryZoneConfig[] {
  return [{ ...BRANCH_PICKUP_ZONE }, ...normalizeDeliveryZones(raw)];
}

/**
 * Strictly validates Super Admin delivery zone updates on the server.
 */
export function validateDeliveryZonesInput(
  raw: unknown
): { valid: true; zones: DeliveryZoneConfig[] } | { valid: false; message: string } {
  if (!Array.isArray(raw)) {
    return { valid: false, message: 'deliveryZones must be a list of delivery zones.' };
  }
  if (raw.length === 0) {
    return { valid: false, message: 'Please keep at least one active delivery zone.' };
  }
  if (raw.length > MAX_DELIVERY_ZONES) {
    return {
      valid: false,
      message: `A maximum of ${MAX_DELIVERY_ZONES} delivery zones is supported.`,
    };
  }

  const seenIds = new Set<string>();
  const zones: DeliveryZoneConfig[] = [];

  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') {
      return { valid: false, message: `Delivery zone #${i + 1} is invalid.` };
    }
    const obj = entry as Record<string, unknown>;
    const label = sanitizeText(obj.label, 100);
    if (label.length < 2) {
      return {
        valid: false,
        message: `Delivery zone #${i + 1} requires a label of at least 2 characters.`,
      };
    }

    const feeRaw = obj.fee;
    const feeNum = typeof feeRaw === 'string' && feeRaw.trim() !== '' ? Number(feeRaw) : Number(feeRaw);
    if (!Number.isFinite(feeNum) || feeNum < 0 || feeNum > MAX_DELIVERY_FEE_NGN) {
      return {
        valid: false,
        message: `Fee for "${label}" must be a valid amount between ₦0 and ₦${MAX_DELIVERY_FEE_NGN.toLocaleString('en-NG')}.`,
      };
    }

    const rawId = sanitizeText(obj.id, 64).toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    if (rawId === BRANCH_PICKUP_ZONE_ID) {
      return {
        valid: false,
        message: 'Branch Pickup is locked at ₦0 and cannot be edited as a paid delivery zone.',
      };
    }

    const baseId = rawId || slugifyZoneId(label, i);
    let id = baseId;
    let suffix = 2;
    while (seenIds.has(id) || id === BRANCH_PICKUP_ZONE_ID) {
      const suffixStr = `_${suffix}`;
      id = `${baseId.slice(0, 64 - suffixStr.length)}${suffixStr}`;
      suffix += 1;
    }
    seenIds.add(id);

    const state = sanitizeText(obj.state, 60) || 'Nigeria';
    zones.push({
      id,
      label,
      fee: Math.round(feeNum),
      state,
    });
  }

  return { valid: true, zones };
}

export function resolveDeliveryZoneForCheckout(
  allZones: DeliveryZoneConfig[],
  params: {
    fulfilmentType?: 'BRANCH_PICKUP' | 'DELIVERY' | 'INSTALLATION';
    deliveryZoneId?: unknown;
    deliveryZoneIndex?: unknown;
  }
): { zone: DeliveryZoneConfig; index: number } {
  const safeAll = allZones.length > 0 ? allZones : buildAllCheckoutDeliveryZones(null);
  if (params.fulfilmentType === 'BRANCH_PICKUP') {
    return { zone: { ...BRANCH_PICKUP_ZONE }, index: 0 };
  }

  if (typeof params.deliveryZoneId === 'string' && params.deliveryZoneId.trim()) {
    const targetId = params.deliveryZoneId.trim().toLowerCase();
    const matchIdx = safeAll.findIndex((z, idx) => idx > 0 && z.id.toLowerCase() === targetId);
    if (matchIdx > 0) {
      return { zone: safeAll[matchIdx], index: matchIdx };
    }
  }

  const numericIdx = Number(params.deliveryZoneIndex);
  if (
    Number.isFinite(numericIdx) &&
    numericIdx >= 1 &&
    Math.floor(numericIdx) < safeAll.length
  ) {
    const idx = Math.floor(numericIdx);
    return { zone: safeAll[idx], index: idx };
  }

  return { zone: safeAll[1] || safeAll[0], index: safeAll.length > 1 ? 1 : 0 };
}

export function formatDeliveryZonesDiffSummary(
  prev: DeliveryZoneConfig[],
  next: DeliveryZoneConfig[]
): string {
  const prevById = new Map(prev.map((z) => [z.id, z]));
  const nextById = new Map(next.map((z) => [z.id, z]));
  const changes: string[] = [];

  for (const z of next) {
    const before = prevById.get(z.id);
    if (!before) {
      changes.push(`Added "${z.label}" (₦${z.fee.toLocaleString('en-NG')})`);
    } else if (before.fee !== z.fee || before.label !== z.label || before.state !== z.state) {
      changes.push(
        `"${z.label}": ₦${before.fee.toLocaleString('en-NG')} → ₦${z.fee.toLocaleString('en-NG')}` +
          (before.label !== z.label ? ` (renamed from "${before.label}")` : '')
      );
    }
  }

  for (const z of prev) {
    if (!nextById.has(z.id)) {
      changes.push(`Removed "${z.label}" (was ₦${z.fee.toLocaleString('en-NG')})`);
    }
  }

  return changes.length > 0 ? changes.join('; ') : 'Saved delivery zone fees (no fee values changed).';
}
