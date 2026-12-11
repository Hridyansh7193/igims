import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';
import {
  isEmailEnabled,
  assertSafeDatabaseMutation,
} from './_security.js';
import { getGmailConfig, createGmailTransporter } from './_email.js';
import {
  MARKETING_EMAIL_SUBJECT,
  buildJeevandanMarketingHtml,
  getResendConfig,
  sendResendBatch,
} from './_marketingEmail.js';
import { getSupabaseBClient } from './_razorpayRotation.js';
import { runAccommodationAndBrAudit } from './_auditAndAccommodation.js';

// ── Environment ──────────────────────────────────────────────────────────────
const CRON_SECRET          = process.env.CRON_SECRET;
const SUPABASE_URL         = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || process.env.SERVICE_ROLE_KEY;
const APP_URL              = (process.env.APP_URL || 'https://www.cerebrexiaigims.com').replace(/\/$/, '');
const MAX_MARKETING_SENDS  = Math.max(1, Number(process.env.CRON_MAX_MARKETING_REMINDERS) || 10);

// Timing-safe bearer token verification to mitigate timing attacks
function isAuthorized(authHeader, secret) {
  if (!secret || typeof secret !== 'string' || secret.trim().length < 8) return false;
  if (!authHeader || typeof authHeader !== 'string') return false;

  const expected = `Bearer ${secret.trim()}`;
  const headerBuf = Buffer.from(authHeader);
  const expectedBuf = Buffer.from(expected);

  if (headerBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(headerBuf, expectedBuf);
}

/**
 * Collects user_ids and lowercased emails that already hold a PAID BR across DB A & DB B.
 */
async function collectPaidIdentifiers(dbA, dbB) {
  const paidUserIds = new Set();
  const paidEmails = new Set();
  const clients = [dbA, dbB].filter(Boolean);

  const queries = [];
  for (const client of clients) {
    queries.push(client.from('basic_registrations').select('user_id').eq('payment_status', 'PAID'));
    queries.push(client.from('tickets').select('user_id, attendee_email').eq('payment_status', 'PAID'));
    queries.push(client.from('participants').select('user_id, email').eq('payment_status', 'PAID'));
  }

  const results = await Promise.allSettled(queries);
  for (const res of results) {
    if (res.status !== 'fulfilled' || res.value?.error || !Array.isArray(res.value?.data)) continue;
    for (const row of res.value.data) {
      if (row.user_id) paidUserIds.add(row.user_id);
      const email = String(row.email || row.attendee_email || '').trim().toLowerCase();
      if (email) paidEmails.add(email);
    }
  }

  return { paidUserIds, paidEmails };
}

// ── Vercel Serverless Handler ────────────────────────────────────────────────
export default async function handler(req, res) {
  // 1. Method restriction (only allow GET or POST triggers)
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  // 2. Auth guard — verify CRON_SECRET with timing-safe comparison
  if (!CRON_SECRET) {
    console.error('[send-reminders] CRON_SECRET is not configured in environment');
    return res.status(500).json({ error: 'Server misconfiguration: CRON_SECRET is required' });
  }

  const auth = req.headers['authorization'];
  if (!isAuthorized(auth, CRON_SECRET)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  // Environment isolation: suppress reminders in Preview unless explicitly enabled
  if (!isEmailEnabled()) {
    console.log('[send-reminders] Reminders suppressed in Preview deployment (EMAIL_ENABLED is not true).');
    return res.status(200).json({ success: true, suppressed: true, message: 'Reminders suppressed in Preview deployment.' });
  }

  // 3. Validate runtime environment
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    return res.status(500).json({ error: 'Missing Supabase environment variables' });
  }

  try {
    assertSafeDatabaseMutation(SUPABASE_URL);
  } catch (isolationErr) {
    return res.status(isolationErr.statusCode || 403).json({ error: isolationErr.message });
  }

  const resend = getResendConfig();
  const gmail = getGmailConfig();
  if (!resend.configured && !gmail.configured) {
    return res.status(500).json({ error: 'Missing Gmail SMTP credentials (GMAIL_USER, GMAIL_APP_PASSWORD)' });
  }

  const gmailFromAddress = process.env.REMINDER_FROM || (gmail.user ? `"Cerebrexia '26" <${gmail.user}>` : '');

  let transporter = null;
  try {
    // 4. Init clients — service role bypasses RLS
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);
    const dbB = getSupabaseBClient();

    // 4B. Background self-healing: recover any missed accommodation bookings and repair BR/ticket mismatches automatically
    try {
      await runAccommodationAndBrAudit({
        dbA: supabase,
        dbB,
        fix: true,
        fixScope: 'all',
        maxBrRecoveriesPerRun: 8,
      });
    } catch (reconcileErr) {
      console.warn('[send-reminders] background audit notice:', reconcileErr?.message);
    }

    // 5. Fetch pending participants, ordered lowest reminder count first so waves rotate fairly
    const batchLimit = resend.configured ? 500 : 100;
    const { data: users, error: fetchErr } = await supabase
      .from('participants')
      .select('id, user_id, first_name, email, reminder_sent_count')
      .eq('payment_status', 'PENDING')
      .or(`reminder_sent_count.is.null,reminder_sent_count.lt.${MAX_MARKETING_SENDS}`)
      .order('reminder_sent_count', { ascending: true, nullsFirst: true })
      .limit(batchLimit);

    if (fetchErr) {
      console.error('[send-reminders] Supabase query error:', fetchErr);
      return res.status(500).json({ error: 'Database query failed', details: fetchErr.message });
    }

    if (!users || users.length === 0) {
      return res.status(200).json({ message: 'No pending users to remind', sent: 0 });
    }

    // 6. Deduplicate emails and exclude anyone already marked PAID in DB A or DB B
    const { paidUserIds, paidEmails } = await collectPaidIdentifiers(supabase, dbB);
    const seenEmails = new Set();
    const validUsers = [];
    for (const u of users) {
      const cleanEmail = String(u.email || '').trim().toLowerCase();
      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) continue;
      if (seenEmails.has(cleanEmail)) continue;
      if ((u.user_id && paidUserIds.has(u.user_id)) || paidEmails.has(cleanEmail)) continue;
      seenEmails.add(cleanEmail);
      validUsers.push({ ...u, cleanEmail });
    }

    if (validUsers.length === 0) {
      return res.status(200).json({ message: 'No valid unpaid recipient email addresses found', sent: 0 });
    }

    // 7. Build JEEVANDAN marketing payloads (no discount amount/percentage mentioned)
    const emailJobs = validUsers.map((u) => {
      const html = buildJeevandanMarketingHtml({
        firstName: u.first_name || 'Delegate',
        appUrl: APP_URL,
      });
      return {
        user: u,
        resendPayload: {
          from: resend.from,
          ...(gmail.user ? { reply_to: gmail.user } : {}),
          to: [u.cleanEmail],
          subject: MARKETING_EMAIL_SUBJECT,
          html,
        },
        mailOptions: {
          from: gmailFromAddress,
          ...(gmail.user ? { replyTo: gmail.user } : {}),
          to: u.cleanEmail,
          subject: MARKETING_EMAIL_SUBJECT,
          html,
        },
      };
    });

    // 8. Dispatch via Resend (preferred) or Gmail SMTP fallback
    const succeededUsers = [];
    const failedSends = [];
    let provider = 'gmail_smtp';

    if (resend.configured) {
      provider = 'resend';
      const CHUNK_SIZE = 100;
      for (let i = 0; i < emailJobs.length; i += CHUNK_SIZE) {
        const chunk = emailJobs.slice(i, i + CHUNK_SIZE);
        try {
          await sendResendBatch(
            resend.apiKey,
            chunk.map((job) => job.resendPayload)
          );
          for (const job of chunk) succeededUsers.push(job.user);
        } catch (batchErr) {
          console.error('[send-reminders] Resend batch error:', batchErr.message);
          for (const job of chunk) failedSends.push({ id: job.user.id, error: batchErr.message });
        }
      }
    } else {
      transporter = createGmailTransporter({ pool: true });
      for (const job of emailJobs) {
        try {
          await transporter.sendMail(job.mailOptions);
          succeededUsers.push(job.user);
        } catch (sendErr) {
          console.error('[send-reminders] Gmail SMTP send error for user', job.user.id, sendErr.message);
          failedSends.push({ id: job.user.id, error: sendErr.message });
        }
      }
    }

    if (succeededUsers.length === 0 && failedSends.length > 0) {
      return res.status(500).json({ error: 'Email dispatch failed', details: failedSends[0].error });
    }

    // 9. Increment reminder_sent_count only for users who were actually emailed
    const updatePromises = succeededUsers.map((u) =>
      supabase
        .from('participants')
        .update({ reminder_sent_count: (u.reminder_sent_count || 0) + 1 })
        .eq('id', u.id)
    );
    const updateResults = await Promise.allSettled(updatePromises);

    const failedUpdates = updateResults.filter((r) => r.status === 'rejected' || r.value?.error).length;
    if (failedUpdates > 0) {
      console.warn(`[send-reminders] ${failedUpdates}/${succeededUsers.length} counter updates failed`);
    }

    return res.status(200).json({
      message: 'Marketing reminders sent successfully',
      provider,
      sent: succeededUsers.length,
      failed: failedSends.length,
      counterUpdateFailures: failedUpdates,
    });
  } catch (err) {
    console.error('[send-reminders] Unexpected error:', err);
    return res.status(500).json({ error: 'Internal server error', details: err.message });
  } finally {
    if (transporter && typeof transporter.close === 'function') {
      transporter.close();
    }
  }
}
