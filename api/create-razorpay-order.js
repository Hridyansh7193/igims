import { createClient } from '@supabase/supabase-js';
import {
  sanitizeAlphaNumDash,
  checkRateLimit,
  setSecureCorsHeaders,
  getCleanRazorpayKeys,
  isPaymentsEnabled,
  resolveSupabaseServerKey,
  verifyToken,
} from './_security.js';
import {
  getSupabaseAClient,
  allocateRotationAccount,
  getAccountCredentials,
  recordOrderAccountMapping,
  recordAccountBPayment,
  createAccountBPaymentLink,
} from './_razorpayRotation.js';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;

/**
 * Checks whether a user (by user_id or email) already holds an active PAID Basic Registration.
 * Prevents duplicate Razorpay charges when a Single or Group BR has already been booked.
 */
export async function hasExistingPaidBR(db, { userId, email }) {
  const cleanUid = String(userId || '').trim();
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!db || (!cleanUid && !cleanEmail)) return { exists: false };

  const checks = [];

  if (cleanUid) {
    checks.push(
      db.from('basic_registrations').select('id').eq('user_id', cleanUid).eq('payment_status', 'PAID').limit(1)
    );
    checks.push(
      db.from('participants').select('id').eq('user_id', cleanUid).eq('payment_status', 'PAID').limit(1)
    );
    checks.push(
      db.from('tickets').select('id, ticket_number').eq('user_id', cleanUid).eq('payment_status', 'PAID').neq('pass_type', 'EVENT_PASS').limit(1)
    );
  }

  if (cleanEmail) {
    checks.push(
      db.from('participants').select('id').ilike('email', cleanEmail).eq('payment_status', 'PAID').limit(1)
    );
    checks.push(
      db.from('tickets').select('id, ticket_number').ilike('attendee_email', cleanEmail).eq('payment_status', 'PAID').neq('pass_type', 'EVENT_PASS').limit(1)
    );
    checks.push(
      db.from('payment_reconciliations').select('id').ilike('lead_email', cleanEmail).eq('payment_status', 'PAID').gte('amount_paid', 700).limit(1)
    );
    checks.push(
      db.from('payment_reconciliations').select('id').contains('attendee_emails', [cleanEmail]).eq('payment_status', 'PAID').gte('amount_paid', 700).limit(1)
    );
  }

  const results = await Promise.allSettled(checks);
  for (const r of results) {
    if (r.status === 'fulfilled' && Array.isArray(r.value?.data) && r.value.data.length > 0) {
      return { exists: true, ticketNumber: r.value.data[0]?.ticket_number || null };
    }
  }
  return { exists: false };
}

export default async function handler(req, res) {
  setSecureCorsHeaders(req, res, 'POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const clientIp = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || 'unknown';
  const rate = checkRateLimit(clientIp, 'create_rzp_order', 20, 60000);
  if (!rate.allowed) {
    return res.status(429).json({ error: 'Too many order requests. Please wait a minute.' });
  }

  const { amount = 2000, currency = 'INR', receipt, notes } = req.body || {};

  // Strict amount validation (OWASP A04: Insecure Design & Price Tampering)
  const numAmount = Number(amount);
  if (!Number.isFinite(numAmount) || numAmount < 0 || numAmount > 100000) {
    return res.status(400).json({ error: 'Invalid order amount' });
  }

  // Currency validation
  if (currency !== 'INR') {
    return res.status(400).json({ error: 'Only INR currency is accepted' });
  }

  const safeReceipt = sanitizeAlphaNumDash(String(receipt || `rcpt_${Date.now()}`)).slice(0, 40);

  // Sanitize notes strictly to printable ASCII (32-126) so Razorpay API never throws UTF-8 / emoji error
  const toAscii = (str, maxLen = 100) =>
    String(str || '')
      .replace(/[^\x20-\x7E]/g, '')
      .trim()
      .slice(0, maxLen);

  let safeNotes = undefined;
  if (notes && typeof notes === 'object') {
    const entries = {};
    for (const [k, v] of Object.entries(notes)) {
      if (typeof k === 'string' && v != null) {
        const cleanKey = toAscii(k, 40);
        const cleanVal = toAscii(v, 250);
        if (cleanKey && cleanVal !== '') entries[cleanKey] = cleanVal;
      }
      if (Object.keys(entries).length >= 15) break;
    }
    if (Object.keys(entries).length > 0) safeNotes = entries;
  }

  if (!isPaymentsEnabled()) {
    return res.status(403).json({ error: 'Payments are disabled on this deployment (PAYMENTS_ENABLED=false).' });
  }

  // Duplicate BR guard & server-side amount validation (before consuming any rotation slot)
  const noteType = String(safeNotes?.type || '').toLowerCase();
  const noteSource = String(safeNotes?.source || '').toLowerCase();
  const dbA = getSupabaseAClient();

  // Authorization check:
  // - Booking Portal requests must present a valid x-portal-token
  // - Authenticated Supabase requests (if Authorization header is sent) are verified
  if (noteSource === 'booking_portal') {
    const portalSecret =
      process.env.BOOKING_PORTAL_JWT_SECRET ||
      (process.env.BOOKING_PORTAL_PASSWORD ? `${process.env.BOOKING_PORTAL_PASSWORD}_portal_crx26` : null) ||
      process.env.ADMIN_JWT_SECRET;
    const portalToken = String(req.headers['x-portal-token'] || '').trim();
    const decodedPortal = portalToken && portalSecret ? verifyToken(portalToken, portalSecret) : null;
    if (!decodedPortal) {
      return res.status(401).json({ error: 'Unauthorized: valid Booking Portal session required.' });
    }
  } else if (req.headers.authorization) {
    const bearer = String(req.headers.authorization).replace(/^Bearer\s+/i, '').trim();
    const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
    if (!bearer || !SUPABASE_URL || !anonKey) {
      return res.status(401).json({ error: 'Unauthorized: invalid session.' });
    }
    const authClient = createClient(SUPABASE_URL, anonKey);
    const { data: userData, error: authErr } = await authClient.auth.getUser(bearer);
    if (authErr || !userData?.user) {
      return res.status(401).json({ error: 'Session expired. Please sign in again.' });
    }
  }

  if (noteType === 'basic_registration') {
    const rawGroupSize = safeNotes?.group_size != null ? Number(safeNotes.group_size) : 1;
    if (!Number.isInteger(rawGroupSize) || rawGroupSize < 1 || rawGroupSize > 50) {
      return res.status(400).json({ error: 'Invalid group_size (must be an integer between 1 and 50).' });
    }
    const groupSize = rawGroupSize;
    const freeMembers = Math.floor(groupSize / 10);
    const payableMembers = Math.max(1, groupSize - freeMembers);
    let expectedAmount = payableMembers * 2000;

    const promoCode = String(safeNotes?.promo_code || '').trim().toUpperCase();
    if (promoCode) {
      if (!dbA) {
        return res.status(500).json({ error: 'Cannot validate promo code: database unavailable.' });
      }
      const { data: promo, error: promoErr } = await dbA
        .from('promo_codes')
        .select('code, discount_percent, is_active, max_uses, times_used')
        .eq('code', promoCode)
        .eq('is_active', true)
        .maybeSingle();

      if (promoErr || !promo) {
        return res.status(400).json({ error: `Invalid or inactive promo code: ${promoCode}` });
      }
      if (promo.max_uses != null && Number(promo.times_used || 0) >= Number(promo.max_uses)) {
        return res.status(400).json({ error: `Promo code ${promoCode} has reached its usage limit.` });
      }
      const pct = Math.max(0, Math.min(100, Number(promo.discount_percent) || 0));
      const couponDiscount = Math.round((expectedAmount * pct) / 100);
      expectedAmount = Math.max(0, expectedAmount - couponDiscount);
    }

    if (numAmount !== expectedAmount) {
      return res.status(400).json({ error: `Invalid payment amount. Expected ₹${expectedAmount}.` });
    }
  } else if (noteType === 'accommodation') {
    const numDays = Math.trunc(Number(safeNotes?.num_days) || 0);
    if (numDays < 1 || numDays > 4) {
      return res.status(400).json({ error: 'Invalid accommodation duration (must be 1 to 4 days).' });
    }
    const expectedAmount = numDays * 150;
    if (numAmount !== expectedAmount) {
      return res.status(400).json({ error: `Invalid accommodation amount. Expected ₹${expectedAmount}.` });
    }
  }

  if (noteType === 'basic_registration' && noteSource !== 'booking_portal') {
    const supabaseKey = resolveSupabaseServerKey();
    if (SUPABASE_URL && supabaseKey) {
      if (assignedAccount === 'B') {
    try {
      const appUrl = (process.env.APP_URL || '').replace(/\/$/, '');
      const callbackUrl = appUrl ? `${appUrl}/api/razorpay-callback` : undefined;
      const link = await createAccountBPaymentLink({
        amountInr: numAmount,
        description: safeNotes?.type === 'accommodation' ? "Cerebrexia '26 Accommodation" : "Cerebrexia '26 Basic Registration",
        referenceId: safeReceipt,
        customer: {
          name: safeNotes?.name || '',
          email: safeNotes?.email || '',
          contact: safeNotes?.phone || '',
        },
        notes: safeNotes || {},
        callbackUrl,
      });

      const mapRes = await recordOrderAccountMapping(dbA, {
        orderId: link.payment_link_id,
        account: 'B',
        rotationIndex,
        orderType: noteType || 'general',
        amountInr: numAmount,
        userId: safeNotes?.user_id || null,
        status: 'CREATED',
      });
      if (!mapRes.ok) {
        return res.status(500).json({ error: 'Failed to persist Payment Link mapping.' });
      }

      await recordAccountBPayment({
        orderId: link.payment_link_id,
        userId: safeNotes?.user_id || null,
        orderType: noteType || 'general',
        customerName: safeNotes?.name || null,
        customerEmail: safeNotes?.email || null,
        customerPhone: safeNotes?.phone || null,
        amountInr: numAmount,
        paymentStatus: 'CREATED',
        metadata: {
          ...(safeNotes || {}),
          payment_link_id: link.payment_link_id,
          short_url: link.short_url,
          reference_id: link.reference_id,
        },
      });

      return res.status(200).json({
        payment_link_url: link.short_url,
        payment_link_id: link.payment_link_id,
        reference_id: link.reference_id,
        amount: link.amount,
        currency: link.currency,
        account: 'B',
      });
    } catch (linkErr) {
      console.error('[create-razorpay-order] Account B Payment Link error:', linkErr?.message);
      return res.status(502).json({ error: linkErr?.message || 'Could not create Account B Payment Link.' });
    }
  }

  try {
        const db = createClient(SUPABASE_URL, supabaseKey);
        const dup = await hasExistingPaidBR(db, {
          userId: safeNotes?.user_id,
          email: safeNotes?.email,
        });
        if (dup.exists) {
          return res.status(409).json({
            error: `You already hold an active Basic Registration (BR)${dup.ticketNumber ? ` (${dup.ticketNumber})` : ''}. Duplicate BR booking is blocked to prevent double payment.`,
            already_registered: true,
          });
        }
      } catch (dupErr) {
        console.warn('[create-razorpay-order] Duplicate BR check notice:', dupErr?.message || dupErr);
      }
    }
  }

  let assignedAccount = 'A';
  let rotationIndex = null;
  if (assignedAccount === 'B') {
    try {
      const appUrl = (process.env.APP_URL || '').replace(/\/$/, '');
      const callbackUrl = appUrl ? `${appUrl}/api/razorpay-callback` : undefined;
      const link = await createAccountBPaymentLink({
        amountInr: numAmount,
        description: safeNotes?.type === 'accommodation' ? "Cerebrexia '26 Accommodation" : "Cerebrexia '26 Basic Registration",
        referenceId: safeReceipt,
        customer: {
          name: safeNotes?.name || '',
          email: safeNotes?.email || '',
          contact: safeNotes?.phone || '',
        },
        notes: safeNotes || {},
        callbackUrl,
      });

      const mapRes = await recordOrderAccountMapping(dbA, {
        orderId: link.payment_link_id,
        account: 'B',
        rotationIndex,
        orderType: noteType || 'general',
        amountInr: numAmount,
        userId: safeNotes?.user_id || null,
        status: 'CREATED',
      });
      if (!mapRes.ok) {
        return res.status(500).json({ error: 'Failed to persist Payment Link mapping.' });
      }

      await recordAccountBPayment({
        orderId: link.payment_link_id,
        userId: safeNotes?.user_id || null,
        orderType: noteType || 'general',
        customerName: safeNotes?.name || null,
        customerEmail: safeNotes?.email || null,
        customerPhone: safeNotes?.phone || null,
        amountInr: numAmount,
        paymentStatus: 'CREATED',
        metadata: {
          ...(safeNotes || {}),
          payment_link_id: link.payment_link_id,
          short_url: link.short_url,
          reference_id: link.reference_id,
        },
      });

      return res.status(200).json({
        payment_link_url: link.short_url,
        payment_link_id: link.payment_link_id,
        reference_id: link.reference_id,
        amount: link.amount,
        currency: link.currency,
        account: 'B',
      });
    } catch (linkErr) {
      console.error('[create-razorpay-order] Account B Payment Link error:', linkErr?.message);
      return res.status(502).json({ error: linkErr?.message || 'Could not create Account B Payment Link.' });
    }
  }

  try {
    const alloc = await allocateRotationAccount(dbA);
    assignedAccount = alloc.account;
    rotationIndex = alloc.rotationIndex;
  } catch (allocErr) {
    console.error('[create-razorpay-order] Rotation allocation failed:', allocErr?.message);
    return res.status(500).json({ error: 'Payment gateway rotation unavailable. Please try again.' });
  }
  const { keyId, keySecret, error: keyError } = getAccountCredentials(assignedAccount);
  if (keyError || !keyId || !keySecret) {
    return res.status(500).json({ error: keyError || 'Razorpay payment gateway is not configured on the server.' });
  }

  if (assignedAccount === 'B') {
    try {
      const appUrl = (process.env.APP_URL || '').replace(/\/$/, '');
      const callbackUrl = appUrl ? `${appUrl}/api/razorpay-callback` : undefined;
      const link = await createAccountBPaymentLink({
        amountInr: numAmount,
        description: safeNotes?.type === 'accommodation' ? "Cerebrexia '26 Accommodation" : "Cerebrexia '26 Basic Registration",
        referenceId: safeReceipt,
        customer: {
          name: safeNotes?.name || '',
          email: safeNotes?.email || '',
          contact: safeNotes?.phone || '',
        },
        notes: safeNotes || {},
        callbackUrl,
      });

      const mapRes = await recordOrderAccountMapping(dbA, {
        orderId: link.payment_link_id,
        account: 'B',
        rotationIndex,
        orderType: noteType || 'general',
        amountInr: numAmount,
        userId: safeNotes?.user_id || null,
        status: 'CREATED',
      });
      if (!mapRes.ok) {
        return res.status(500).json({ error: 'Failed to persist Payment Link mapping.' });
      }

      await recordAccountBPayment({
        orderId: link.payment_link_id,
        userId: safeNotes?.user_id || null,
        orderType: noteType || 'general',
        customerName: safeNotes?.name || null,
        customerEmail: safeNotes?.email || null,
        customerPhone: safeNotes?.phone || null,
        amountInr: numAmount,
        paymentStatus: 'CREATED',
        metadata: {
          ...(safeNotes || {}),
          payment_link_id: link.payment_link_id,
          short_url: link.short_url,
          reference_id: link.reference_id,
        },
      });

      return res.status(200).json({
        payment_link_url: link.short_url,
        payment_link_id: link.payment_link_id,
        reference_id: link.reference_id,
        amount: link.amount,
        currency: link.currency,
        account: 'B',
      });
    } catch (linkErr) {
      console.error('[create-razorpay-order] Account B Payment Link error:', linkErr?.message);
      return res.status(502).json({ error: linkErr?.message || 'Could not create Account B Payment Link.' });
    }
  }

  try {
    const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${auth}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: Math.round(numAmount * 100), // convert to paise
        currency: 'INR',
        receipt: safeReceipt,
        ...(safeNotes ? { notes: safeNotes } : {}),
      }),
    });

    const data = await rzpRes.json();

    if (!rzpRes.ok) {
      const rzpMsg = data?.error?.description || data?.error?.reason || `HTTP ${rzpRes.status}`;
      console.error('[create-razorpay-order] Razorpay API error:', rzpRes.status, data);
      return res.status(rzpRes.status).json({
        error:
          rzpRes.status === 401
            ? 'Payment gateway authentication failed: RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in Vercel do not match or were revoked.'
            : `Failed to create payment order: ${rzpMsg}`,
      });
    }

    const mapRes = await recordOrderAccountMapping(dbA, {
      orderId: data.id,
      account: assignedAccount,
      rotationIndex,
      orderType: noteType || 'general',
      amountInr: numAmount,
      userId: safeNotes?.user_id || null,
      status: 'CREATED',
    });
    if (!mapRes.ok && assignedAccount === 'B') {
      console.error('[create-razorpay-order] Failed to persist order mapping for', data.id, mapRes.error);
      return res.status(500).json({ error: 'Failed to persist payment order mapping. Please try again.' });
    }

    if (assignedAccount === 'B') {
      await recordAccountBPayment({
        orderId: data.id,
        userId: safeNotes?.user_id || null,
        orderType: noteType || 'general',
        customerName: safeNotes?.name || null,
        customerEmail: safeNotes?.email || null,
        customerPhone: safeNotes?.phone || null,
        amountInr: numAmount,
        paymentStatus: 'CREATED',
        metadata: safeNotes || {},
      });
    }

    return res.status(200).json({
      order_id: data.id,
      amount: data.amount,
      currency: data.currency,
      key_id: keyId,
    });
  } catch (err) {
    console.error('[create-razorpay-order] Server error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
