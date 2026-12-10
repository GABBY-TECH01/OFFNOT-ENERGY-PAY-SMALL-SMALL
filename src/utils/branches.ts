import type { StoreBranch } from '../types';

export const OFFICIAL_COMPANY_NAME = 'OFFNOT ENERGY';
export const OFFICIAL_COMPANY_EMAIL = 'offnotenergy@gmail.com';
export const OFFICIAL_CUSTOMER_SERVICE_PHONE = '07047053453';
export const OFFICIAL_PRODUCTION_URL = 'https://offnotenergy-pay-small.vercel.app';

export const OFFICIAL_BRANCHES: StoreBranch[] = [
  {
    id: 'branch-dugbe',
    name: 'OFFNOT ENERGY — DUGBE BRANCH',
    label: 'Head Office · Dugbe Branch',
    address: 'Opposite Sweetco, Dugbe, Iyaganku Road, Ibadan',
    phone: '07064159047',
    hours: 'Mon – Sat · 8:00 AM – 6:00 PM',
    lat: 7.3863,
    lng: 3.8763,
    isHeadOffice: true,
  },
  {
    id: 'branch-dalute',
    name: 'OFFNOT ENERGY — DALUTE BRANCH',
    label: 'Branch Office · Dalute Branch',
    address: 'Inside Tipper Garage, Dalute Road, Ibadan',
    phone: '08087928125',
    hours: 'Mon – Sat · 8:00 AM – 6:00 PM',
    lat: 7.3398,
    lng: 3.8601,
    isHeadOffice: false,
  },
];

export const DEFAULT_REFUND_REASONS: string[] = [
  'Order cancelled before delivery or installation dispatch',
  'Incorrect product or system capacity ordered',
  'Duplicate bank transfer or excess payment made',
  'Technical sizing revision after engineering consultation',
  'Defective or damaged hardware confirmed upon inspection',
  'Unavoidable fulfilment or supply timeline delay',
  'Other reason (please specify in details)',
];

export const DEFAULT_REFUND_POLICY_SUMMARY =
  'Refunds are governed by Nigerian consumer protection standards (FCCPC) and OFFNOT ENERGY verification policy. Customers may submit a formal refund request on eligible unfulfilled or inspected orders. Every refund request is reviewed by OFFNOT ENERGY management with verified transaction history; approved refunds are processed strictly to the customer bank account within 5–7 business days.';

/**
 * Resolves either a branch ID, legacy name ("Dugbe Branch", "Dalute Branch"), or official name
 * to the authoritative OFFNOT ENERGY branch object with verified address and phone.
 */
export function resolveBranchByNameOrId(
  branchIdOrName?: string | null,
  configuredBranches?: StoreBranch[] | null
): StoreBranch | null {
  const query = (branchIdOrName || '').trim().toLowerCase();
  if (!query) return null;

  const pool =
    configuredBranches && configuredBranches.length > 0
      ? configuredBranches.map((b) => normalizeSingleBranch(b))
      : OFFICIAL_BRANCHES;

  const exact = pool.find(
    (b) =>
      b.id.toLowerCase() === query ||
      b.name.toLowerCase() === query ||
      b.label.toLowerCase() === query
  );
  if (exact) return exact;

  if (query.includes('dugbe')) {
    return pool.find((b) => b.id === 'branch-dugbe' || b.name.toLowerCase().includes('dugbe')) || OFFICIAL_BRANCHES[0];
  }
  if (query.includes('dalute')) {
    return pool.find((b) => b.id === 'branch-dalute' || b.name.toLowerCase().includes('dalute')) || OFFICIAL_BRANCHES[1];
  }
  return null;
}

export function normalizeSingleBranch(branch: StoreBranch): StoreBranch {
  const idLower = (branch.id || '').toLowerCase();
  const nameLower = (branch.name || '').toLowerCase();
  if (idLower === 'branch-dugbe' || nameLower.includes('dugbe')) {
    return {
      ...OFFICIAL_BRANCHES[0],
      ...branch,
      id: 'branch-dugbe',
      name: OFFICIAL_BRANCHES[0].name,
      address: OFFICIAL_BRANCHES[0].address,
      phone: OFFICIAL_BRANCHES[0].phone,
    };
  }
  if (idLower === 'branch-dalute' || nameLower.includes('dalute')) {
    return {
      ...OFFICIAL_BRANCHES[1],
      ...branch,
      id: 'branch-dalute',
      name: OFFICIAL_BRANCHES[1].name,
      address: OFFICIAL_BRANCHES[1].address,
      phone: OFFICIAL_BRANCHES[1].phone,
    };
  }
  return branch;
}

export function normalizeCustomerBranches(branches?: StoreBranch[] | null): StoreBranch[] {
  if (!branches || branches.length === 0) return OFFICIAL_BRANCHES;
  const normalized = branches.map(normalizeSingleBranch);
  const hasDugbe = normalized.some((b) => b.id === 'branch-dugbe');
  const hasDalute = normalized.some((b) => b.id === 'branch-dalute');
  if (!hasDugbe) normalized.unshift(OFFICIAL_BRANCHES[0]);
  if (!hasDalute) normalized.push(OFFICIAL_BRANCHES[1]);
  return normalized;
}

/**
 * Ensures internal administrator/staff email identities never appear on customer-facing
 * receipts, notifications, or UI cards.
 */
export function maskVerifierIdentity(raw?: unknown, verified = true): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!verified && (!text || text.toLowerCase().includes('awaiting') || text.toLowerCase().includes('pending'))) {
    return 'Awaiting Verification';
  }
  if (!text) {
    return verified ? OFFICIAL_COMPANY_NAME : 'Awaiting Verification';
  }
  if (
    text.includes('@') ||
    /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(text) ||
    text.toLowerCase().includes('francisgabriel') ||
    text.toLowerCase().includes('super_admin') ||
    text.toLowerCase().includes('admin')
  ) {
    return OFFICIAL_COMPANY_NAME;
  }
  if (text.toUpperCase().includes('PAYSTACK')) {
    return 'OFFNOT ENERGY (Paystack Verified)';
  }
  if (text.toUpperCase().includes('OFFNOT')) {
    return text.toUpperCase().startsWith('OFFNOT ENERGY') ? text : OFFICIAL_COMPANY_NAME;
  }
  return OFFICIAL_COMPANY_NAME;
}
