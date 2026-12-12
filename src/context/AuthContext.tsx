import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Session, User as SupabaseUser } from '@supabase/supabase-js';
import {
  ensureSupabaseConfigured,
  getAuthRedirectUrl,
  isSupabaseConfigured,
  isSupabaseSchemaMissingError,
  subscribeSupabaseConfig,
  supabase,
} from '../lib/supabase';
import type {
  AccountPricingType,
  RolePermission,
  SavedAddress,
  StaffMember,
  StaffRole,
  UserProfile,
} from '../types';
import { DEFAULT_ROLE_PERMISSIONS } from '../utils/seedData';
import {
  sanitizeEmail,
  sanitizePhone,
  sanitizeSingleLine,
  sanitizeText,
} from '../utils/sanitize';
import {
  inferOffnotStaffRoleAndBranch,
  isOfficialStaffEmail,
} from '../shared/staffIdentity';

const INSTALLER_CHOICE_STORAGE_KEY = 'offnot_installer_choice_v1';
const STAFF_UI_HINT_KEY = 'offnot_staff_ui_hint_v1';
export const GOOGLE_REDIRECT_PENDING_KEY = 'offnot_google_redirect_pending_v1';
export const INTENDED_ROUTE_STORAGE_KEY = 'offnot_intended_auth_route_v1';

export interface WaitlistNotice {
  name: string;
  email: string;
  scheduledLaunchDate: string;
}

export interface AppAuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  emailVerified: boolean;
  phoneNumber: string | null;
  providerData: Array<{ providerId: string; email?: string | null }>;
  getIdToken: (forceRefresh?: boolean) => Promise<string>;
}

function writeStoredAccountTypeChoice(nextType: AccountPricingType | null) {
  try {
    if (nextType) {
      sessionStorage.setItem(INSTALLER_CHOICE_STORAGE_KEY, nextType);
      localStorage.setItem(INSTALLER_CHOICE_STORAGE_KEY, nextType);
    } else {
      sessionStorage.removeItem(INSTALLER_CHOICE_STORAGE_KEY);
      localStorage.removeItem(INSTALLER_CHOICE_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

function readStoredAccountTypeChoice(): AccountPricingType | null {
  try {
    const val =
      sessionStorage.getItem(INSTALLER_CHOICE_STORAGE_KEY) ||
      localStorage.getItem(INSTALLER_CHOICE_STORAGE_KEY);
    if (val === 'installer' || val === 'end_user') return val;
  } catch {
    // ignore
  }
  return null;
}

function readStaffUiHint(authUid: string): StaffMember | null {
  try {
    const raw = sessionStorage.getItem(STAFF_UI_HINT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { authUid?: string; staff?: StaffMember };
    if (parsed.authUid === authUid && parsed.staff?.active && parsed.staff?.role) {
      return parsed.staff;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeStaffUiHint(authUid: string, staff: StaffMember | null) {
  try {
    if (staff && staff.active) {
      sessionStorage.setItem(STAFF_UI_HINT_KEY, JSON.stringify({ authUid, staff }));
    } else {
      sessionStorage.removeItem(STAFF_UI_HINT_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

function withTimeout<T>(promise: PromiseLike<T>, ms = 4500): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Request timed out')), ms);
    Promise.resolve(promise).then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init?: RequestInit,
  ms = 4500
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function isEmbeddedIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function toAppAuthUser(sbUser: SupabaseUser, fallbackDisplayName?: string): AppAuthUser {
  const meta = (sbUser.user_metadata || {}) as Record<string, unknown>;
  const resolvedName =
    (typeof meta.display_name === 'string' && meta.display_name.trim()) ||
    (typeof meta.full_name === 'string' && meta.full_name.trim()) ||
    (typeof meta.name === 'string' && meta.name.trim()) ||
    fallbackDisplayName ||
    sbUser.email?.split('@')[0] ||
    'OFFNOT Customer';
  const resolvedPhone =
    sbUser.phone || (typeof meta.phone === 'string' ? meta.phone.trim() : '') || null;
  const providerData =
    Array.isArray(sbUser.identities) && sbUser.identities.length > 0
      ? sbUser.identities.map((id) => ({
          providerId: id.provider === 'email' ? 'password' : id.provider === 'google' ? 'google.com' : id.provider,
          email: sbUser.email || null,
        }))
      : [{ providerId: 'password', email: sbUser.email || null }];

  return {
    uid: sbUser.id,
    email: sbUser.email || null,
    displayName: resolvedName,
    emailVerified: Boolean(sbUser.email_confirmed_at || sbUser.confirmed_at),
    phoneNumber: resolvedPhone,
    providerData,
    getIdToken: async (forceRefresh = false) => {
      if (!supabase) return '';
      if (forceRefresh) {
        const refreshed = await supabase.auth.refreshSession();
        if (refreshed.data.session?.access_token) {
          return refreshed.data.session.access_token;
        }
      }
      const { data } = await supabase.auth.getSession();
      return data.session?.access_token || '';
    },
  };
}

function buildFallbackProfile(sbUser: SupabaseUser, chosenChoice: AccountPricingType | null): UserProfile {
  const meta = (sbUser.user_metadata || {}) as Record<string, unknown>;
  const accountType: AccountPricingType =
    meta.account_type === 'installer'
      ? 'installer'
      : chosenChoice || 'end_user';
  return {
    uid: sbUser.id,
    displayName:
      (typeof meta.display_name === 'string' && meta.display_name.trim()) ||
      (typeof meta.full_name === 'string' && meta.full_name.trim()) ||
      sbUser.email?.split('@')[0] ||
      'OFFNOT Customer',
    email: sbUser.email || '',
    phone: typeof meta.phone === 'string' ? meta.phone.trim() : '',
    accountType,
    installerNetworkJoined: Boolean(meta.installer_network_joined),
    defaultAddress: '',
    defaultCity: 'Ibadan',
    defaultState: 'Oyo State',
    disabled: false,
    waitlistStatus: meta.waitlist_status === 'WAITLIST' ? 'WAITLIST' : 'ACTIVE',
  };
}

interface AuthContextValue {
  user: AppAuthUser | null;
  profile: UserProfile | null;
  profileId: string | null;
  staffRecord: StaffMember | null;
  staffRole: StaffRole | null;
  permissions: RolePermission | null;
  isStaff: boolean;
  isSuperAdmin: boolean;
  isInstaller: boolean;
  isSuspended: boolean;
  needsCustomerOnboarding: boolean;
  waitlistNotice: WaitlistNotice | null;
  clearWaitlistNotice: () => void;
  accountTypeChoice: AccountPricingType | null;
  setInstallerChoice: (isInstallerChoice: boolean) => Promise<void>;
  completeCustomerOnboarding: (params: {
    displayName: string;
    phone: string;
    accountType: AccountPricingType;
    installerNetworkJoined: boolean;
  }) => Promise<void>;
  authReady: boolean;
  staffLoading: boolean;
  supabaseConfigured: boolean;
  supabaseSchemaReady: boolean;
  googleOAuthEnabled: boolean;
  refreshSupabaseSchemaStatus: () => Promise<boolean>;
  passwordRecoveryMode: boolean;
  clearPasswordRecoveryMode: () => void;
  completePasswordRecovery: (newPassword: string) => Promise<void>;
  savedAddresses: SavedAddress[];
  signInWithGoogle: (selectedType?: AccountPricingType) => Promise<void>;
  signInWithEmail: (email: string, password: string, selectedType?: AccountPricingType) => Promise<void>;
  registerWithEmail: (
    name: string,
    email: string,
    password: string,
    phone: string,
    selectedType?: AccountPricingType,
    installerNetworkJoined?: boolean
  ) => Promise<{ requiresEmailConfirmation?: boolean; waitlisted?: boolean; email?: string } | void>;
  resetPassword: (email: string) => Promise<void>;
  resendVerificationEmail: (targetEmail?: string) => Promise<void>;
  linkOrUpdatePassword: (newPassword: string) => Promise<void>;
  createStaffAccount: (params: {
    displayName: string;
    email: string;
    password: string;
    role: StaffRole;
    branch: string;
    phone?: string;
  }) => Promise<{ uid: string }>;
  toggleUserSuspension: (targetUid: string, disabled: boolean, reason?: string) => Promise<void>;
  deleteUserRecord: (targetUid: string) => Promise<void>;
  logout: () => Promise<void>;
  updateUserProfile: (updates: {
    displayName: string;
    phone: string;
    defaultAddress: string;
    defaultCity: string;
    defaultState: string;
    accountType?: AccountPricingType;
    installerNetworkJoined?: boolean;
  }) => Promise<void>;
  addSavedAddress: (addr: Omit<SavedAddress, 'id' | 'userId' | 'createdAt'>) => Promise<void>;
  deleteSavedAddress: (addressId: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [rawUser, setRawUser] = useState<SupabaseUser | null>(null);
  const [user, setUser] = useState<AppAuthUser | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileId, setProfileId] = useState<string | null>(null);
  const [staffRecord, setStaffRecord] = useState<StaffMember | null>(null);
  const [permissions, setPermissions] = useState<RolePermission | null>(null);
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([]);
  const [authReady, setAuthReady] = useState(false);
  const [staffLoading, setStaffLoading] = useState(true);
  const [supabaseConfiguredState, setSupabaseConfiguredState] = useState(isSupabaseConfigured);
  const [supabaseSchemaReady, setSupabaseSchemaReady] = useState(true);
  const [googleOAuthEnabled, setGoogleOAuthEnabled] = useState(false);
  const [waitlistNotice, setWaitlistNotice] = useState<WaitlistNotice | null>(null);
  const clearWaitlistNotice = useCallback(() => setWaitlistNotice(null), []);
  const [passwordRecoveryMode, setPasswordRecoveryMode] = useState(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.location.hash.includes('type=recovery') ||
      new URLSearchParams(window.location.search).get('type') === 'recovery'
    );
  });
  const [accountTypeChoice, setAccountTypeChoice] = useState<AccountPricingType | null>(() =>
    readStoredAccountTypeChoice()
  );
  const activeAuthUidRef = useRef<string | null>(null);
  const staffResolvedUidRef = useRef<string | null>(null);
  const inFlightContextRef = useRef<{ token: string; promise: Promise<void> } | null>(null);
  const nativeGoogleOAuthRef = useRef<boolean | null>(null);

  const loadSupabaseUserContext = useCallback(
    async (session: Session | null, preferredType?: AccountPricingType | null) => {
      if (!session?.user) {
        activeAuthUidRef.current = null;
        staffResolvedUidRef.current = null;
        inFlightContextRef.current = null;
        writeStaffUiHint('', null);
        setRawUser(null);
        setUser(null);
        setProfile(null);
        setProfileId(null);
        setStaffRecord(null);
        setPermissions(null);
        setSavedAddresses([]);
        setStaffLoading(false);
        setAuthReady(true);
        return;
      }

      if (inFlightContextRef.current?.token === session.access_token) {
        return inFlightContextRef.current.promise;
      }

      const run = (async () => {
        const sbUser = session.user;
        activeAuthUidRef.current = sbUser.id;
        const chosenChoice = preferredType ?? readStoredAccountTypeChoice();
        const hintedStaff = readStaffUiHint(sbUser.id);
        const alreadyResolvedForUser = staffResolvedUidRef.current === sbUser.id;

        setRawUser(sbUser);
        setUser(toAppAuthUser(sbUser));
        setAuthReady(true);

        if (hintedStaff && !alreadyResolvedForUser) {
          setStaffRecord((prev) => prev || hintedStaff);
          setPermissions(
            (prev) => prev || DEFAULT_ROLE_PERMISSIONS[hintedStaff.role] || DEFAULT_ROLE_PERMISSIONS.sales_rep
          );
        }

        // Only block UI on staffLoading if we genuinely have not resolved this user yet and have no staff hint
        if (!alreadyResolvedForUser && !hintedStaff) {
          setStaffLoading(true);
        }

        let resolvedProfile: UserProfile = buildFallbackProfile(sbUser, chosenChoice);
        let resolvedProfId: string | null = null;
        let resolvedStaff: StaffMember | null = null;
        let resolvedSavedAddresses: SavedAddress[] | null = null;
        let resolvedPermissions: RolePermission | null = null;
        let schemaReady = true;
        let receivedFullServerContext = false;
        let serverBlockedWaitlist = false;
        let resolvedStoreStatus: 'PRE-LAUNCH' | 'LIVE' | 'PAUSED' | null = null;
        let resolvedLaunchDate = '2026-12-20';
        let serverCustomerName = '';

        try {
          // 1. Verify context via server route (single fast parallelized round-trip)
          const ctxRes = await fetchWithTimeout(
            '/api/auth/supabase-context',
            {
              headers: { Authorization: `Bearer ${session.access_token}` },
            },
            4500
          ).catch(() => null);

          if (ctxRes && ctxRes.ok) {
            const ctxJson = (await ctxRes.json()) as {
              schemaReady?: boolean;
              launchStatus?: 'PRE-LAUNCH' | 'LIVE' | 'PAUSED';
              scheduledLaunchDate?: string;
              waitlistGate?: {
                blocked?: boolean;
                storeStatus?: 'PRE-LAUNCH' | 'LIVE' | 'PAUSED';
                scheduledLaunchDate?: string;
                customerName?: string;
              };
              profile?: {
                id?: string;
                email?: string;
                display_name?: string;
                phone?: string;
                account_type?: AccountPricingType;
                installer_network_joined?: boolean;
                default_address?: string;
                default_city?: string;
                default_state?: string;
                disabled?: boolean;
                suspended_at?: string | null;
                suspended_reason?: string | null;
                waitlist_status?: 'WAITLIST' | 'ACTIVE';
                waitlist_joined_at?: string | null;
                launch_notified_at?: string | null;
                launch_sms_status?: string | null;
                launch_email_status?: string | null;
              } | null;
              adminUser?: {
                role?: StaffRole;
                active?: boolean;
                branch?: string;
                display_name?: string;
                email?: string;
              } | null;
              savedAddresses?: Array<Record<string, unknown>>;
              permissions?: Record<string, unknown> | null;
            };

            if (ctxJson.waitlistGate) {
              serverBlockedWaitlist = Boolean(ctxJson.waitlistGate.blocked);
              if (ctxJson.waitlistGate.storeStatus) {
                resolvedStoreStatus = ctxJson.waitlistGate.storeStatus;
              }
              if (ctxJson.waitlistGate.scheduledLaunchDate) {
                resolvedLaunchDate = ctxJson.waitlistGate.scheduledLaunchDate;
              }
              if (ctxJson.waitlistGate.customerName) {
                serverCustomerName = ctxJson.waitlistGate.customerName;
              }
            } else if (ctxJson.launchStatus) {
              resolvedStoreStatus = ctxJson.launchStatus;
              if (ctxJson.scheduledLaunchDate) {
                resolvedLaunchDate = ctxJson.scheduledLaunchDate;
              }
            }

            if (typeof ctxJson.schemaReady === 'boolean') {
              schemaReady = ctxJson.schemaReady;
              setSupabaseSchemaReady(ctxJson.schemaReady);
            }

            if (ctxJson.profile?.id) {
              resolvedProfId = ctxJson.profile.id;
              resolvedProfile = {
                ...resolvedProfile,
                uid: ctxJson.profile.id,
                displayName: ctxJson.profile.display_name || resolvedProfile.displayName,
                email: ctxJson.profile.email || resolvedProfile.email,
                phone: ctxJson.profile.phone ?? resolvedProfile.phone,
                accountType: ctxJson.profile.account_type === 'installer' ? 'installer' : 'end_user',
                installerNetworkJoined: Boolean(ctxJson.profile.installer_network_joined),
                defaultAddress: ctxJson.profile.default_address || '',
                defaultCity: ctxJson.profile.default_city || 'Ibadan',
                defaultState: ctxJson.profile.default_state || 'Oyo State',
                disabled: Boolean(ctxJson.profile.disabled),
                suspendedAt: ctxJson.profile.suspended_at
                  ? String(ctxJson.profile.suspended_at)
                  : undefined,
                suspendedReason: ctxJson.profile.suspended_reason
                  ? String(ctxJson.profile.suspended_reason)
                  : undefined,
                waitlistStatus:
                  ctxJson.profile.waitlist_status === 'WAITLIST' ? 'WAITLIST' : 'ACTIVE',
                waitlistJoinedAt: ctxJson.profile.waitlist_joined_at
                  ? String(ctxJson.profile.waitlist_joined_at)
                  : undefined,
                launchNotifiedAt: ctxJson.profile.launch_notified_at
                  ? String(ctxJson.profile.launch_notified_at)
                  : undefined,
                launchSmsStatus: ctxJson.profile.launch_sms_status
                  ? String(ctxJson.profile.launch_sms_status)
                  : undefined,
                launchEmailStatus: ctxJson.profile.launch_email_status
                  ? String(ctxJson.profile.launch_email_status)
                  : undefined,
              };
            }

            if (ctxJson.adminUser?.active && ctxJson.adminUser.role) {
              resolvedStaff = {
                uid: resolvedProfId || sbUser.id,
                email: ctxJson.adminUser.email || sbUser.email || '',
                displayName: ctxJson.adminUser.display_name || resolvedProfile.displayName,
                role: ctxJson.adminUser.role,
                branch: ctxJson.adminUser.branch || 'Head Office',
                active: true,
              };
            }

            if (Array.isArray(ctxJson.savedAddresses)) {
              resolvedSavedAddresses = ctxJson.savedAddresses.map((row) => ({
                id: String(row.id),
                userId: String(row.user_id),
                label: String(row.label || 'Home'),
                recipientName: String(row.recipient_name || ''),
                phone: String(row.phone || ''),
                streetAddress: String(row.street_address || ''),
                city: String(row.city || ''),
                state: String(row.state || ''),
                landmark: row.landmark ? String(row.landmark) : '',
                lat: typeof row.lat === 'number' ? row.lat : undefined,
                lng: typeof row.lng === 'number' ? row.lng : undefined,
                isDefault: Boolean(row.is_default),
                createdAt: row.created_at,
              }));
            }

            if (ctxJson.permissions && typeof ctxJson.permissions.role === 'string') {
              const p = ctxJson.permissions;
              resolvedPermissions = {
                role: p.role as StaffRole,
                canManageProducts: Boolean(p.can_manage_products),
                canManagePackages: Boolean(p.can_manage_packages),
                canApproveInstalments: Boolean(p.can_approve_instalments),
                canVerifyPayments: Boolean(p.can_verify_payments),
                canScheduleDelivery: Boolean(p.can_schedule_delivery),
                canOverrideDeliveryLock: Boolean(p.can_override_delivery_lock),
                canManageStaff: Boolean(p.can_manage_staff),
                canEditSettings: Boolean(p.can_edit_settings),
              };
            }

            if (resolvedProfId && (!schemaReady || resolvedSavedAddresses !== null)) {
              receivedFullServerContext = true;
            }
          }

          // 2. Fallback direct client queries only when server context didn't provide complete records
          if (!receivedFullServerContext && supabase && schemaReady) {
            if (!resolvedStoreStatus) {
              const { data: settingsRow } = await withTimeout(
                supabase
                  .from('store_settings')
                  .select('store_status,scheduled_launch_date,hero_config')
                  .eq('id', 'storeConfig')
                  .maybeSingle(),
                3500
              ).catch(() => ({ data: null }));
              if (settingsRow) {
                const heroObj =
                  settingsRow.hero_config && typeof settingsRow.hero_config === 'object'
                    ? (settingsRow.hero_config as Record<string, unknown>)
                    : {};
                const launchMeta =
                  heroObj._launchConfig && typeof heroObj._launchConfig === 'object'
                    ? (heroObj._launchConfig as Record<string, unknown>)
                    : {};
                const rawSt = String(
                  settingsRow.store_status || launchMeta.storeStatus || 'PRE-LAUNCH'
                );
                resolvedStoreStatus =
                  rawSt === 'LIVE' || rawSt === 'PAUSED' ? rawSt : 'PRE-LAUNCH';
                resolvedLaunchDate = String(
                  settingsRow.scheduled_launch_date ||
                    launchMeta.scheduledLaunchDate ||
                    resolvedLaunchDate
                );
              }
            }

            if (!resolvedProfId) {
              const { data: profRow, error: profErr } = await withTimeout(
                supabase
                  .from('profiles')
                  .select('*')
                  .eq('auth_user_id', sbUser.id)
                  .maybeSingle(),
                4500
              );

              if (profErr && isSupabaseSchemaMissingError(profErr)) {
                schemaReady = false;
                setSupabaseSchemaReady(false);
              } else if (profRow) {
                resolvedProfId = String(profRow.id);
                resolvedProfile = {
                  uid: String(profRow.id),
                  displayName: String(profRow.display_name || resolvedProfile.displayName),
                  email: String(profRow.email || sbUser.email || ''),
                  phone: String(profRow.phone || ''),
                  accountType:
                    profRow.account_type === 'installer' ? 'installer' : 'end_user',
                  installerNetworkJoined: Boolean(profRow.installer_network_joined),
                  defaultAddress: String(profRow.default_address || ''),
                  defaultCity: String(profRow.default_city || 'Ibadan'),
                  defaultState: String(profRow.default_state || 'Oyo State'),
                  disabled: Boolean(profRow.disabled),
                  suspendedAt: profRow.suspended_at ? String(profRow.suspended_at) : undefined,
                  suspendedReason: profRow.suspended_reason
                    ? String(profRow.suspended_reason)
                    : undefined,
                  waitlistStatus: profRow.waitlist_status === 'WAITLIST' ? 'WAITLIST' : 'ACTIVE',
                  waitlistJoinedAt: profRow.waitlist_joined_at
                    ? String(profRow.waitlist_joined_at)
                    : undefined,
                  launchNotifiedAt: profRow.launch_notified_at
                    ? String(profRow.launch_notified_at)
                    : undefined,
                  launchSmsStatus: profRow.launch_sms_status
                    ? String(profRow.launch_sms_status)
                    : undefined,
                  launchEmailStatus: profRow.launch_email_status
                    ? String(profRow.launch_email_status)
                    : undefined,
                };
              } else if (!profErr) {
                const isPreLaunchCreate =
                  !isOfficialStaffEmail(sbUser.email) &&
                  resolvedStoreStatus !== null &&
                  resolvedStoreStatus !== 'LIVE';
                const insertPayload = {
                  auth_user_id: sbUser.id,
                  display_name: resolvedProfile.displayName,
                  email: (sbUser.email || `${sbUser.id}@users.offnot.local`).toLowerCase(),
                  phone: resolvedProfile.phone || '',
                  account_type: chosenChoice || resolvedProfile.accountType || 'end_user',
                  installer_network_joined: Boolean(resolvedProfile.installerNetworkJoined),
                  default_city: 'Ibadan',
                  default_state: 'Oyo State',
                  disabled: false,
                  ...(isPreLaunchCreate
                    ? {
                        waitlist_status: 'WAITLIST',
                        waitlist_joined_at: new Date().toISOString(),
                      }
                    : {}),
                };
                const { data: createdProf, error: createErr } = await withTimeout(
                  supabase
                    .from('profiles')
                    .insert(insertPayload)
                    .select('*')
                    .maybeSingle(),
                  4500
                );

                if (createErr && isSupabaseSchemaMissingError(createErr)) {
                  schemaReady = false;
                  setSupabaseSchemaReady(false);
                } else if (createdProf) {
                  resolvedProfId = String(createdProf.id);
                  resolvedProfile.uid = resolvedProfId;
                  resolvedProfile.waitlistStatus =
                    createdProf.waitlist_status === 'WAITLIST' ? 'WAITLIST' : 'ACTIVE';
                }
              }
            }

            if (schemaReady && resolvedProfId) {
              const [{ data: addrRows }, { data: adminRow }] = await withTimeout(
                Promise.all([
                  supabase
                    .from('saved_addresses')
                    .select('*')
                    .eq('user_id', resolvedProfId),
                  supabase
                    .from('admin_users')
                    .select('*')
                    .eq('profile_id', resolvedProfId)
                    .maybeSingle(),
                ]),
                4500
              );

              if (Array.isArray(addrRows)) {
                resolvedSavedAddresses = addrRows.map((row) => ({
                  id: String(row.id),
                  userId: String(row.user_id),
                  label: String(row.label || 'Home'),
                  recipientName: String(row.recipient_name || ''),
                  phone: String(row.phone || ''),
                  streetAddress: String(row.street_address || ''),
                  city: String(row.city || ''),
                  state: String(row.state || ''),
                  landmark: row.landmark ? String(row.landmark) : '',
                  lat: typeof row.lat === 'number' ? row.lat : undefined,
                  lng: typeof row.lng === 'number' ? row.lng : undefined,
                  isDefault: Boolean(row.is_default),
                  createdAt: row.created_at,
                }));
              }

              if (adminRow) {
                const rawEmail = String(adminRow.email || sbUser.email || '');
                const rawName = String(adminRow.display_name || resolvedProfile.displayName);
                const inferred =
                  isOfficialStaffEmail(rawEmail) ||
                  rawEmail.toLowerCase().includes('simon') ||
                  /\b(ceo|simon)\b/i.test(rawName)
                    ? inferOffnotStaffRoleAndBranch(
                        rawEmail,
                        rawName,
                        String(adminRow.role || ''),
                        String(adminRow.branch || '')
                      )
                    : {
                        role: adminRow.role as StaffRole,
                        branch: String(adminRow.branch || 'Head Office'),
                      };
                resolvedStaff = {
                  uid: String(adminRow.profile_id || resolvedProfId),
                  email: rawEmail,
                  displayName: rawName,
                  role: inferred.role,
                  branch: inferred.branch,
                  active: Boolean(adminRow.active),
                  addedBy: adminRow.added_by ? String(adminRow.added_by) : undefined,
                };
              } else if (
                isOfficialStaffEmail(sbUser.email) &&
                (Boolean(sbUser.email_confirmed_at || sbUser.confirmed_at) || Boolean(resolvedProfId))
              ) {
                const inferred = inferOffnotStaffRoleAndBranch(
                  sbUser.email,
                  resolvedProfile.displayName
                );
                resolvedStaff = {
                  uid: resolvedProfId || sbUser.id,
                  email: sbUser.email || '',
                  displayName: resolvedProfile.displayName,
                  role: inferred.role,
                  branch: inferred.branch,
                  active: true,
                };
              }
            }
          }

          if (
            !resolvedStaff &&
            isOfficialStaffEmail(sbUser.email) &&
            (Boolean(sbUser.email_confirmed_at || sbUser.confirmed_at) || Boolean(resolvedProfId))
          ) {
            const inferred = inferOffnotStaffRoleAndBranch(
              sbUser.email,
              resolvedProfile.displayName
            );
            resolvedStaff = {
              uid: resolvedProfId || sbUser.id,
              email: sbUser.email || '',
              displayName: resolvedProfile.displayName,
              role: inferred.role,
              branch: inferred.branch,
              active: true,
            };
          }

          const resolvedRole: StaffRole | null = resolvedStaff?.active
            ? resolvedStaff.role
            : null;

          if (resolvedRole && !resolvedPermissions && supabase && schemaReady) {
            try {
              const { data: permRow } = await withTimeout(
                supabase
                  .from('role_permissions')
                  .select('*')
                  .eq('role', resolvedRole)
                  .maybeSingle(),
                3500
              );
              if (permRow) {
                resolvedPermissions = {
                  role: permRow.role as StaffRole,
                  canManageProducts: Boolean(permRow.can_manage_products),
                  canManagePackages: Boolean(permRow.can_manage_packages),
                  canApproveInstalments: Boolean(permRow.can_approve_instalments),
                  canVerifyPayments: Boolean(permRow.can_verify_payments),
                  canScheduleDelivery: Boolean(permRow.can_schedule_delivery),
                  canOverrideDeliveryLock: Boolean(permRow.can_override_delivery_lock),
                  canManageStaff: Boolean(permRow.can_manage_staff),
                  canEditSettings: Boolean(permRow.can_edit_settings),
                };
              }
            } catch {
              // fallback below
            }
          }

          if (resolvedRole && !resolvedPermissions) {
            resolvedPermissions =
              DEFAULT_ROLE_PERMISSIONS[resolvedRole] || DEFAULT_ROLE_PERMISSIONS.sales_rep;
          }
          const metaWaitlistStatus = (sbUser.user_metadata as Record<string, unknown> | undefined)
            ?.waitlist_status;
          const isWaitlistedAccount =
            resolvedProfile.waitlistStatus === 'WAITLIST' || metaWaitlistStatus === 'WAITLIST';
          const isDomainOrActiveStaff =
            Boolean(resolvedStaff?.active) || isOfficialStaffEmail(sbUser.email);
          const shouldBlockWaitlistLogin =
            serverBlockedWaitlist ||
            (!isDomainOrActiveStaff &&
              resolvedStoreStatus !== null &&
              resolvedStoreStatus !== 'LIVE' &&
              isWaitlistedAccount);

          if (shouldBlockWaitlistLogin) {
            activeAuthUidRef.current = null;
            staffResolvedUidRef.current = null;
            writeStaffUiHint('', null);
            setRawUser(null);
            setUser(null);
            setProfile(null);
            setProfileId(null);
            setStaffRecord(null);
            setPermissions(null);
            setSavedAddresses([]);
            setWaitlistNotice({
              name:
                serverCustomerName ||
                resolvedProfile.displayName ||
                sbUser.email?.split('@')[0] ||
                'Valued Customer',
              email: resolvedProfile.email || sbUser.email || '',
              scheduledLaunchDate: resolvedLaunchDate || '2026-12-20',
            });
            setStaffLoading(false);
            if (supabase) {
              void supabase.auth.signOut().catch(() => undefined);
            }
            return;
          }
        } catch (err) {
          console.warn('Supabase auth context lookup notice:', err);
        } finally {
          if (activeAuthUidRef.current === sbUser.id) {
            staffResolvedUidRef.current = sbUser.id;
            setWaitlistNotice(null);
            setProfileId(resolvedProfId);
            setProfile(resolvedProfile);
            setUser(toAppAuthUser(sbUser, resolvedProfile.displayName));
            setStaffRecord(resolvedStaff);
            writeStaffUiHint(sbUser.id, resolvedStaff);
            if (resolvedSavedAddresses !== null) {
              setSavedAddresses(resolvedSavedAddresses);
            }
            setPermissions(resolvedPermissions);
            setStaffLoading(false);
          }
        }
      })();

      inFlightContextRef.current = { token: session.access_token, promise: run };
      try {
        await run;
      } finally {
        if (inFlightContextRef.current?.token === session.access_token) {
          inFlightContextRef.current = null;
        }
      }
    },
    []
  );

  useEffect(() => {
    const unsubCfg = subscribeSupabaseConfig(() => {
      setSupabaseConfiguredState(isSupabaseConfigured);
    });

    let mounted = true;
    let authSubscription: { unsubscribe: () => void } | null = null;

    const initAuth = async () => {
      void fetchWithTimeout('/api/supabase/health', undefined, 2000)
        .then(async (res) => {
          if (!res || !res.ok || !mounted) return;
          const json = (await res.json().catch(() => ({}))) as {
            authProviders?: { google?: boolean };
            schema?: { ready?: boolean };
          };
          const googleOn = Boolean(json.authProviders?.google);
          nativeGoogleOAuthRef.current = googleOn;
          if (mounted) {
            setGoogleOAuthEnabled(googleOn);
            if (typeof json.schema?.ready === 'boolean') {
              setSupabaseSchemaReady(json.schema.ready);
            }
          }
        })
        .catch(() => undefined);

      const configured = await ensureSupabaseConfigured();
      if (!mounted) return;
      setSupabaseConfiguredState(configured);

      if (!supabase || !configured) {
        setStaffLoading(false);
        setAuthReady(true);
        return;
      }

      try {
        const { data } = await supabase.auth.getSession();
        if (!mounted) return;
        await loadSupabaseUserContext(data.session, readStoredAccountTypeChoice());
      } catch {
        if (!mounted) return;
        setStaffLoading(false);
        setAuthReady(true);
      }

      if (!mounted || !supabase) return;
      const { data: subscriptionData } = supabase.auth.onAuthStateChange((event, session) => {
        if (!mounted) return;
        if (event === 'PASSWORD_RECOVERY') {
          setPasswordRecoveryMode(true);
        }
        if (event === 'SIGNED_OUT') {
          setPasswordRecoveryMode(false);
          void loadSupabaseUserContext(null);
          return;
        }
        if (
          event === 'INITIAL_SESSION' ||
          event === 'SIGNED_IN' ||
          event === 'TOKEN_REFRESHED' ||
          event === 'USER_UPDATED' ||
          event === 'PASSWORD_RECOVERY'
        ) {
          void loadSupabaseUserContext(session, readStoredAccountTypeChoice());
        }
      });
      authSubscription = subscriptionData.subscription;
    };

    void initAuth();

    return () => {
      mounted = false;
      unsubCfg();
      authSubscription?.unsubscribe();
    };
  }, [loadSupabaseUserContext]);

  const refreshSupabaseSchemaStatus = useCallback(async (): Promise<boolean> => {
    if (!supabase || !isSupabaseConfigured) return false;
    try {
      const statusRes = await fetchWithTimeout('/api/supabase/health', undefined, 3500).catch(
        () => null
      );
      let ready = false;
      if (statusRes && statusRes.ok) {
        const statusJson = (await statusRes.json().catch(() => ({}))) as {
          schema?: { ready?: boolean };
          authProviders?: { google?: boolean };
        };
        ready = statusJson.schema?.ready === true;
        if (typeof statusJson.authProviders?.google === 'boolean') {
          nativeGoogleOAuthRef.current = statusJson.authProviders.google;
          setGoogleOAuthEnabled(statusJson.authProviders.google);
        }
      } else {
        const { error } = await withTimeout(supabase.from('store_settings').select('id').limit(1), 3500);
        ready = !error || !isSupabaseSchemaMissingError(error);
      }
      if (ready) {
        setSupabaseSchemaReady(true);
        const { data } = await supabase.auth.getSession();
        if (data.session) {
          void loadSupabaseUserContext(data.session, readStoredAccountTypeChoice());
        }
        window.dispatchEvent(new CustomEvent('offnot-refresh-store'));
      }
      return ready;
    } catch {
      return false;
    }
  }, [loadSupabaseUserContext]);

  useEffect(() => {
    if (!supabase || !isSupabaseConfigured || supabaseSchemaReady) return;
    const handleFocus = () => {
      void refreshSupabaseSchemaStatus();
    };
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [supabaseSchemaReady, refreshSupabaseSchemaStatus]);

  const staffRole: StaffRole | null = staffRecord?.active ? staffRecord.role : null;

  const isStaff = Boolean(staffRole) && profile?.disabled !== true;
  const isSuperAdmin = staffRole === 'super_admin';
  const isSuspended = Boolean(profile?.disabled === true && !isSuperAdmin);
  const savedPhoneDigits = (profile?.phone || '').replace(/\D/g, '');
  const needsCustomerOnboarding = Boolean(
    authReady &&
      !staffLoading &&
      user &&
      !isStaff &&
      !isOfficialStaffEmail(user.email) &&
      !isSuspended &&
      profile &&
      (savedPhoneDigits.length < 10 ||
        (profile.accountType === 'installer' && profile.installerNetworkJoined !== true))
  );
  const isInstaller = Boolean(
    user &&
      !isSuspended &&
      profile?.accountType === 'installer' &&
      savedPhoneDigits.length >= 10 &&
      profile?.installerNetworkJoined === true
  );

  async function setInstallerChoice(isInstallerChoice: boolean) {
    const nextType: AccountPricingType = isInstallerChoice ? 'installer' : 'end_user';
    setAccountTypeChoice(nextType);
    writeStoredAccountTypeChoice(nextType);
  }

  async function triggerWhatsAppWelcome(
    authUser: AppAuthUser,
    customerName: string,
    phoneNumber: string
  ) {
    const cleanDigits = phoneNumber.replace(/\D/g, '');
    if (cleanDigits.length < 10) return;
    try {
      const idToken = await authUser.getIdToken();
      let status: 'SENT' | 'QUEUED' | 'LOGGED' = 'LOGGED';
      let renderedMessage = `Welcome to OFFNOT ENERGY, ${customerName}! Your account is active.`;
      if (idToken) {
        const res = await fetch('/api/notifications/whatsapp-welcome', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            customerName,
            phone: phoneNumber,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            status?: 'SENT' | 'QUEUED' | 'LOGGED';
            message?: string;
          };
          if (data.status === 'SENT' || data.status === 'QUEUED') {
            status = data.status;
          }
          if (data.message) renderedMessage = data.message;
        }
      }
      if (supabase && supabaseSchemaReady && profileId) {
        await supabase.from('notifications').insert({
          id: `notif_wa_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
          user_id: profileId,
          recipient_email: (authUser.email || '').slice(0, 160),
          recipient_phone: phoneNumber.slice(0, 32),
          type: 'WHATSAPP_WELCOME',
          title: 'Welcome to OFFNOT ENERGY',
          message: renderedMessage.slice(0, 1500),
          channel: 'whatsapp',
          status,
          is_read: false,
        });
      }
    } catch (err) {
      console.warn('WhatsApp welcome trigger notice:', err);
    }
  }

  async function completeCustomerOnboarding(params: {
    displayName: string;
    phone: string;
    accountType: AccountPricingType;
    installerNetworkJoined: boolean;
  }) {
    if (!user || !rawUser || !supabase) throw new Error('You must be signed in.');
    if (isSuspended) throw new Error('This account is suspended. Contact OFFNOT ENERGY Support.');
    const safePhone = sanitizePhone(params.phone).slice(0, 32);
    const digits = safePhone.replace(/\D/g, '');
    if (digits.length < 10) {
      throw new Error(
        'Please enter a valid WhatsApp number (at least 10 digits) so OFFNOT ENERGY staff can follow up on you.'
      );
    }
    if (params.accountType === 'installer' && !params.installerNetworkJoined) {
      throw new Error(
        'Installers/Dealers must join the OFFNOT ENERGY Installer Network WhatsApp group and confirm before continuing.'
      );
    }
    const safeName =
      sanitizeSingleLine(params.displayName, 120) ||
      profile?.displayName ||
      user.displayName ||
      user.email?.split('@')[0] ||
      'OFFNOT Customer';

    const installerJoined = params.accountType === 'installer';

    // Always persist metadata on Supabase Auth user so onboarding survives even before SQL tables exist
    const { data: updatedAuth, error: authErr } = await supabase.auth.updateUser({
      data: {
        display_name: safeName,
        full_name: safeName,
        phone: safePhone,
        account_type: params.accountType,
        installer_network_joined: installerJoined,
      },
    });
    if (authErr) {
      throw new Error(authErr.message);
    }

    if (supabaseSchemaReady && profileId) {
      const { error: dbErr } = await supabase
        .from('profiles')
        .update({
          display_name: safeName,
          phone: safePhone,
          account_type: params.accountType,
          installer_network_joined: installerJoined,
        })
        .eq('id', profileId);
      if (dbErr && !isSupabaseSchemaMissingError(dbErr)) {
        throw new Error(dbErr.message);
      }
    }

    setAccountTypeChoice(params.accountType);
    writeStoredAccountTypeChoice(params.accountType);
    if (updatedAuth.user) {
      setRawUser(updatedAuth.user);
      setUser(toAppAuthUser(updatedAuth.user, safeName));
    }
    setProfile((prev) =>
      prev
        ? {
            ...prev,
            displayName: safeName,
            phone: safePhone,
            accountType: params.accountType,
            installerNetworkJoined: installerJoined,
          }
        : null
    );
    void triggerWhatsAppWelcome(user, safeName, safePhone);
  }

  async function signInWithGoogle(selectedType?: AccountPricingType) {
    await ensureSupabaseConfigured();
    if (!supabase || !isSupabaseConfigured) {
      throw new Error(
        'Sign-in service is temporarily unavailable. Please refresh or try again shortly.'
      );
    }
    if (selectedType) {
      setAccountTypeChoice(selectedType);
      writeStoredAccountTypeChoice(selectedType);
    }

    const inIframe = isEmbeddedIframe();
    let nativeGoogleEnabled = nativeGoogleOAuthRef.current;
    if (nativeGoogleEnabled === null) {
      try {
        const healthRes = await fetchWithTimeout('/api/supabase/health', undefined, 1500);
        if (healthRes.ok) {
          const healthJson = (await healthRes.json()) as {
            authProviders?: { google?: boolean };
          };
          nativeGoogleEnabled = Boolean(healthJson.authProviders?.google);
          nativeGoogleOAuthRef.current = nativeGoogleEnabled;
          setGoogleOAuthEnabled(nativeGoogleEnabled);
        } else {
          nativeGoogleEnabled = false;
        }
      } catch {
        nativeGoogleEnabled = false;
      }
    }

    if (!nativeGoogleEnabled) {
      throw new Error('Google Sign-In is currently unavailable. Please sign in with your email and password.');
    }

    if (inIframe) {
      throw new Error(
        'EMBEDDED_IFRAME_OAUTH:Google Sign-In requires a full browser tab. Open this page in a new tab or use Email & Password.'
      );
    }

    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: getAuthRedirectUrl('/?route=auth'),
        queryParams: { prompt: 'select_account' },
      },
    });

    if (error) {
      const errMsg = error.message.toLowerCase();
      if (errMsg.includes('provider is not enabled') || errMsg.includes('unsupported provider')) {
        nativeGoogleOAuthRef.current = false;
        setGoogleOAuthEnabled(false);
        throw new Error('Google Sign-In is currently unavailable. Please sign in with your email and password.');
      }
      throw new Error(error.message);
    }
  }

  async function signInWithEmail(
    email: string,
    password: string,
    selectedType?: AccountPricingType
  ) {
    await ensureSupabaseConfigured();
    if (!supabase || !isSupabaseConfigured) {
      throw new Error(
        'Sign-in service is temporarily unavailable. Please refresh or try again shortly.'
      );
    }
    setWaitlistNotice(null);
    setStaffLoading(true);
    if (selectedType) {
      setAccountTypeChoice(selectedType);
      writeStoredAccountTypeChoice(selectedType);
    }

    const { data, error } = await supabase.auth.signInWithPassword({
      email: sanitizeEmail(email),
      password,
    });

    if (error) {
      setStaffLoading(false);
      throw new Error(error.message);
    }

    if (data.session) {
      await loadSupabaseUserContext(data.session, selectedType || readStoredAccountTypeChoice());
    } else {
      setStaffLoading(false);
    }
  }

  async function registerWithEmail(
    name: string,
    email: string,
    password: string,
    phone: string,
    selectedType?: AccountPricingType,
    installerNetworkJoined?: boolean
  ) {
    await ensureSupabaseConfigured();
    if (!supabase || !isSupabaseConfigured) {
      throw new Error(
        'Registration service is temporarily unavailable. Please refresh or try again shortly.'
      );
    }

    const chosenType: AccountPricingType = selectedType || accountTypeChoice || 'end_user';
    const cleanName = sanitizeSingleLine(name, 120);
    const cleanEmail = sanitizeEmail(email).slice(0, 160);
    if (isOfficialStaffEmail(cleanEmail)) {
      throw new Error(
        'Emails ending with @offnotenergy.com are reserved for OFFNOT ENERGY staff accounts. Please use "Sign In" or ask the Super Admin to set up your staff login.'
      );
    }
    const cleanPhone = sanitizePhone(phone).slice(0, 32);
    const phoneDigits = cleanPhone.replace(/\D/g, '');
    if (phoneDigits.length < 10) {
      throw new Error(
        'Please enter a valid WhatsApp number (at least 10 digits) so OFFNOT ENERGY staff can follow up on you.'
      );
    }
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      throw new Error(
        'Password must be at least 8 characters and include both letters and numbers.'
      );
    }
    if (chosenType === 'installer' && !installerNetworkJoined) {
      throw new Error(
        'Installers/Dealers must join the OFFNOT ENERGY Installer Network WhatsApp group and confirm before registering.'
      );
    }

    setWaitlistNotice(null);
    setStaffLoading(true);
    setAccountTypeChoice(chosenType);
    writeStoredAccountTypeChoice(chosenType);

    try {
      const emailCheckRes = await fetchWithTimeout(
        '/api/auth/validate-email',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: cleanEmail }),
        },
        3500
      );
      if (emailCheckRes.status === 400) {
        const checkBody = (await emailCheckRes.json().catch(() => ({}))) as { message?: string };
        setStaffLoading(false);
        throw new Error(checkBody.message || 'Please enter a valid, active email address.');
      }
    } catch (err) {
      if (err instanceof Error && !err.message.toLowerCase().includes('abort')) {
        if (err.message.includes('valid') || err.message.includes('mean') || err.message.includes('domain') || err.message.includes('Temporary')) {
          setStaffLoading(false);
          throw err;
        }
      }
    }

    // Check current store launch state so brand-new pre-launch registrations join the waitlist cleanly
    let isPreLaunchStore = false;
    let scheduledLaunchDate = '2026-12-20';
    try {
      const { data: settingsRow } = await withTimeout(
        supabase
          .from('store_settings')
          .select('store_status,scheduled_launch_date,hero_config')
          .eq('id', 'storeConfig')
          .maybeSingle(),
        2500
      );
      if (settingsRow) {
        const heroObj =
          settingsRow.hero_config && typeof settingsRow.hero_config === 'object'
            ? (settingsRow.hero_config as Record<string, unknown>)
            : {};
        const launchMeta =
          heroObj._launchConfig && typeof heroObj._launchConfig === 'object'
            ? (heroObj._launchConfig as Record<string, unknown>)
            : {};
        const rawSt = String(settingsRow.store_status || launchMeta.storeStatus || 'PRE-LAUNCH');
        isPreLaunchStore = rawSt !== 'LIVE';
        scheduledLaunchDate = String(
          settingsRow.scheduled_launch_date || launchMeta.scheduledLaunchDate || scheduledLaunchDate
        );
      }
    } catch {
      // fall back to active signUp if store_settings is unavailable
    }

    const { data, error } = await supabase.auth.signUp({
      email: cleanEmail,
      password,
      options: {
        emailRedirectTo: getAuthRedirectUrl('/?route=auth'),
        data: {
          display_name: cleanName || cleanEmail.split('@')[0] || 'OFFNOT Customer',
          full_name: cleanName || cleanEmail.split('@')[0] || 'OFFNOT Customer',
          phone: cleanPhone,
          account_type: chosenType,
          installer_network_joined: chosenType === 'installer' ? Boolean(installerNetworkJoined) : false,
          waitlist_status: isPreLaunchStore ? 'WAITLIST' : 'ACTIVE',
        },
      },
    });

    if (error) {
      setStaffLoading(false);
      throw new Error(error.message);
    }

    // Supabase returns empty identities array when email is already registered (enumeration protection)
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      setStaffLoading(false);
      throw new Error(
        'An account with this email already exists. Switch to "Sign In" or reset your password if needed.'
      );
    }

    if (isPreLaunchStore) {
      if (data.user?.id) {
        void fetch('/api/waitlist/sync-signup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            authUserId: data.user.id,
            email: cleanEmail,
            name: cleanName,
            phone: cleanPhone,
            accountType: chosenType,
          }),
        }).catch(() => undefined);
      }
      if (data.session) {
        await loadSupabaseUserContext(data.session, chosenType);
        setWaitlistNotice({
          name: cleanName || cleanEmail.split('@')[0] || 'Valued Customer',
          email: cleanEmail,
          scheduledLaunchDate,
        });
        return { requiresEmailConfirmation: false, waitlisted: true, email: cleanEmail };
      }
      setStaffLoading(false);
      return { requiresEmailConfirmation: true, waitlisted: true, email: cleanEmail };
    }

    if (data.session) {
      await loadSupabaseUserContext(data.session, chosenType);
      const activeAppUser = toAppAuthUser(data.session.user, cleanName);
      void triggerWhatsAppWelcome(activeAppUser, cleanName || 'OFFNOT Customer', cleanPhone);
      return { requiresEmailConfirmation: false, email: cleanEmail };
    }

    // Email confirmation required in Supabase Auth settings
    setStaffLoading(false);
    return { requiresEmailConfirmation: true, email: cleanEmail };
  }

  async function resetPassword(email: string) {
    await ensureSupabaseConfigured();
    if (!supabase || !isSupabaseConfigured) {
      throw new Error('Password reset service is temporarily unavailable.');
    }
    const cleanEmail = sanitizeEmail(email);
    const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
      redirectTo: getAuthRedirectUrl('/?route=auth&type=recovery'),
    });
    if (error) {
      throw new Error(error.message);
    }
  }

  async function resendVerificationEmail(targetEmail?: string) {
    await ensureSupabaseConfigured();
    if (!supabase || !isSupabaseConfigured) {
      throw new Error('Email verification service is temporarily unavailable.');
    }
    const resolved = sanitizeEmail(targetEmail || user?.email || '');
    if (!resolved) {
      throw new Error('Please enter or sign in with an email address first.');
    }
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: resolved,
      options: {
        emailRedirectTo: getAuthRedirectUrl('/?route=auth'),
      },
    });
    if (error) {
      throw new Error(error.message);
    }
  }

  async function linkOrUpdatePassword(newPassword: string) {
    if (!supabase || !rawUser) {
      throw new Error('You must be signed in to update your password.');
    }
    if (newPassword.length < 8 || !/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
      throw new Error(
        'Password must be at least 8 characters and include both letters and numbers.'
      );
    }
    const { data, error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) {
      throw new Error(error.message);
    }
    if (data.user) {
      setRawUser(data.user);
      setUser(toAppAuthUser(data.user, profile?.displayName));
    }
  }

  async function completePasswordRecovery(newPassword: string) {
    await linkOrUpdatePassword(newPassword);
    setPasswordRecoveryMode(false);
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('type');
      url.hash = '';
      window.history.replaceState({}, document.title, url.toString());
    } catch {
      // ignore URL cleanup error
    }
  }

  const clearPasswordRecoveryMode = () => {
    setPasswordRecoveryMode(false);
  };

  async function createStaffAccount(params: {
    displayName: string;
    email: string;
    password: string;
    role: StaffRole;
    branch: string;
    phone?: string;
  }): Promise<{ uid: string }> {
    if (!user || !isSuperAdmin) {
      throw new Error('Only the Super Admin can create staff accounts.');
    }
    const token = await user.getIdToken();
    const resp = await fetch('/api/admin/staff-provision', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(params),
    });
    const json = (await resp.json().catch(() => ({}))) as { uid?: string; message?: string };
    if (!resp.ok || !json.uid) {
      throw new Error(json.message || 'Unable to provision staff account.');
    }
    return { uid: json.uid };
  }

  async function toggleUserSuspension(
    targetUid: string,
    disabled: boolean,
    reason?: string
  ): Promise<void> {
    if (!user || !isSuperAdmin || !supabase) {
      throw new Error('Only the Super Admin can suspend or reactivate user accounts.');
    }
    if (targetUid === user.uid || targetUid === profileId) {
      throw new Error('You cannot suspend your own active Super Admin account.');
    }
    const cleanReason = sanitizeText(reason, 300);
    if (!supabaseSchemaReady) {
      throw new Error('Database tables are not ready yet.');
    }
    const { error } = await supabase
      .from('profiles')
      .update({
        disabled,
        suspended_at: disabled ? new Date().toISOString() : null,
        suspended_reason: disabled ? cleanReason || 'Suspended by Super Admin' : '',
      })
      .eq('id', targetUid);
    if (error) {
      throw new Error(error.message);
    }
  }

  async function deleteUserRecord(targetUid: string): Promise<void> {
    if (!user || !isSuperAdmin || !supabase) {
      throw new Error('Only the Super Admin can delete user accounts.');
    }
    if (targetUid === user.uid || targetUid === profileId) {
      throw new Error('You cannot delete your own active Super Admin account.');
    }
    if (!supabaseSchemaReady) {
      throw new Error('Database tables are not ready yet.');
    }
    const { error } = await supabase.from('profiles').delete().eq('id', targetUid);
    if (error) {
      throw new Error(error.message);
    }
  }

  async function logout() {
    setAccountTypeChoice(null);
    setPasswordRecoveryMode(false);
    setWaitlistNotice(null);
    activeAuthUidRef.current = null;
    staffResolvedUidRef.current = null;
    inFlightContextRef.current = null;
    writeStaffUiHint('', null);
    setRawUser(null);
    setUser(null);
    setProfile(null);
    setProfileId(null);
    setStaffRecord(null);
    setPermissions(null);
    setSavedAddresses([]);
    setStaffLoading(false);
    writeStoredAccountTypeChoice(null);
    try {
      sessionStorage.removeItem(STAFF_UI_HINT_KEY);
      sessionStorage.removeItem(INTENDED_ROUTE_STORAGE_KEY);
      localStorage.removeItem('offnot_energy_cart_v1');
    } catch {
      // ignore
    }
    try {
      window.dispatchEvent(new CustomEvent('offnot-clear-cart'));
    } catch {
      // ignore
    }
    if (supabase) {
      try {
        await supabase.auth.signOut();
      } catch {
        // ignore network errors during sign out
      }
    }
  }

  async function updateUserProfile(updates: {
    displayName: string;
    phone: string;
    defaultAddress: string;
    defaultCity: string;
    defaultState: string;
    accountType?: AccountPricingType;
    installerNetworkJoined?: boolean;
  }) {
    if (!user || !supabase) throw new Error('You must be signed in.');
    if (isSuspended) throw new Error('Suspended accounts cannot update profile details.');
    const safeName = sanitizeSingleLine(updates.displayName, 120);
    if (!safeName) throw new Error('Full name cannot be empty.');

    const cleanPhone = sanitizePhone(updates.phone).slice(0, 32);
    const cleanAddr = sanitizeSingleLine(updates.defaultAddress, 300);
    const cleanCity = sanitizeSingleLine(updates.defaultCity, 100);
    const cleanState = sanitizeSingleLine(updates.defaultState, 80);

    await supabase.auth
      .updateUser({
        data: {
          display_name: safeName,
          full_name: safeName,
          phone: cleanPhone,
          ...(updates.accountType ? { account_type: updates.accountType } : {}),
        },
      })
      .catch(() => undefined);

    if (supabaseSchemaReady && profileId) {
      const { error } = await supabase
        .from('profiles')
        .update({
          display_name: safeName,
          phone: cleanPhone,
          default_address: cleanAddr,
          default_city: cleanCity,
          default_state: cleanState,
          ...(updates.accountType ? { account_type: updates.accountType } : {}),
          ...(typeof updates.installerNetworkJoined === 'boolean'
            ? { installer_network_joined: updates.installerNetworkJoined }
            : {}),
        })
        .eq('id', profileId);
      if (error && !isSupabaseSchemaMissingError(error)) {
        throw new Error(error.message);
      }
    }

    setProfile((prev) =>
      prev
        ? {
            ...prev,
            displayName: safeName,
            phone: cleanPhone,
            defaultAddress: cleanAddr,
            defaultCity: cleanCity,
            defaultState: cleanState,
            ...(updates.accountType ? { accountType: updates.accountType } : {}),
            ...(typeof updates.installerNetworkJoined === 'boolean'
              ? { installerNetworkJoined: updates.installerNetworkJoined }
              : {}),
          }
        : null
    );
  }

  async function addSavedAddress(addr: Omit<SavedAddress, 'id' | 'userId' | 'createdAt'>) {
    if (!user || !supabase) throw new Error('You must be signed in.');
    if (isSuspended) throw new Error('Suspended accounts cannot add delivery addresses.');
    if (!supabaseSchemaReady || !profileId) {
      throw new Error('Unable to save address right now. Please try again shortly.');
    }
    const id = `addr_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const newAddr: SavedAddress = {
      id,
      userId: profileId,
      label: sanitizeSingleLine(addr.label, 60) || 'Home',
      recipientName: sanitizeSingleLine(addr.recipientName, 120),
      phone: sanitizePhone(addr.phone).slice(0, 32),
      streetAddress: sanitizeSingleLine(addr.streetAddress, 300),
      city: sanitizeSingleLine(addr.city, 100),
      state: sanitizeSingleLine(addr.state, 80),
      landmark: sanitizeSingleLine(addr.landmark || '', 160),
      ...(typeof addr.lat === 'number' ? { lat: addr.lat } : {}),
      ...(typeof addr.lng === 'number' ? { lng: addr.lng } : {}),
      isDefault: Boolean(addr.isDefault),
    };
    const { error } = await supabase.from('saved_addresses').insert({
      id: newAddr.id,
      user_id: newAddr.userId,
      label: newAddr.label,
      recipient_name: newAddr.recipientName,
      phone: newAddr.phone,
      street_address: newAddr.streetAddress,
      city: newAddr.city,
      state: newAddr.state,
      landmark: newAddr.landmark || '',
      lat: newAddr.lat ?? null,
      lng: newAddr.lng ?? null,
      is_default: Boolean(newAddr.isDefault),
    });
    if (error) {
      throw new Error(error.message);
    }
    setSavedAddresses((prev) => [...prev, newAddr]);
  }

  async function deleteSavedAddress(addressId: string) {
    if (!user || !supabase) throw new Error('You must be signed in.');
    if (!supabaseSchemaReady || !profileId) {
      throw new Error('Unable to remove address right now. Please try again shortly.');
    }
    const { error } = await supabase
      .from('saved_addresses')
      .delete()
      .eq('id', addressId)
      .eq('user_id', profileId);
    if (error) {
      throw new Error(error.message);
    }
    setSavedAddresses((prev) => prev.filter((a) => a.id !== addressId));
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        profileId,
        staffRecord,
        staffRole,
        permissions,
        isStaff,
        isSuperAdmin,
        isInstaller,
        isSuspended,
        needsCustomerOnboarding,
        waitlistNotice,
        clearWaitlistNotice,
        accountTypeChoice,
        setInstallerChoice,
        completeCustomerOnboarding,
        authReady,
        staffLoading,
        supabaseConfigured: supabaseConfiguredState,
        supabaseSchemaReady,
        googleOAuthEnabled,
        refreshSupabaseSchemaStatus,
        passwordRecoveryMode,
        clearPasswordRecoveryMode,
        completePasswordRecovery,
        savedAddresses,
        signInWithGoogle,
        signInWithEmail,
        registerWithEmail,
        resetPassword,
        resendVerificationEmail,
        linkOrUpdatePassword,
        createStaffAccount,
        toggleUserSuspension,
        deleteUserRecord,
        logout,
        updateUserProfile,
        addSavedAddress,
        deleteSavedAddress,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
