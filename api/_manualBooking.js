import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';
import { createGmailTransporter, getGmailConfig } from './_email.js';
import { sendTicketEmailDirect } from './_ticketEmail.js';
import { assertSafeDatabaseMutation, sanitizeAlphaNumDash } from './_security.js';

const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

function sanitizeText(val, maxLen = 160) {
  if (typeof val !== 'string') return '';
  return val.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

function createManualQrToken() {
  const rand = crypto.randomBytes(5).toString('hex');
  return `CRX26_MAN_${Date.now().toString(36)}_${rand}`.toUpperCase();
}

function createManualTicketNumber() {
  const randNum = crypto.randomInt(100000, 1000000);
  return `CRX26-MAN-${randNum}`;
}

function getServiceClient(supabaseUrl, serviceKey) {
  if (!supabaseUrl || !serviceKey) return null;
  return createClient(supabaseUrl, serviceKey);
}

const TABLE_NAME = 'failure';
const CHECKINS_TABLE = 'failure_checkins';

function missingServiceKeyError(res) {
  return res.status(500).json({
    error: 'Server configuration missing: SUPABASE_SERVICE_ROLE_KEY is required to access the private failure table.',
    writeConfigured: false,
  });
}

function missingTableNotice(err) {
  const msg = String(err?.message || '').toLowerCase();
  return err?.code === '42P01' || err?.code === 'PGRST205' || msg.includes('public.failure') || msg.includes('failure');
}

/**
 * Lists recent entries in the private `failure` table along with daily check-in counts.
 */
export async function handleManualList(req, res, { supabaseUrl, serviceKey }) {
  const writeDb = getServiceClient(supabaseUrl, serviceKey);
  if (!writeDb) return missingServiceKeyError(res);

  try {
    const [manualRes, checkinsRes] = await Promise.all([
      writeDb
        .from(TABLE_NAME)
        .select('*')
        .order('created_at', { ascending: false })
        .limit(500),
      writeDb
        .from(CHECKINS_TABLE)
        .select('failure_id, event_day, scanned_at'),
    ]);

    if (manualRes.error) {
      if (missingTableNotice(manualRes.error)) {
        return res.status(500).json({
          error: 'Table `public.failure` does not exist yet. Run supabase/migrations/20261211_create_failure_table.sql in Supabase SQL Editor.',
        });
      }
      return res.status(500).json({ error: `Failed loading bookings: ${manualRes.error.message}` });
    }

    const checkinsByFailureId = new Map();
    if (!checkinsRes.error && Array.isArray(checkinsRes.data)) {
      for (const c of checkinsRes.data) {
        if (!checkinsByFailureId.has(c.failure_id)) {
          checkinsByFailureId.set(c.failure_id, []);
        }
        checkinsByFailureId.get(c.failure_id).push({
          event_day: c.event_day,
          scanned_at: c.scanned_at,
        });
      }
    }

    const bookings = (manualRes.data || []).map((row) => ({
      ...row,
      checkins: checkinsByFailureId.get(row.id) || [],
    }));

    return res.status(200).json({
      success: true,
      writeConfigured: true,
      bookings,
    });
  } catch (err) {
    console.error('[manual-booking] list error:', err);
    return res.status(500).json({ error: err.message || 'Failed to load manual bookings.' });
  }
}

/**
 * Creates 1 or multiple manual BR passes in `public.failure` (no payment gateway) and emails QR passes.
 */
export async function handleManualCreate(req, res, { supabaseUrl, serviceKey, operator }) {
  const writeDb = getServiceClient(supabaseUrl, serviceKey);
  if (!writeDb) return missingServiceKeyError(res);

  try {
    assertSafeDatabaseMutation(supabaseUrl);
  } catch (isoErr) {
    return res.status(isoErr.statusCode || 403).json({ error: isoErr.message });
  }

  const rawAttendees = Array.isArray(req.body?.attendees) && req.body.attendees.length > 0
    ? req.body.attendees
    : [
        {
          name: req.body?.attendee_name ?? req.body?.name,
          email: req.body?.attendee_email ?? req.body?.email,
          phone: req.body?.attendee_phone ?? req.body?.phone,
          college: req.body?.attendee_college ?? req.body?.college,
        },
      ];

  if (rawAttendees.length > 25) {
    return res.status(400).json({ error: 'Maximum 25 manual BR passes can be issued in one batch.' });
  }

  const notes = sanitizeText(req.body?.notes || '', 300);
  const nowIso = new Date().toISOString();
  const rowsToInsert = [];

  for (let i = 0; i < rawAttendees.length; i++) {
    const item = rawAttendees[i] || {};
    const name = sanitizeText(item.name ?? item.attendee_name ?? '', 120);
    const email = sanitizeText(item.email ?? item.attendee_email ?? '', 160).toLowerCase();
    const phone = sanitizeText(item.phone ?? item.attendee_phone ?? '', 30);
    const college = sanitizeText(item.college ?? item.attendee_college ?? '', 160) || 'Cerebrexia Delegate';

    if (!name || name.length < 2) {
      return res.status(400).json({ error: `Attendee #${i + 1}: Full name is required.` });
    }
    if (!EMAIL_RE.test(email)) {
      return res.status(400).json({ error: `Attendee #${i + 1}: Valid email address is required.` });
    }

    rowsToInsert.push({
      ticket_number: createManualTicketNumber(),
      qr_token: createManualQrToken(),
      attendee_name: name,
      attendee_email: email,
      attendee_phone: phone,
      attendee_college: college,
      role: rawAttendees.length > 1 ? (i === 0 ? 'LEAD' : 'MEMBER') : 'DELEGATE',
      pass_type: 'BASIC_REGISTRATION_PRONITES',
      payment_status: 'PAID',
      issued_by: sanitizeText(operator || 'admin', 60) || 'admin',
      notes,
      email_sent: false,
      metadata: {
        source: 'MANUAL_PORTAL',
        issued_by: sanitizeText(operator || 'admin', 60) || 'admin',
        batch_size: rawAttendees.length,
        notes,
      },
      created_at: nowIso,
      updated_at: nowIso,
    });
  }

  let transporter = null;
  try {
    const { data: inserted, error: insertErr } = await writeDb
      .from(TABLE_NAME)
      .insert(rowsToInsert)
      .select('*');

    if (insertErr) {
      if (missingTableNotice(insertErr)) {
        return res.status(500).json({
          error: 'Table `public.failure` does not exist yet. Run supabase/migrations/20261211_create_failure_table.sql in Supabase SQL Editor.',
        });
      }
      return res.status(500).json({ error: `Database error creating manual BR: ${insertErr.message}` });
    }

    const tickets = inserted || [];
    const gmailCfg = getGmailConfig();
    if (gmailCfg.configured && tickets.length > 1) {
      transporter = createGmailTransporter({ pool: true });
    }

    const emailResults = [];
    for (const ticket of tickets) {
      const mailRes = await sendTicketEmailDirect(ticket, tickets.length, { transporter });
      emailResults.push({
        id: ticket.id,
        ticket_number: ticket.ticket_number,
        email: ticket.attendee_email,
        ...mailRes,
      });

      if (mailRes.success && !mailRes.suppressed) {
        await writeDb
          .from(TABLE_NAME)
          .update({
            email_sent: true,
            email_message_id: mailRes.messageId || null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', ticket.id);
        ticket.email_sent = true;
        ticket.email_message_id = mailRes.messageId || null;
      }
    }

    const sentCount = emailResults.filter((r) => r.success).length;
    return res.status(201).json({
      success: true,
      tickets,
      emailResults,
      message: `Issued ${tickets.length} manual BR pass(es); QR email sent to ${sentCount}/${tickets.length}.`,
    });
  } catch (err) {
    console.error('[manual-booking] create error:', err);
    return res.status(500).json({ error: err.message || 'Failed creating manual BR pass.' });
  } finally {
    if (transporter && typeof transporter.close === 'function') {
      transporter.close();
    }
  }
}

/**
 * Resends QR pass email for an existing `public.failure` record (optionally updating email).
 */
export async function handleManualResend(req, res, { supabaseUrl, serviceKey }) {
  const writeDb = getServiceClient(supabaseUrl, serviceKey);
  if (!writeDb) return missingServiceKeyError(res);

  try {
    assertSafeDatabaseMutation(supabaseUrl);
  } catch (isoErr) {
    return res.status(isoErr.statusCode || 403).json({ error: isoErr.message });
  }

  const id = sanitizeAlphaNumDash(req.body?.id || '');
  const overrideEmail = req.body?.new_email ? sanitizeText(req.body.new_email, 160).toLowerCase() : '';

  if (!id) {
    return res.status(400).json({ error: 'Valid manual ticket ID is required.' });
  }
  if (overrideEmail && !EMAIL_RE.test(overrideEmail)) {
    return res.status(400).json({ error: 'Updated recipient email is invalid.' });
  }

  try {
    const { data: ticket, error: findErr } = await writeDb
      .from(TABLE_NAME)
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (findErr) {
      return res.status(500).json({ error: `Failed fetching ticket: ${findErr.message}` });
    }
    if (!ticket) {
      return res.status(404).json({ error: 'Manual BR ticket not found.' });
    }

    const updatedTicket = overrideEmail
      ? { ...ticket, attendee_email: overrideEmail }
      : ticket;

    const mailRes = await sendTicketEmailDirect(updatedTicket, 1);
    if (!mailRes.success) {
      return res.status(500).json({ error: mailRes.error || 'Failed to send QR pass email.' });
    }

    const { error: updErr } = await writeDb
      .from(TABLE_NAME)
      .update({
        attendee_email: updatedTicket.attendee_email,
        email_sent: true,
        email_message_id: mailRes.messageId || ticket.email_message_id || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', ticket.id);

    if (updErr) {
      console.warn('[manual-booking] resend update notice:', updErr.message);
    }

    return res.status(200).json({
      success: true,
      ticket: updatedTicket,
      messageId: mailRes.messageId || null,
      message: `QR pass sent to ${updatedTicket.attendee_email}.`,
    });
  } catch (err) {
    console.error('[manual-booking] resend error:', err);
    return res.status(500).json({ error: err.message || 'Failed resending QR pass.' });
  }
}

/**
 * Deletes/revokes a manual BR pass from `public.failure`.
 */
export async function handleManualDelete(req, res, { supabaseUrl, serviceKey }) {
  const writeDb = getServiceClient(supabaseUrl, serviceKey);
  if (!writeDb) return missingServiceKeyError(res);

  try {
    assertSafeDatabaseMutation(supabaseUrl);
  } catch (isoErr) {
    return res.status(isoErr.statusCode || 403).json({ error: isoErr.message });
  }

  const id = sanitizeAlphaNumDash(req.body?.id || '');
  if (!id) {
    return res.status(400).json({ error: 'Valid manual ticket ID is required.' });
  }

  try {
    const { data, error } = await writeDb
      .from(TABLE_NAME)
      .delete()
      .eq('id', id)
      .select('id, ticket_number');

    if (error) {
      return res.status(500).json({ error: `Failed deleting manual BR: ${error.message}` });
    }
    if (!data || data.length === 0) {
      return res.status(404).json({ error: 'Manual BR not found.' });
    }

    return res.status(200).json({
      success: true,
      deletedId: id,
      message: `Revoked manual pass ${data[0].ticket_number}.`,
    });
  } catch (err) {
    console.error('[manual-booking] delete error:', err);
    return res.status(500).json({ error: err.message || 'Failed revoking manual BR.' });
  }
}
