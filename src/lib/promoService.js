import { supabase } from './supabaseClient';

const API_BASE_URL = typeof window !== 'undefined' ? window.location.origin : '';
const ADMIN_STORAGE_KEY = 'crx_admin_session';
const LEGACY_LOCAL_PROMO_KEY = 'crx_custom_promo_codes';

function clearLegacyLocalPromoCodes() {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(LEGACY_LOCAL_PROMO_KEY);
  } catch (_) {}
}

async function parseApiJson(res) {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const text = await res.text();
  if (!text) return {};
  if (!contentType.includes('application/json') && text.trim().startsWith('<')) {
    return { __nonJson: true };
  }
  try {
    return JSON.parse(text);
  } catch (_) {
    return { __nonJson: true };
  }
}

function createAuthError(message) {
  const err = new Error(message || 'Admin session expired. Please sign in again.');
  err.isUnauthorized = true;
  return err;
}

/**
 * Legacy helper kept for compatibility; custom promo codes are stored in Supabase only.
 */
export function getLocalPromoCodes() {
  return [];
}

export function saveLocalPromoCodes() {
  clearLegacyLocalPromoCodes();
}

/**
 * Log into Admin Portal (server-authenticated only)
 */
export async function adminLogin(username, password) {
  try {
    const res = await fetch(`${API_BASE_URL}/api/admin-promo-codes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'login', username, password }),
    });

    const data = await parseApiJson(res);
    if (data.__nonJson) {
      return {
        success: false,
        message: 'Admin API (/api/admin-promo-codes) is unavailable here. Use Vercel or `vercel dev` to run API routes.',
      };
    }

    if (res.ok && data.success && data.token) {
      clearLegacyLocalPromoCodes();
      const session = {
        token: data.token,
        username: data.username || username,
        timestamp: Date.now(),
      };
      sessionStorage.setItem(ADMIN_STORAGE_KEY, JSON.stringify(session));
      return { success: true, session };
    }
    return { success: false, message: data.message || data.error || 'Invalid admin username or password.' };
  } catch (err) {
    console.warn('[promoService] API login error:', err);
    return { success: false, message: 'Could not connect to authentication service. Check network.' };
  }
}

/**
 * Sign out of Admin Portal
 */
export function adminLogout() {
  if (typeof window !== 'undefined') {
    sessionStorage.removeItem(ADMIN_STORAGE_KEY);
  }
}

/**
 * Retrieve active Admin Session
 */
export function getAdminSession() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(ADMIN_STORAGE_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw);
    // Check 24 hour expiry
    if (!session?.token || Date.now() - (session.timestamp || 0) > 24 * 60 * 60 * 1000) {
      sessionStorage.removeItem(ADMIN_STORAGE_KEY);
      return null;
    }
    return session;
  } catch (_) {
    return null;
  }
}

/**
 * Fetch all promo codes and server write-readiness metadata for the Admin Portal
 */
export async function fetchAdminPromoCodes() {
  clearLegacyLocalPromoCodes();
  const session = getAdminSession();
  const token = session?.token || '';
  if (!token) {
    adminLogout();
    throw createAuthError('Admin session expired. Please sign in again.');
  }

  const res = await fetch(`${API_BASE_URL}/api/admin-promo-codes`, {
    headers: {
      'x-admin-token': token,
    },
  });

  const data = await parseApiJson(res);
  if (data.__nonJson) {
    throw new Error('Admin API (/api/admin-promo-codes) is unavailable in this environment.');
  }

  if (res.status === 401) {
    adminLogout();
    throw createAuthError(data.error || data.message || 'Admin session expired. Please sign in again.');
  }

  if (!res.ok || !Array.isArray(data.promoCodes)) {
    throw new Error(data.error || data.message || 'Could not load promo codes from server.');
  }

  return {
    promoCodes: data.promoCodes,
    writeConfigured: data.writeConfigured !== false,
  };
}

/**
 * Fetch all promo codes (for Admin Portal view)
 */
export async function fetchAllPromoCodes() {
  const { promoCodes } = await fetchAdminPromoCodes();
  return promoCodes;
}

/**
 * Add a new promo code (persisted in Supabase via authenticated API)
 */
export async function createPromoCode({ code, discountPercent, description = '', maxUses = null }) {
  const session = getAdminSession();
  const token = session?.token || '';
  if (!token) {
    adminLogout();
    throw createAuthError('Admin session expired. Please sign in again.');
  }

  const cleanCode = String(code || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').toUpperCase();
  const percent = parseFloat(discountPercent);
  const parsedMaxUses =
    maxUses !== null && maxUses !== undefined && String(maxUses).trim() !== ''
      ? parseInt(maxUses, 10)
      : null;

  if (!cleanCode || cleanCode.length < 2 || cleanCode.length > 30) {
    throw new Error('Promo code must be 2–30 alphanumeric characters (letters, numbers, _ or -).');
  }
  if (isNaN(percent) || percent <= 0 || percent > 100) {
    throw new Error('Discount percentage must be between 0.01% and 100%.');
  }
  if (parsedMaxUses !== null && (isNaN(parsedMaxUses) || parsedMaxUses <= 0)) {
    throw new Error('Max uses must be a positive whole number if specified.');
  }

  const res = await fetch(`${API_BASE_URL}/api/admin-promo-codes`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-admin-token': token,
    },
    body: JSON.stringify({
      action: 'create',
      code: cleanCode,
      discount_percent: percent,
      description: String(description || '').trim(),
      max_uses: parsedMaxUses,
    }),
  });

  const data = await parseApiJson(res);
  if (data.__nonJson) {
    throw new Error('Admin API (/api/admin-promo-codes) is unavailable in this environment.');
  }
  if (res.status === 401) {
    adminLogout();
    throw createAuthError(data.error || data.message);
  }
  if (!res.ok || !data.success || !data.promoCode) {
    throw new Error(data.error || data.message || 'Failed to create promo code.');
  }

  clearLegacyLocalPromoCodes();
  return data.promoCode;
}

/**
 * Delete a promo code permanently from Supabase
 */
export async function deletePromoCode(id) {
  const session = getAdminSession();
  const token = session?.token || '';
  if (!token) {
    adminLogout();
    throw createAuthError('Admin session expired. Please sign in again.');
  }

  const res = await fetch(`${API_BASE_URL}/api/admin-promo-codes`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-admin-token': token,
    },
    body: JSON.stringify({ action: 'delete', id }),
  });

  const data = await parseApiJson(res);
  if (data.__nonJson) {
    throw new Error('Admin API (/api/admin-promo-codes) is unavailable in this environment.');
  }
  if (res.status === 401) {
    adminLogout();
    throw createAuthError(data.error || data.message);
  }
  if (!res.ok || !data.success) {
    throw new Error(data.error || data.message || 'Failed to delete promo code.');
  }

  return true;
}

/**
 * Toggle active / inactive state of a promo code in Supabase
 */
export async function togglePromoCodeActive(id, isActive) {
  const session = getAdminSession();
  const token = session?.token || '';
  if (!token) {
    adminLogout();
    throw createAuthError('Admin session expired. Please sign in again.');
  }

  const res = await fetch(`${API_BASE_URL}/api/admin-promo-codes`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-admin-token': token,
    },
    body: JSON.stringify({ action: 'toggle', id, is_active: Boolean(isActive) }),
  });

  const data = await parseApiJson(res);
  if (data.__nonJson) {
    throw new Error('Admin API (/api/admin-promo-codes) is unavailable in this environment.');
  }
  if (res.status === 401) {
    adminLogout();
    throw createAuthError(data.error || data.message);
  }
  if (!res.ok || !data.success || !data.promoCode) {
    throw new Error(data.error || data.message || 'Failed to update promo code status.');
  }

  return data.promoCode;
}

/**
 * Validate a promo code during user checkout
 */
export async function validatePromoCodeOnline(inputCode, { payableMembers = 1, payableSubtotal = 2000 } = {}) {
  const safeSubtotal = Number(payableSubtotal) > 0 ? Number(payableSubtotal) : 2000;
  const cleanCode = String(inputCode || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').toUpperCase();
  if (!cleanCode) {
    return {
      valid: false,
      couponDiscount: 0,
      discountPerBR: 0,
      finalTotal: safeSubtotal,
      message: 'Please enter a coupon code.',
      promo: null,
    };
  }

  // 1. Authoritative API validation (checks Supabase promo_codes table via serverless backend)
  try {
    const res = await fetch(`${API_BASE_URL}/api/admin-promo-codes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'validate', code: cleanCode }),
    });

    const data = await parseApiJson(res);
    if (!data.__nonJson && res.status < 500) {
      if (res.ok && data.valid && data.promo) {
        const discountPercent = Number(data.promo.value) || 0;
        const discountPerBR = Math.round((2000 * discountPercent) / 100);
        const couponDiscount = Math.round((safeSubtotal * discountPercent) / 100);
        const finalTotal = Math.max(0, safeSubtotal - couponDiscount);

        return {
          valid: true,
          couponDiscount,
          discountPerBR,
          finalTotal,
          message: `${discountPercent}% discount applied! Saved ₹${couponDiscount.toLocaleString('en-IN')}`,
          promo: {
            code: data.promo.code || cleanCode,
            type: 'percent',
            value: discountPercent,
            label: `${discountPercent}% Off`,
            description: data.promo.description,
          },
        };
      }

      return {
        valid: false,
        couponDiscount: 0,
        discountPerBR: 0,
        finalTotal: safeSubtotal,
        message: data.message || 'Invalid or inactive promo code.',
        promo: null,
      };
    }
  } catch (err) {
    console.warn('[promoService] API validate failed, trying Supabase read-only check:', err);
  }

  // 2. Read-only Supabase fallback (only when serverless API is unreachable)
  try {
    const { data, error } = await supabase
      .from('promo_codes')
      .select('code, discount_percent, description, is_active, max_uses, times_used')
      .ilike('code', cleanCode)
      .eq('is_active', true)
      .maybeSingle();

    if (!error && data) {
      if (data.max_uses != null && Number(data.times_used || 0) >= Number(data.max_uses)) {
        return {
          valid: false,
          couponDiscount: 0,
          discountPerBR: 0,
          finalTotal: safeSubtotal,
          message: 'This coupon code has reached its maximum usage limit.',
          promo: null,
        };
      }

      const discountPercent = Number(data.discount_percent) || 0;
      const discountPerBR = Math.round((2000 * discountPercent) / 100);
      const couponDiscount = Math.round((safeSubtotal * discountPercent) / 100);
      const finalTotal = Math.max(0, safeSubtotal - couponDiscount);

      return {
        valid: true,
        couponDiscount,
        discountPerBR,
        finalTotal,
        message: `${discountPercent}% discount applied! Saved ₹${couponDiscount.toLocaleString('en-IN')}`,
        promo: {
          code: data.code,
          type: 'percent',
          value: discountPercent,
          label: `${discountPercent}% Off`,
          description: data.description,
        },
      };
    }
  } catch (err) {
    console.warn('[promoService] Supabase direct check exception:', err);
  }

  return {
    valid: false,
    couponDiscount: 0,
    discountPerBR: 0,
    finalTotal: safeSubtotal,
    message: 'Invalid or inactive promo code.',
    promo: null,
  };
}
