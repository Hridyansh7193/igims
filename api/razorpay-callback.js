import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';
import {
  timingSafeMatch,
  isPaymentsEnabled,
  getCleanServiceRoleKey,
  assertSafeDatabaseMutation,
} from './_security.js';
import {
  resolveOrderAccount,
  getAccountCredentials,
  getSupabaseBClient,
  updateOrderAccountStatus,
  recordAccountBPayment,
} from './_razorpayRotation.js';
import { finalizeEventPayment } from './_finalizeEventPayment.js';
import { finalizeBasicRegistration } from './_finalizeBasicRegistration.js';
import { finalizeAccommodationBooking } from './_finalizeAccommodation.js';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;

export default async function handler(req, res) {
  if (req.method !== 'POST' && req.method !== 'GET') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const appUrl = (process.env.APP_URL || '').replace(/\/$/, '');
  const redirectWith = (path) => {
    const target = appUrl ? `${appUrl}${path}` : path;
    res.writeHead(302, { Location: target });
    return res.end();
  };

  if (!isPaymentsEnabled()) {
    return redirectWith('/?payment_status=disabled');
  }

  // Payment Links callback (GET)
  if (req.method === 'GET') {
    const q = req.query || {};
    const linkId = String(q.razorpay_payment_link_id || '').trim();
    const refId = String(q.razorpay_payment_link_reference_id || '').trim();
    const linkStatus = String(q.razorpay_payment_link_status || '').trim();
    const paymentId = String(q.razorpay_payment_id || '').trim();
    const sig = String(q.razorpay_signature || '').trim();

    if (!linkId || !refId || !linkStatus || !paymentId || !sig || linkStatus !== 'paid') {
      return redirectWith('/?payment_status=cancelled');
    }

    assertSafeDatabaseMutation(SUPABASE_URL);
    const serviceKey =
      getCleanServiceRoleKey(process.env.SUPABASE_SERVICE_ROLE_KEY) ||
      getCleanServiceRoleKey(process.env.SUPABASE_SERVICE_KEY) ||
      getCleanServiceRoleKey(process.env.SERVICE_ROLE_KEY);
    if (!SUPABASE_URL || !serviceKey) return redirectWith('/?payment_status=error');

    const db = createClient(SUPABASE_URL, serviceKey);
    const { keyId, keySecret, error: keyError } = getAccountCredentials('B');
    if (keyError || !keyId || !keySecret) return redirectWith('/?payment_status=error');

    const expected = crypto
      .createHmac('sha256', keySecret)
      .update(`${linkId}|${refId}|${linkStatus}|${paymentId}`)
      .digest('hex');
    if (!timingSafeMatch(expected, sig)) {
      return redirectWith('/?payment_status=invalid_signature');
    }

    const authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;
    try {
      const [linkRes, payRes] = await Promise.all([
        fetch(`https://api.razorpay.com/v1/payment_links/${encodeURIComponent(linkId)}`, { headers: { Authorization: authHeader } }),
        fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, { headers: { Authorization: authHeader } }),
      ]);
      if (!linkRes.ok || !payRes.ok) return redirectWith('/?payment_status=verification_failed');
      const link = await linkRes.json();
      const payment = await payRes.json();

      if (
        link.status !== 'paid' ||
        link.currency !== 'INR' ||
        payment.currency !== 'INR' ||
        payment.status !== 'captured' ||
        payment.amount !== link.amount ||
        link.amount_paid !== link.amount
      ) {
        return redirectWith('/?payment_status=not_captured');
      }

      const dbB = getSupabaseBClient();
      if (!dbB) return redirectWith('/?payment_status=error');

      const { data: mappedOrder } = await dbB
        .from('account_b_payments')
        .select('amount_inr')
        .eq('razorpay_order_id', linkId)
        .maybeSingle();
      if (mappedOrder?.amount_inr != null && Math.round(Number(link.amount) / 100) !== Math.round(Number(mappedOrder.amount_inr))) {
        return redirectWith('/?payment_status=amount_mismatch');
      }

      await recordAccountBPayment({
        orderId: linkId,
        paymentId,
        userId: link?.notes?.user_id || null,
        orderType: String(link?.notes?.type || 'general').toLowerCase(),
        customerEmail: payment?.email || link?.customer?.email || link?.notes?.email || null,
        customerPhone: payment?.contact || link?.customer?.contact || null,
        amountInr: Math.round(Number(link.amount) / 100),
        paymentStatus: 'PAID',
        metadata: { verified_via: 'payment_link_callback', reference_id: refId },
      });

      const orderLike = { id: linkId, amount: link.amount, amount_paid: link.amount_paid, status: 'paid', notes: link.notes || {} };
      const orderType = String(link?.notes?.type || '').toLowerCase();
      if (orderType === 'event') {
        await finalizeEventPayment(dbB, orderLike, paymentId);
        return redirectWith(`/events?payment_status=success&order_id=${encodeURIComponent(linkId)}`);
      }
      if (orderType === 'accommodation') {
        await finalizeAccommodationBooking(db, { payment, order: orderLike });
        return redirectWith(`/accommodation?payment_status=success&order_id=${encodeURIComponent(linkId)}`);
      }
      await finalizeBasicRegistration(dbB, { payment, order: orderLike, sendEmail: true });
      return redirectWith(`/dashboard?payment_status=success&order_id=${encodeURIComponent(linkId)}`);
    } catch (err) {
      console.error('[razorpay-callback] Payment Link error:', err);
      return redirectWith('/?payment_status=error');
    }
  }

  const body = req.body || {};
  const razorpay_payment_id = String(body.razorpay_payment_id || '').trim();
  const razorpay_order_id = String(body.razorpay_order_id || '').trim();
  const razorpay_signature = String(body.razorpay_signature || '').trim();

  // Never issue tickets on failed/cancelled callbacks
  if (body.error || !razorpay_payment_id || !razorpay_order_id || !razorpay_signature) {
    return redirectWith('/?payment_status=cancelled');
  }

  assertSafeDatabaseMutation(SUPABASE_URL);
  const serviceKey =
    getCleanServiceRoleKey(process.env.SUPABASE_SERVICE_ROLE_KEY) ||
    getCleanServiceRoleKey(process.env.SUPABASE_SERVICE_KEY) ||
    getCleanServiceRoleKey(process.env.SERVICE_ROLE_KEY);

  if (!SUPABASE_URL || !serviceKey) {
    return redirectWith('/?payment_status=error');
  }

  const db = createClient(SUPABASE_URL, serviceKey);
  const assignedAccount = await resolveOrderAccount(db, razorpay_order_id);
  const { keyId, keySecret, error: keyError } = getAccountCredentials(assignedAccount);

  if (keyError || !keyId || !keySecret) {
    return redirectWith('/?payment_status=error');
  }

  // Verify HMAC-SHA256 signature using the assigned account's keySecret
  const expected = crypto
    .createHmac('sha256', keySecret)
    .update(`${razorpay_order_id}|${razorpay_payment_id}`)
    .digest('hex');

  if (!timingSafeMatch(expected, razorpay_signature)) {
    return redirectWith('/?payment_status=invalid_signature');
  }

  const authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;

  try {
    const orderRes = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(razorpay_order_id)}`, {
      headers: { Authorization: authHeader },
    });
    if (!orderRes.ok) {
      return redirectWith('/?payment_status=verification_failed');
    }
    const order = await orderRes.json();

    const payRes = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(razorpay_payment_id)}`, {
      headers: { Authorization: authHeader },
    });
    const payment = payRes.ok ? await payRes.json() : null;

    if (
      !payment ||
      payment.order_id !== razorpay_order_id ||
      order.currency !== 'INR' ||
      payment.currency !== 'INR' ||
      payment.amount !== order.amount ||
      order.status !== 'paid' ||
      order.amount_paid !== order.amount ||
      payment.status !== 'captured'
    ) {
      return redirectWith('/?payment_status=not_captured');
    }

    const { data: mappedOrder } = await db
      .from('razorpay_order_accounts')
      .select('amount_inr')
      .eq('razorpay_order_id', razorpay_order_id)
      .maybeSingle();

    if (
      mappedOrder?.amount_inr != null &&
      Math.round(Number(order.amount) / 100) !== Math.round(Number(mappedOrder.amount_inr))
    ) {
      return redirectWith('/?payment_status=amount_mismatch');
    }

    await updateOrderAccountStatus(db, razorpay_order_id, 'PAID');
    if (assignedAccount === 'B') {
      await recordAccountBPayment({
        orderId: razorpay_order_id,
        paymentId: razorpay_payment_id,
        userId: order?.notes?.user_id || null,
        orderType: String(order?.notes?.type || 'general').toLowerCase(),
        customerEmail: payment?.email || order?.notes?.email || null,
        customerPhone: payment?.contact || null,
        amountInr: Math.round((Number(order.amount) || 0) / 100),
        paymentStatus: 'PAID',
        metadata: { verified_via: 'hosted_callback' },
      });
    }

    const orderType = String(order?.notes?.type || '').toLowerCase();
    if (orderType === 'event') {
      await finalizeEventPayment(db, order, razorpay_payment_id);
      return redirectWith(`/events?payment_status=success&order_id=${encodeURIComponent(razorpay_order_id)}`);
    }

    if (orderType === 'accommodation') {
      await finalizeAccommodationBooking(db, { payment, order });
      return redirectWith(`/accommodation?payment_status=success&order_id=${encodeURIComponent(razorpay_order_id)}`);
    }

    await finalizeBasicRegistration(db, {
      payment: payment || {
        id: razorpay_payment_id,
        order_id: razorpay_order_id,
        amount: order.amount,
        email: order?.notes?.email || '',
        status: 'captured',
      },
      order,
      sendEmail: true,
    });

    return redirectWith(`/dashboard?payment_status=success&order_id=${encodeURIComponent(razorpay_order_id)}`);
  } catch (err) {
    console.error('[razorpay-callback] error:', err);
    return redirectWith('/?payment_status=error');
  }
}
