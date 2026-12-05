import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';
import {
  getCleanRazorpayKeys,
  getCleanServiceRoleKey,
  timingSafeMatch,
} from './_security.js';

const SUPABASE_A_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;

export function getSupabaseAClient() {
  const serviceKey =
    getCleanServiceRoleKey(process.env.SUPABASE_SERVICE_ROLE_KEY) ||
    getCleanServiceRoleKey(process.env.SUPABASE_SERVICE_KEY) ||
    getCleanServiceRoleKey(process.env.SERVICE_ROLE_KEY);
  if (!SUPABASE_A_URL || !serviceKey) return null;
  return createClient(SUPABASE_A_URL, serviceKey);
}

export function getSupabaseBClient() {
  const urlB = String(process.env.SUPABASE_B_URL || '').trim();
  const keyB = getCleanServiceRoleKey(process.env.SUPABASE_B_SERVICE_ROLE_KEY);
  if (!urlB || !keyB) return null;
  return createClient(urlB, keyB);
}

export function isAccountBConfigured() {
  const keyIdB = String(process.env.RAZORPAY_B_KEY_ID || '').trim();
  const keySecretB = String(process.env.RAZORPAY_B_KEY_SECRET || '').trim();
  return Boolean(keyIdB && keySecretB);
}

/**
 * Returns Razorpay credentials for Account 'A' or Account 'B'.
 */
export function getAccountCredentials(account = 'A') {
  if (account === 'B' && isAccountBConfigured()) {
    return {
      account: 'B',
      keyId: String(process.env.RAZORPAY_B_KEY_ID || '').trim(),
      keySecret: String(process.env.RAZORPAY_B_KEY_SECRET || '').trim(),
      webhookSecret: String(process.env.RAZORPAY_B_WEBHOOK_SECRET || '').trim(),
      error: null,
    };
  }

  const { keyId, keySecret, error } = getCleanRazorpayKeys();
  return {
    account: 'A',
    keyId,
    keySecret,
    webhookSecret: String(process.env.RAZORPAY_WEBHOOK_SECRET || process.env.WEBHOOK_SECRET || '').trim(),
    error,
  };
}

/**
 * Atomically allocates the next 3:1 rotation slot (1,2,3 -> A, 4 -> B, ...).
 * Falls back to Account A if Account B credentials are not configured.
 */
export async function isAccountBEnabled(dbA) {
  if (!dbA) return false;
  try {
    const { data, error } = await dbA
      .from('payment_rotation_counter')
      .select('account_b_enabled')
      .eq('id', 1)
      .maybeSingle();
    if (error || !data) return false;
    return data.account_b_enabled === true;
  } catch (_) {
    return false;
  }
}

export async function allocateRotationAccount(dbA) {
  if (!isAccountBConfigured()) {
    return { account: 'A', rotationIndex: null };
  }

  const enabled = await isAccountBEnabled(dbA);
  if (!enabled) {
    return { account: 'A', rotationIndex: null };
  }

  if (!dbA) {
    throw new Error('Rotation allocation failed: primary database client unavailable.');
  }

  const { data, error } = await dbA.rpc('next_razorpay_rotation_slot');
  if (error) {
    console.error('[razorpayRotation] RPC next_razorpay_rotation_slot error:', error.message);
    throw new Error('Rotation allocation failed: could not allocate payment account.');
  }

  if (Array.isArray(data) && data.length > 0) {
    const row = data[0];
    const assigned = row.assigned_account === 'B' ? 'B' : 'A';
    return { account: assigned, rotationIndex: Number(row.rotation_index) || null };
  }
  if (data && typeof data === 'object' && data.assigned_account) {
    const assigned = data.assigned_account === 'B' ? 'B' : 'A';
    return { account: assigned, rotationIndex: Number(data.rotation_index) || null };
  }

  throw new Error('Rotation allocation failed: invalid RPC response.');
}

/**
 * Permanently associates a Razorpay order_id with its assigned account ('A' | 'B').
 */
export async function recordOrderAccountMapping(dbA, {
  orderId,
  account,
  rotationIndex = null,
  orderType = 'general',
  amountInr = 0,
  userId = null,
  status = 'CREATED',
}) {
  if (!dbA || !orderId) {
    return { ok: false, error: 'Database client or orderId missing' };
  }
  try {
    const { error } = await dbA.from('razorpay_order_accounts').upsert({
      razorpay_order_id: orderId,
      account: account === 'B' ? 'B' : 'A',
      rotation_index: rotationIndex,
      order_type: orderType,
      amount_inr: Number(amountInr) || 0,
      user_id: userId || null,
      status,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'razorpay_order_id' });
    if (error) {
      console.error('[razorpayRotation] recordOrderAccountMapping DB error:', error.message);
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    console.error('[razorpayRotation] recordOrderAccountMapping exception:', err?.message);
    return { ok: false, error: err?.message || 'Unknown error' };
  }
}

/**
 * Looks up which Razorpay account ('A' | 'B') owns a given razorpay_order_id.
 * Defaults to 'A' for legacy orders created before rotation was enabled.
 */
export async function resolveOrderAccount(dbA, orderId) {
  if (!dbA || !orderId) return 'A';
  try {
    const { data, error } = await dbA
      .from('razorpay_order_accounts')
      .select('account')
      .eq('razorpay_order_id', orderId)
      .maybeSingle();

    if (!error && data?.account === 'B') {
      return 'B';
    }
  } catch (err) {
    console.warn('[razorpayRotation] resolveOrderAccount notice:', err?.message);
  }
  return 'A';
}

/**
 * Updates order status in razorpay_order_accounts without changing the assigned account.
 */
export async function updateOrderAccountStatus(dbA, orderId, status) {
  if (!dbA || !orderId || !status) return;
  try {
    await dbA
      .from('razorpay_order_accounts')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('razorpay_order_id', orderId);
  } catch (err) {
    console.warn('[razorpayRotation] updateOrderAccountStatus notice:', err?.message);
  }
}

/**
 * Records or updates an Account B transaction in Supabase Database B.
 */
export async function recordAccountBPayment({
  orderId,
  paymentId = null,
  userId = null,
  orderType = 'general',
  customerName = null,
  customerEmail = null,
  customerPhone = null,
  amountInr = 0,
  paymentStatus = 'PAID',
  metadata = {},
}) {
  const dbB = getSupabaseBClient();
  if (!dbB || !orderId) return { stored: false, reason: 'Supabase B not configured' };

  try {
    if (paymentStatus === 'FAILED') {
      const { data: updated } = await dbB
        .from('account_b_payments')
        .update({
          razorpay_payment_id: paymentId || null,
          payment_status: 'FAILED',
          metadata,
          updated_at: new Date().toISOString(),
        })
        .eq('razorpay_order_id', orderId)
        .neq('payment_status', 'PAID')
        .select('id')
        .maybeSingle();

      if (updated) return { stored: true };

      const { data: existing } = await dbB
        .from('account_b_payments')
        .select('payment_status')
        .eq('razorpay_order_id', orderId)
        .maybeSingle();
      if (existing?.payment_status === 'PAID') {
        return { stored: true, skippedOverwrite: true };
      }
    }

    const { error } = await dbB.from('account_b_payments').upsert({
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId || null,
      user_id: userId || null,
      order_type: orderType,
      customer_name: customerName,
      customer_email: customerEmail,
      customer_phone: customerPhone,
      amount_inr: Number(amountInr) || 0,
      currency: 'INR',
      payment_status: paymentStatus,
      metadata,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'razorpay_order_id' });

    if (error) {
      console.warn('[razorpayRotation] Supabase B upsert error:', error.message);
      return { stored: false, error: error.message };
    }
    return { stored: true };
  } catch (err) {
    console.warn('[razorpayRotation] Supabase B exception:', err?.message);
    return { stored: false, error: err?.message };
  }
}

/**
 * Verifies a Razorpay webhook signature against Account A and Account B webhook secrets.
 * Returns { valid: true, account: 'A' | 'B' } or { valid: false, account: null }.
 */
export function verifyWebhookSignatureAnyAccount(rawBody, signature) {
  if (!signature) return { valid: false, account: null };

  const secretA = String(process.env.RAZORPAY_WEBHOOK_SECRET || process.env.WEBHOOK_SECRET || '').trim();
  if (secretA) {
    const expectedA = crypto.createHmac('sha256', secretA).update(rawBody).digest('hex');
    if (timingSafeMatch(expectedA, signature)) {
      return { valid: true, account: 'A' };
    }
  }

  const secretB = String(process.env.RAZORPAY_B_WEBHOOK_SECRET || '').trim();
  if (secretB) {
    const expectedB = crypto.createHmac('sha256', secretB).update(rawBody).digest('hex');
    if (timingSafeMatch(expectedB, signature)) {
      return { valid: true, account: 'B' };
    }
  }

  return { valid: false, account: null };
}
