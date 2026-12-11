import type { StaffRole } from '../types';

export const OFFICIAL_STAFF_EMAIL_DOMAIN = '@offnotenergy.com';

export const VALID_STAFF_ROLES: ReadonlySet<StaffRole> = new Set<StaffRole>([
  'super_admin',
  'ceo',
  'managing_director',
  'manager',
  'sales_rep',
  'sales_staff',
  'accounts_staff',
]);

export function isOfficialStaffEmail(email?: string | null): boolean {
  if (typeof email !== 'string') return false;
  return email.trim().toLowerCase().endsWith(OFFICIAL_STAFF_EMAIL_DOMAIN);
}

export function isValidStaffRole(role?: unknown): role is StaffRole {
  return typeof role === 'string' && VALID_STAFF_ROLES.has(role as StaffRole);
}

export function inferOffnotStaffRoleAndBranch(
  email?: string | null,
  displayName?: string | null,
  currentRole?: string | null,
  currentBranch?: string | null
): { role: StaffRole; branch: string } {
  const cleanEmail = (email || '').trim().toLowerCase();
  const local = cleanEmail.split('@')[0] || '';
  const name = (displayName || '').trim().toLowerCase();
  const existingBranch = (currentBranch || '').trim();

  if (currentRole === 'super_admin') {
    return {
      role: 'super_admin',
      branch: existingBranch || 'Head Office',
    };
  }

  // CEO matching: ceo@offnotenergy.com, ceo.name@..., or explicit CEO display name
  if (
    local === 'ceo' ||
    local.startsWith('ceo.') ||
    local.startsWith('ceo_') ||
    local.startsWith('ceo-') ||
    /(^|[\s._-])ceo([\s._-]|$)/.test(local) ||
    /\bceo\b/.test(name) ||
    name.includes('chief executive')
  ) {
    return {
      role: 'ceo',
      branch: 'Head Office',
    };
  }

  // Simon -> Managing Director (and explicit MD / Managing Director accounts)
  if (
    local.includes('simon') ||
    /\bsimon\b/.test(name) ||
    local === 'md' ||
    local.startsWith('md.') ||
    local.startsWith('md_') ||
    local.startsWith('md-') ||
    local.includes('managing') ||
    name.includes('managing director')
  ) {
    return {
      role: 'managing_director',
      branch: 'Head Office',
    };
  }

  const branchFromHint = (): string => {
    if (local.includes('dalute') || name.includes('dalute')) {
      return 'OFFNOT ENERGY — DALUTE BRANCH';
    }
    if (local.includes('dugbe') || name.includes('dugbe')) {
      return 'OFFNOT ENERGY — DUGBE BRANCH';
    }
    return existingBranch || 'Head Office';
  };

  // Preserve an already assigned valid role if not overridden above
  if (isValidStaffRole(currentRole)) {
    return {
      role: currentRole,
      branch:
        currentRole === 'ceo' || currentRole === 'managing_director' || currentRole === 'manager'
          ? existingBranch || 'Head Office'
          : branchFromHint(),
    };
  }

  if (local.includes('manager') || /\bmanager\b/.test(name)) {
    return {
      role: 'manager',
      branch: existingBranch || 'Head Office',
    };
  }

  if (
    local.includes('account') ||
    local.includes('finance') ||
    local.includes('audit') ||
    name.includes('account')
  ) {
    return {
      role: 'accounts_staff',
      branch: existingBranch || 'Head Office',
    };
  }

  return {
    role: 'sales_rep',
    branch: branchFromHint(),
  };
}

export function isCustomerAccountRecord(
  user: { uid?: string | null; email?: string | null },
  staffList?: Array<{ uid?: string | null; email?: string | null; active?: boolean }>
): boolean {
  if (isOfficialStaffEmail(user.email)) {
    return false;
  }
  const cleanEmail = (user.email || '').trim().toLowerCase();
  const cleanUid = (user.uid || '').trim();
  if (Array.isArray(staffList) && staffList.length > 0) {
    const matchedStaff = staffList.some(
      (s) =>
        s.active !== false &&
        ((cleanEmail && (s.email || '').trim().toLowerCase() === cleanEmail) ||
          (cleanUid && (s.uid || '').trim() === cleanUid))
    );
    if (matchedStaff) {
      return false;
    }
  }
  return true;
}
