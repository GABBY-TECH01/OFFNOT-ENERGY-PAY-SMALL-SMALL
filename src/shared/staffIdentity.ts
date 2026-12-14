import type { RolePermission, StaffRole } from '../types';

export const OFFICIAL_STAFF_EMAIL_DOMAIN = '@offnotenergy.com';
export const SUPER_ADMIN_EMAIL = 'francisgabriel932@gmail.com';

export const VALID_STAFF_ROLES: ReadonlySet<StaffRole> = new Set<StaffRole>([
  'super_admin',
  'ceo',
  'managing_director',
  'manager',
  'sales_rep',
  'sales_staff',
  'accounts_staff',
  'technician',
  'ad_hoc_staff',
]);

export const MANAGEMENT_STAFF_ROLES: ReadonlySet<StaffRole> = new Set<StaffRole>([
  'super_admin',
  'ceo',
  'managing_director',
  'manager',
]);

export const RESERVED_ROLE_DISPLAY_NAMES: ReadonlySet<string> = new Set([
  'super admin',
  'super_admin',
  'admin',
  'administrator',
  'ceo',
  'chief executive officer',
  'managing director',
  'manager',
  'sales rep',
  'sales staff',
  'accounts staff',
  'technician',
  'ad-hoc staff',
  'ad hoc staff',
  'ad_hoc_staff',
  'staff',
  'offnot customer',
  'offnot user',
  'customer',
]);

export function isReservedRoleDisplayName(name?: string | null): boolean {
  const normalized = (name || '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
  if (!normalized) return true;
  return RESERVED_ROLE_DISPLAY_NAMES.has(normalized);
}

export function isSuperAdminEmail(email?: string | null): boolean {
  if (typeof email !== 'string') return false;
  return email.trim().toLowerCase() === SUPER_ADMIN_EMAIL;
}

export function isOfficialStaffEmail(email?: string | null): boolean {
  if (typeof email !== 'string') return false;
  return email.trim().toLowerCase().endsWith(OFFICIAL_STAFF_EMAIL_DOMAIN);
}

export function isValidStaffRole(role?: unknown): role is StaffRole {
  return typeof role === 'string' && VALID_STAFF_ROLES.has(role as StaffRole);
}

export function isManagementStaffRole(role?: unknown): boolean {
  return typeof role === 'string' && MANAGEMENT_STAFF_ROLES.has(role as StaffRole);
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

  if (cleanEmail === SUPER_ADMIN_EMAIL || currentRole === 'super_admin') {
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
      branch: existingBranch || 'Head Office',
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
      branch: existingBranch || 'Head Office',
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

  if (
    local.startsWith('tech') ||
    local.includes('technician') ||
    local.includes('engineer') ||
    name.includes('technician')
  ) {
    return {
      role: 'technician',
      branch: branchFromHint(),
    };
  }

  if (
    local.startsWith('adhoc') ||
    local.startsWith('ad-hoc') ||
    local.includes('field') ||
    name.includes('ad-hoc') ||
    name.includes('ad hoc')
  ) {
    return {
      role: 'ad_hoc_staff',
      branch: branchFromHint(),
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
  if (isSuperAdminEmail(user.email) || isOfficialStaffEmail(user.email)) {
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

export const DEFAULT_ROLE_PERMISSIONS: Record<StaffRole, RolePermission> = {
  super_admin: {
    role: 'super_admin',
    canManageProducts: true,
    canManagePackages: true,
    canApproveInstalments: true,
    canVerifyPayments: true,
    canScheduleDelivery: true,
    canOverrideDeliveryLock: true,
    canManageStaff: true,
    canEditSettings: true,
    canRegisterCustomers: true,
    canViewAssignedInstallations: true,
    canViewRegistrationReports: true,
  },
  ceo: {
    role: 'ceo',
    canManageProducts: true,
    canManagePackages: true,
    canApproveInstalments: true,
    canVerifyPayments: true,
    canScheduleDelivery: true,
    canOverrideDeliveryLock: false,
    canManageStaff: true,
    canEditSettings: true,
    canRegisterCustomers: true,
    canViewAssignedInstallations: true,
    canViewRegistrationReports: true,
  },
  managing_director: {
    role: 'managing_director',
    canManageProducts: true,
    canManagePackages: true,
    canApproveInstalments: true,
    canVerifyPayments: true,
    canScheduleDelivery: true,
    canOverrideDeliveryLock: false,
    canManageStaff: true,
    canEditSettings: true,
    canRegisterCustomers: true,
    canViewAssignedInstallations: true,
    canViewRegistrationReports: true,
  },
  manager: {
    role: 'manager',
    canManageProducts: true,
    canManagePackages: true,
    canApproveInstalments: true,
    canVerifyPayments: true,
    canScheduleDelivery: true,
    canOverrideDeliveryLock: false,
    canManageStaff: true,
    canEditSettings: true,
    canRegisterCustomers: true,
    canViewAssignedInstallations: true,
    canViewRegistrationReports: true,
  },
  sales_rep: {
    role: 'sales_rep',
    canManageProducts: true,
    canManagePackages: false,
    canApproveInstalments: false,
    canVerifyPayments: false,
    canScheduleDelivery: true,
    canOverrideDeliveryLock: false,
    canManageStaff: false,
    canEditSettings: false,
    canRegisterCustomers: true,
    canViewAssignedInstallations: false,
    canViewRegistrationReports: false,
  },
  sales_staff: {
    role: 'sales_staff',
    canManageProducts: true,
    canManagePackages: false,
    canApproveInstalments: false,
    canVerifyPayments: false,
    canScheduleDelivery: true,
    canOverrideDeliveryLock: false,
    canManageStaff: false,
    canEditSettings: false,
    canRegisterCustomers: true,
    canViewAssignedInstallations: false,
    canViewRegistrationReports: false,
  },
  accounts_staff: {
    role: 'accounts_staff',
    canManageProducts: false,
    canManagePackages: false,
    canApproveInstalments: false,
    canVerifyPayments: true,
    canScheduleDelivery: false,
    canOverrideDeliveryLock: false,
    canManageStaff: false,
    canEditSettings: false,
    canRegisterCustomers: false,
    canViewAssignedInstallations: false,
    canViewRegistrationReports: false,
  },
  technician: {
    role: 'technician',
    canManageProducts: false,
    canManagePackages: false,
    canApproveInstalments: false,
    canVerifyPayments: false,
    canScheduleDelivery: false,
    canOverrideDeliveryLock: false,
    canManageStaff: false,
    canEditSettings: false,
    canRegisterCustomers: false,
    canViewAssignedInstallations: true,
    canViewRegistrationReports: false,
  },
  ad_hoc_staff: {
    role: 'ad_hoc_staff',
    canManageProducts: false,
    canManagePackages: false,
    canApproveInstalments: false,
    canVerifyPayments: false,
    canScheduleDelivery: false,
    canOverrideDeliveryLock: false,
    canManageStaff: false,
    canEditSettings: false,
    canRegisterCustomers: true,
    canViewAssignedInstallations: false,
    canViewRegistrationReports: false,
  },
};
