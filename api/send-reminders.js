import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';
import {
  escapeHtml,
  isEmailEnabled,
  assertSafeDatabaseMutation,
} from './_security.js';
import { getGmailConfig, createGmailTransporter } from './_email.js';
import { getSupabaseBClient } from './_razorpayRotation.js';
import { runAccommodationAndBrAudit } from './_auditAndAccommodation.js';

// ── Environment ──────────────────────────────────────────────────────────────
const CRON_SECRET          = process.env.CRON_SECRET;
const SUPABASE_URL         = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || process.env.SERVICE_ROLE_KEY;
const APP_URL              = (process.env.APP_URL || 'https://www.cerebrexiaigims.com').replace(/\/$/, '');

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

  const gmail = getGmailConfig();
  if (!gmail.configured) {
    return res.status(500).json({ error: 'Missing Gmail SMTP credentials (GMAIL_USER, GMAIL_APP_PASSWORD)' });
  }

  const fromAddress = process.env.REMINDER_FROM || `"Cerebrexia '26" <${gmail.user}>`;

  let transporter = null;
  try {
    // 4. Init clients — service role bypasses RLS
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);
    transporter = createGmailTransporter({ pool: true });

    // 4B. Background self-healing: recover any missed accommodation bookings and repair BR/ticket mismatches automatically
    let autoReconcileSummary = null;
    try {
      const auditOut = await runAccommodationAndBrAudit({
        dbA: supabase,
        dbB: getSupabaseBClient(),
        fix: true,
        fixScope: 'all',
        maxBrRecoveriesPerRun: 8,
      });
      autoReconcileSummary = auditOut?.summary || null;
    } catch (reconcileErr) {
      console.warn('[send-reminders] background audit notice:', reconcileErr?.message);
    }

    // 5. Fetch unpaid participants: includes both NULL and < 3 reminder counts
    const { data: users, error: fetchErr } = await supabase
      .from('participants')
      .select('id, first_name, email, reminder_sent_count')
      .eq('payment_status', 'PENDING')
      .or('reminder_sent_count.is.null,reminder_sent_count.lt.3')
      .limit(100);

    if (fetchErr) {
      console.error('[send-reminders] Supabase query error:', fetchErr);
      return res.status(500).json({ error: 'Database query failed', details: fetchErr.message });
    }

    if (!users || users.length === 0) {
      return res.status(200).json({ message: 'No pending users to remind', sent: 0 });
    }

    // 6. Build email payloads with strict HTML escaping
    const validUsers = users.filter((u) => u.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(u.email));
    if (validUsers.length === 0) {
      return res.status(200).json({ message: 'No valid recipient email addresses found', sent: 0 });
    }

    const emailJobs = validUsers.map((u) => {
      const safeName = escapeHtml(u.first_name) || 'Participant';
      return {
        user: u,
        mailOptions: {
          from:    fromAddress,
          replyTo: gmail.user,
          to:      u.email.trim().toLowerCase(),
          subject: `⏰ Cerebrexia '26 — Complete Your Registration, ${safeName}!`,
          html: `
            <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:560px;margin:0 auto;background:#0A0505;color:#f5f0e8;border:1px solid rgba(220,38,38,0.3);border-radius:16px;padding:32px;text-align:center;">
              <img src="${APP_URL}/logo.jpg" alt="Cerebrexia" style="width:80px;border-radius:12px;margin-bottom:16px;" />
              <h1 style="font-size:22px;color:#f5f0e8;margin:0 0 8px;">Hey ${safeName}! 👋</h1>
              <p style="font-size:14px;color:#b0a898;line-height:1.6;margin:0 0 20px;">
                You registered for <strong style="color:#f5f0e8;">Cerebrexia '26</strong> at IGIMS — but your <strong style="color:#DC2626;">₹2,000 Basic Registration (BR) fee</strong> is still pending.
              </p>
              <p style="font-size:14px;color:#b0a898;line-height:1.6;margin:0 0 24px;">
                Complete your payment to lock in your spot for all events, pronites, and exclusive festival perks.
              </p>
              <a href="${APP_URL}/" style="display:inline-block;padding:12px 32px;background:linear-gradient(135deg,#DC2626,#991b1b);color:#fff;text-decoration:none;border-radius:10px;font-weight:700;font-size:14px;letter-spacing:0.5px;">
                LOG IN &amp; PAY NOW &rarr;
              </a>
              <p style="font-size:11px;color:#666;margin:24px 0 0;line-height:1.5;">
                If you have already paid, please disregard this email.<br/>
                Questions? Reply to this email or contact the organising committee.
              </p>
            </div>
          `,
        },
      };
    });

    // 7. Send via pooled Gmail SMTP transporter
    const succeededUsers = [];
    const failedSends = [];
    for (const job of emailJobs) {
      try {
        await transporter.sendMail(job.mailOptions);
        succeededUsers.push(job.user);
      } catch (sendErr) {
        console.error('[send-reminders] Gmail SMTP send error for user', job.user.id, sendErr.message);
        failedSends.push({ id: job.user.id, error: sendErr.message });
      }
    }

    if (succeededUsers.length === 0 && failedSends.length > 0) {
      return res.status(500).json({ error: 'Email dispatch failed', details: failedSends[0].error });
    }

    // 8. Increment reminder_sent_count only for users who were actually emailed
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
      message: 'Reminders sent successfully',
      provider: 'gmail_smtp',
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
