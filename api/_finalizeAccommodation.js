import crypto from 'crypto';
import { assertSafeDatabaseMutation } from './_security.js';
import { buildAuthUserEmailMap } from './_finalizeBasicRegistration.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_DATE_LABELS = ['17 Dec', '18 Dec', '19 Dec', '20 Dec'];

/**
 * Generates an official Accommodation Booking ID matching client format.
 */
export function generateServerAccommodationBookingId() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(6);
  let rand = '';
  for (let i = 0; i < 6; i++) {
    rand += chars.charAt(bytes[i] % chars.length);
  }
  return `CRX26-ACC-${rand}`;
}

/**
 * Determines whether a Razorpay payment/order belongs to Hostel Accommodation.
 */
export function isAccommodationOrderOrPayment(payment, order = null) {
  const notes = {
    ...(order?.notes && typeof order.notes === 'object' ? order.notes : {}),
    ...(payment?.notes && typeof payment.notes === 'object' ? payment.notes : {}),
  };
  const orderType = String(notes.type || notes.order_type || '').trim().toLowerCase();
  const desc = String(payment?.description || order?.description || notes.description || '').toLowerCase();
  if (orderType === 'accommodation') return true;
  if (
    desc.includes('accommodation') ||
    desc.includes('girls lodgings') ||
    desc.includes('boys hostel')
  ) {
    return true;
  }
  return false;
}

/**
 * Extracts selected accommodation dates from order/payment notes or description.
 */
export function extractAccommodationDates(payment, order = null, numDays = 1) {
  const notes = {
    ...(order?.notes && typeof order.notes === 'object' ? order.notes : {}),
    ...(payment?.notes && typeof payment.notes === 'object' ? payment.notes : {}),
  };

  if (Array.isArray(notes.selected_dates) && notes.selected_dates.length > 0) {
    return notes.selected_dates.map((d) => String(d).trim()).filter(Boolean);
  }

  if (typeof notes.selected_dates === 'string' && notes.selected_dates.trim()) {
    const raw = notes.selected_dates.trim();
    if (raw.startsWith('[')) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map((d) => String(d).trim()).filter(Boolean);
        }
      } catch (_) {}
    }
    const split = raw.split(/[,·|]+/).map((d) => d.trim()).filter(Boolean);
    if (split.length > 0) return split;
  }

  const desc = String(payment?.description || order?.description || '');
  const matchedDates = VALID_DATE_LABELS.filter((label) => desc.includes(label));
  if (matchedDates.length > 0) return matchedDates;

  const colonIdx = desc.indexOf(':');
  if (colonIdx !== -1) {
    const tail = desc.slice(colonIdx + 1).replace(/\)\s*$/, '').trim();
    const parts = tail.split(/[,·]+/).map((d) => d.trim()).filter(Boolean);
    if (parts.length > 0) return parts;
  }

  const clampedDays = Math.max(1, Math.min(4, Number(numDays) || 1));
  return VALID_DATE_LABELS.slice(0, clampedDays);
}

/**
 * Resolves a valid `auth.users.id` UUID in Database A for an accommodation payment.
 */
async function resolveAccommodationUserId(dbA, { userIdHint, email, phone, authUserEmailMap }) {
  if (userIdHint && UUID_REGEX.test(String(userIdHint).trim())) {
    return { userId: String(userIdHint).trim(), participant: null };
  }

  let matchedParticipant = null;
  if (email) {
    try {
      const { data: p } = await dbA
        .from('participants')
        .select('user_id, first_name, last_name, phone_number, college_name, email')
        .ilike('email', email)
        .limit(1)
        .maybeSingle();
      if (p) {
        matchedParticipant = p;
        if (p.user_id && UUID_REGEX.test(String(p.user_id))) {
          return { userId: p.user_id, participant: p };
        }
      }
    } catch (_) {}
  }

  const digits10 = String(phone || '').replace(/\D/g, '').slice(-10);
  if (digits10.length === 10) {
    try {
      const { data: pList } = await dbA
        .from('participants')
        .select('user_id, first_name, last_name, phone_number, college_name, email')
        .ilike('phone_number', `%${digits10}`)
        .limit(1);
      const p = Array.isArray(pList) ? pList[0] : null;
      if (p) {
        matchedParticipant = matchedParticipant || p;
        if (p.user_id && UUID_REGEX.test(String(p.user_id))) {
          return { userId: p.user_id, participant: p };
        }
      }
    } catch (_) {}
  }

  if (email) {
    const map = authUserEmailMap instanceof Map ? authUserEmailMap : await buildAuthUserEmailMap(dbA);
    const uid = map.get(email.toLowerCase());
    if (uid && UUID_REGEX.test(uid)) {
      return { userId: uid, participant: matchedParticipant };
    }
  }

  return { userId: null, participant: matchedParticipant };
}

/**
 * Idempotently persists a paid Hostel Accommodation booking into DB A (`public.accommodation_bookings`).
 * Safe to invoke from webhooks, callbacks, client verification, and admin reconciliation.
 */
export async function finalizeAccommodationBooking(
  dbA,
  { payment, order = null, userIdHint = null, authUserEmailMap = null }
) {
  assertSafeDatabaseMutation(dbA?.supabaseUrl || process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL);

  const paymentId = String(payment?.id || '').trim();
  if (!paymentId) {
    throw new Error('Payment ID is required to finalize accommodation booking.');
  }

  const notes = {
    ...(order?.notes && typeof order.notes === 'object' ? order.notes : {}),
    ...(payment?.notes && typeof payment.notes === 'object' ? payment.notes : {}),
  };
  const bookingIdFromNotes = String(notes.booking_id || '').trim();

  // 1. Idempotency check by razorpay_payment_id or booking_id
  const { data: existingByPay } = await dbA
    .from('accommodation_bookings')
    .select('*')
    .eq('razorpay_payment_id', paymentId)
    .maybeSingle();

  if (existingByPay && existingByPay.status === 'CONFIRMED') {
    return { alreadyRecorded: true, booking: existingByPay };
  }

  if (bookingIdFromNotes) {
    const { data: existingByBid } = await dbA
      .from('accommodation_bookings')
      .select('*')
      .eq('booking_id', bookingIdFromNotes)
      .maybeSingle();
    if (existingByBid && existingByBid.status === 'CONFIRMED') {
      if (!existingByBid.razorpay_payment_id) {
        await dbA
          .from('accommodation_bookings')
          .update({
            razorpay_payment_id: paymentId,
            razorpay_order_id: existingByBid.razorpay_order_id || payment?.order_id || order?.id || null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', existingByBid.id);
      }
      return { alreadyRecorded: true, booking: existingByBid };
    }
  }

  const amountInr = Number.isFinite(Number(payment?.amount))
    ? Math.round(Number(payment.amount) / 100)
    : Number.isFinite(Number(order?.amount))
      ? Math.round(Number(order.amount) / 100)
      : Math.max(150, (Number(notes.num_days) || 1) * 150);

  const rawEmail = String(notes.email || payment?.email || '').trim().toLowerCase();
  const rawPhone = String(notes.phone || notes.contact || payment?.contact || '').trim();
  const desc = String(payment?.description || order?.description || '');

  const { userId, participant } = await resolveAccommodationUserId(dbA, {
    userIdHint: userIdHint || notes.user_id,
    email: rawEmail,
    phone: rawPhone,
    authUserEmailMap,
  });

  if (!userId) {
    return {
      alreadyRecorded: false,
      missingUser: true,
      booking: null,
      error: `No matching registered user found for ${rawEmail || rawPhone || paymentId}. Ask resident to sign in once, then re-sync.`,
    };
  }

  const genderRaw = String(notes.gender || '').trim().toUpperCase();
  const gender =
    genderRaw.includes('GIRL') || genderRaw === 'F' || genderRaw === 'FEMALE' || desc.toLowerCase().includes('girls')
      ? 'GIRLS'
      : 'BOYS';

  const inferredDays = Math.max(1, Math.min(4, Math.trunc(Number(notes.num_days) || Math.round(amountInr / 150) || 1)));
  const selectedDates = extractAccommodationDates(payment, order, inferredDays);
  const participantFullName = participant
    ? `${participant.first_name || ''} ${participant.last_name || ''}`.trim()
    : '';

  const fullName =
    String(notes.name || notes.full_name || '').trim() ||
    participantFullName ||
    rawEmail.split('@')[0] ||
    'Festival Delegate';
  const email = rawEmail || participant?.email || 'delegate@cerebrexiaigims.com';
  const phone = rawPhone || participant?.phone_number || '0000000000';
  const college = String(notes.college || '').trim() || participant?.college_name || '';

  const bookingId = bookingIdFromNotes || generateServerAccommodationBookingId();
  const nowIso = new Date().toISOString();

  const record = {
    booking_id: bookingId,
    user_id: userId,
    full_name: fullName.slice(0, 200),
    email: email.slice(0, 255),
    phone: phone.slice(0, 30),
    college: college.slice(0, 200),
    gender,
    selected_dates: selectedDates,
    num_days: selectedDates.length || inferredDays,
    price_per_day: 150.0,
    amount_inr: amountInr,
    razorpay_order_id: order?.id || payment?.order_id || null,
    razorpay_payment_id: paymentId,
    payment_status: 'PAID',
    status: 'CONFIRMED',
    updated_at: nowIso,
  };

  let payload = { ...record };
  let saved = null;
  let saveErr = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await dbA
      .from('accommodation_bookings')
      .upsert(payload, { onConflict: 'booking_id' })
      .select()
      .maybeSingle();
    saved = res.data;
    saveErr = res.error;
    if (!saveErr) break;
    const missingColMatch = String(saveErr.message || '').match(/Could not find the '([^']+)' column/i);
    if (missingColMatch?.[1] && missingColMatch[1] in payload) {
      delete payload[missingColMatch[1]];
      continue;
    }
    break;
  }

  if (saveErr) {
    throw new Error(`Failed to save accommodation booking for ${paymentId}: ${saveErr.message}`);
  }

  return { alreadyRecorded: false, missingUser: false, booking: saved || payload };
}
