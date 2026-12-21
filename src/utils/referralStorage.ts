const REFERRAL_CODE_STORAGE_KEY = 'offnot_referral_code_v1';

// Accept both new 5-character uppercase alphanumeric codes (e.g., K4M9P)
// and legacy prefixed codes (e.g., OFF-SUP-87YC3, OFF-ADH-K7M2P, OFF-CUS-XXXXX).
export const REFERRAL_CODE_FORMAT_REGEX = /^(?:[A-Z0-9]{5}|OFF-[A-Z0-9]{2,6}-[A-Z0-9]{4,10})$/;

export function normalizeClientReferralCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function isValidReferralCodeFormat(raw: unknown): boolean {
  const normalized = normalizeClientReferralCode(raw);
  return Boolean(normalized) && REFERRAL_CODE_FORMAT_REGEX.test(normalized);
}

export function captureReferralCodeFromUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = normalizeClientReferralCode(params.get('ref'));
    if (fromUrl) {
      sessionStorage.setItem(REFERRAL_CODE_STORAGE_KEY, fromUrl);
      return fromUrl;
    }
    return normalizeClientReferralCode(sessionStorage.getItem(REFERRAL_CODE_STORAGE_KEY));
  } catch {
    return '';
  }
}

export function getStoredReferralCode(): string {
  if (typeof window === 'undefined') return '';
  try {
    return normalizeClientReferralCode(sessionStorage.getItem(REFERRAL_CODE_STORAGE_KEY));
  } catch {
    return '';
  }
}

export function setStoredReferralCode(code: string): void {
  if (typeof window === 'undefined') return;
  try {
    const normalized = normalizeClientReferralCode(code);
    if (normalized) {
      sessionStorage.setItem(REFERRAL_CODE_STORAGE_KEY, normalized);
    } else {
      sessionStorage.removeItem(REFERRAL_CODE_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function clearStoredReferralCode(): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(REFERRAL_CODE_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}
