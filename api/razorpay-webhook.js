import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';
import {
  timingSafeMatch,
  isPaymentsEnabled,
  getCleanRazorpayKeys,
  getCleanServiceRoleKey,
  assertSafeDatabaseMutation,
} from './_security.js';
import { finalizeEventPayment } from './_finalizeEventPayment.js';
import { finalizeBasicRegistration } from './_finalizeBasicRegistration.js';
import { finalizeAccommodationBooking, isAccommodationOrderOrPayment } from './_finalizeAccommodation.js';
import {
  verifyWebhookSignatureAnyAccount,
  getAccountCredentials,
  resolveOrderAccount,
  updateOrderAccountStatus,
  recordAccountBPayment,
  getSupabaseBClient,
} from './_razorpayRotation.js';

// Razorpay signs the RAW body, so Vercel's body parser must be off.
export const config = { api: { bodyParser: false } };

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;

async function readRaw(req) {
  const chunks = [];
  for await (const c of req) chunks.push(typeof c === 'string' ? Buffer.from(c) : c);
  return Buffer.concat(chunks);
}

/**
 * POST /api/razorpay-webhook   (set this URL in Razorpay Dashboard -> Webhooks)
 * Events: payment.captured, order.paid       Secret: RAZORPAY_WEBHOOK_SECRET
 *
 * Safety net: if the user paid (Event OR Basic Registration) and closed/reloaded
 * the browser before the app could verify, this marks the DB rows PAID, issues
 * BR QR passes, and emails the attendee automatically.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  if (!isPaymentsEnabled()) {
    return res.status(200).json({ ignored: true, reason: 'Payments disabled on this deployment.' });
  }

  assertSafeDatabaseMutation(SUPABASE_URL);

  const serviceKey =
    getCleanServiceRoleKey(process.env.SUPABASE_SERVICE_ROLE_KEY) ||
    getCleanServiceRoleKey(process.env.SUPABASE_SERVICE_KEY) ||
    getCleanServiceRoleKey(process.env.SERVICE_ROLE_KEY);

  if (!serviceKey || !SUPABASE_URL) {
    console.error('[razorpay-webhook] missing Supabase environment variables');
    return res.status(500).json({ error: 'Webhook service is not configured' });
  }

  const raw = await readRaw(req);
  const signature = String(req.headers['x-razorpay-signature'] || '');
  const { valid: sigValid, account: webhookAccount } = verifyWebhookSignatureAnyAccount(raw, signature);
  if (!sigValid) return res.status(400).json({ error: 'Bad signature' });

  const { keyId, keySecret, error: keyError } = getAccountCredentials(webhookAccount);
  if (keyError || !keyId || !keySecret) {
    console.error('[razorpay-webhook] missing Razorpay credentials for account', webhookAccount, keyError || '');
    return res.status(500).json({ error: keyError || 'Webhook Razorpay credentials not configured' });
  }

  let evt;
  try { evt = JSON.parse(raw.toString('utf8')); } catch { return res.status(400).json({ error: 'Bad JSON' }); }

  if (
    evt.event !== 'payment.captured' &&
    evt.event !== 'order.paid' &&
    evt.event !== 'payment.failed' &&
    evt.event !== 'payment_link.paid' &&
    evt.event !== 'payment_link.expired' &&
    evt.event !== 'payment_link.cancelled'
  ) {
    return res.status(200).json({ ignored: true });
  }

  if (evt.event === 'payment_link.expired' || evt.event === 'payment_link.cancelled') {
    const plId = evt.payload?.payment_link?.entity?.id;
    if (plId && webhookAccount === 'B') {
      await recordAccountBPayment({ orderId: plId, paymentStatus: 'FAILED', metadata: { verified_via: 'webhook', event: evt.event } });
    }
    return res.status(200).json({ ok: true, mode: 'payment_link_closed' });
  }

  if (evt.event === 'payment_link.paid') {
    const pl = evt.payload?.payment_link?.entity;
    const plPayment = evt.payload?.payment?.entity;
    if (!pl?.id || !plPayment?.id || pl.status !== 'paid' || pl.currency !== 'INR' || pl.amount_paid !== pl.amount) {
      return res.status(200).json({ ignored: true });
    }
    const targetDb = webhookAccount === 'B' ? getSupabaseBClient() : createClient(SUPABASE_URL, serviceKey);
    if (!targetDb) {
      return res.status(500).json({ error: 'Retry' });
    }
    if (webhookAccount === 'B') {
      await recordAccountBPayment({
        orderId: pl.id,
        paymentId: plPayment.id,
        userId: pl?.notes?.user_id || null,
        orderType: String(pl?.notes?.type || 'general').toLowerCase(),
        customerEmail: plPayment?.email || pl?.customer?.email || null,
        amountInr: Math.round(Number(pl.amount) / 100),
        paymentStatus: 'PAID',
        metadata: { verified_via: 'webhook', event: 'payment_link.paid' },
      });
    } else {
      await updateOrderAccountStatus(targetDb, pl.id, 'PAID');
    }
    const orderLike = { id: pl.id, amount: pl.amount, amount_paid: pl.amount_paid, status: 'paid', notes: pl.notes || {} };
    try {
      const plType = String(pl?.notes?.type || '').toLowerCase();
      if (plType === 'event') {
        await finalizeEventPayment(targetDb, orderLike, plPayment.id);
        return res.status(200).json({ ok: true, mode: 'event' });
      }
      if (isAccommodationOrderOrPayment(plPayment, orderLike)) {
        const dbA = createClient(SUPABASE_URL, serviceKey);
        const accRes = await finalizeAccommodationBooking(dbA, { payment: plPayment, order: orderLike });
        return res.status(200).json({ ok: true, mode: 'accommodation', alreadyRecorded: accRes.alreadyRecorded, bookingId: accRes.booking?.booking_id || null });
      }
      await finalizeBasicRegistration(targetDb, { payment: plPayment, order: orderLike, sendEmail: true });
      return res.status(200).json({ ok: true, mode: 'basic_registration' });
    } catch (err) {
      console.error('[razorpay-webhook] payment_link.paid error:', err);
      return res.status(500).json({ error: 'Retry' });
    }
  }

  const paymentEntity = evt.payload?.payment?.entity;
  const orderEntity = evt.payload?.order?.entity;
  const paymentId = paymentEntity?.id;
  const orderId = paymentEntity?.order_id || orderEntity?.id || null;

  if (!paymentId) return res.status(200).json({ ignored: true });

  const authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;
  const db = createClient(SUPABASE_URL, serviceKey);

    if (orderId) {
      const mappedAccount = await resolveOrderAccount(db, orderId);
      if (mappedAccount !== webhookAccount) {
        console.warn(`[razorpay-webhook] account mismatch for ${orderId}: mapped=${mappedAccount}, webhook=${webhookAccount}`);
        return res.status(400).json({ error: 'Order account mismatch' });
      }
    }

    if (evt.event === 'payment.failed') {
      if (orderId) {
        await db
          .from('razorpay_order_accounts')
          .update({ status: 'FAILED', updated_at: new Date().toISOString() })
          .eq('razorpay_order_id', orderId)
          .neq('status', 'PAID');

        if (webhookAccount === 'B') {
          await recordAccountBPayment({
            orderId,
            paymentId,
            userId: paymentEntity?.notes?.user_id || null,
            orderType: String(paymentEntity?.notes?.type || 'general').toLowerCase(),
            customerEmail: paymentEntity?.email || null,
            amountInr: Math.round((Number(paymentEntity?.amount) || 0) / 100),
            paymentStatus: 'FAILED',
            metadata: { verified_via: 'webhook', event: 'payment.failed' },
          });
        }
      }
      return res.status(200).json({ ok: true, mode: 'payment_failed_recorded' });
    }

  try {
    // Re-fetch authoritative payment & order directly from Razorpay API
    let order = null;
    if (orderId) {
      const r = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(orderId)}`, {
        headers: { Authorization: authHeader },
      });
      if (!r.ok) throw new Error('order lookup failed');
      order = await r.json();
    }

    let payment = paymentEntity;
    const rp = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
      headers: { Authorization: authHeader },
    });
    if (rp.ok) {
      payment = await rp.json();
    } else if (!order) {
      throw new Error('payment lookup failed');
    }

    const orderType = String(order?.notes?.type || payment?.notes?.type || '').toLowerCase();
    const descLower = String(payment?.description || order?.notes?.description || '').toLowerCase();

    // 1. Event registration order
    if (orderType === 'event') {
      if (!order || order.status !== 'paid' || order.amount_paid !== order.amount) {
        return res.status(200).json({ ignored: true });
      }
      await updateOrderAccountStatus(db, orderId, 'PAID');
      if (webhookAccount === 'B') {
        await recordAccountBPayment({
          orderId,
          paymentId,
          userId: order?.notes?.user_id || null,
          orderType: 'event',
          customerEmail: payment?.email || null,
          amountInr: Math.round((Number(order.amount) || 0) / 100),
          paymentStatus: 'PAID',
          metadata: { verified_via: 'webhook', event: evt.event },
        });
      }
      await finalizeEventPayment(db, order, paymentId);
      return res.status(200).json({ ok: true, mode: 'event' });
    }

    // 2. Accommodation bookings — always record idempotently in DB A
    if (isAccommodationOrderOrPayment(payment, order)) {
      if (payment?.status !== 'captured' && order?.status !== 'paid') {
        return res.status(200).json({ ignored: true, reason: 'accommodation payment not captured' });
      }
      if (orderId) {
        await updateOrderAccountStatus(db, orderId, 'PAID');
      }
      if (webhookAccount === 'B' && orderId) {
        await recordAccountBPayment({
          orderId,
          paymentId,
          userId: order?.notes?.user_id || payment?.notes?.user_id || null,
          orderType: 'accommodation',
          customerEmail: payment?.email || order?.notes?.email || null,
          customerPhone: payment?.contact || null,
          amountInr: Math.round((Number(payment?.amount || order?.amount) || 0) / 100),
          paymentStatus: 'PAID',
          metadata: { verified_via: 'webhook', event: evt.event },
        });
      }
      const accRes = await finalizeAccommodationBooking(db, { payment, order });
      return res.status(200).json({
        ok: true,
        mode: 'accommodation',
        alreadyRecorded: accRes.alreadyRecorded,
        bookingId: accRes.booking?.booking_id || null,
      });
    }

    // 3. Basic Registration (explicit type='basic_registration' OR payment links / fallback BR orders)
    if (payment?.status !== 'captured' && order?.status !== 'paid') {
      return res.status(200).json({ ignored: true, reason: 'payment not captured' });
    }

    if (orderId) {
      await updateOrderAccountStatus(db, orderId, 'PAID');
    }
    if (webhookAccount === 'B' && orderId) {
      await recordAccountBPayment({
        orderId,
        paymentId,
        userId: order?.notes?.user_id || payment?.notes?.user_id || null,
        orderType: 'basic_registration',
        customerEmail: payment?.email || order?.notes?.email || null,
        customerPhone: payment?.contact || null,
        amountInr: Math.round((Number(payment?.amount || order?.amount) || 0) / 100),
        paymentStatus: 'PAID',
        metadata: { verified_via: 'webhook', event: evt.event },
      });
    }

    if (String(order?.notes?.source || '').toLowerCase() === 'booking_portal') {
      return res.status(200).json({ ok: true, skipped: 'booking_portal_handled' });
    }

    const brResult = await finalizeBasicRegistration(db, {
      payment,
      order,
      sendEmail: true,
    });

    return res.status(200).json({
      ok: true,
      mode: 'basic_registration',
      alreadyRecorded: brResult.alreadyRecorded,
      ticketsIssued: brResult.tickets?.length || 0,
      emailsSent: brResult.emailsSent,
    });
  } catch (err) {
    console.error('[razorpay-webhook] error:', err);
    return res.status(500).json({ error: 'Retry' }); // Razorpay retries on non-2xx
  }
}
