import { escapeHtml } from './_security.js';

export const MARKETING_PROMO_CODE = 'JEEVANDAN';
export const MARKETING_EMAIL_SUBJECT =
  "Cerebrexia '26 Lineup Out (Akhil Sachdeva, Asees Kaur, Darshan Raval) — Complete Your Registration with JEEVANDAN";
export const MARKETING_PROMO_CAPTION =
  'Apply this exclusive access code at checkout when completing your delegate registration.';

/**
 * Resolves Resend credentials for production bulk/cron dispatch.
 * Refuses the sandbox sender `onboarding@resend.dev` so external sends never silently 403.
 */
export function getResendConfig() {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  const from = (process.env.RESEND_FROM_EMAIL || '').trim();
  const isSandboxSender = from.toLowerCase().includes('onboarding@resend.dev');
  return {
    apiKey,
    from,
    configured: Boolean(apiKey && from && !isSandboxSender),
  };
}

/**
 * Renders the Cerebrexia '26 JEEVANDAN marketing email HTML with escaped user fields.
 */
export function buildJeevandanMarketingHtml({
  firstName = 'Delegate',
  appUrl = 'https://www.cerebrexiaigims.com',
  promoCode = MARKETING_PROMO_CODE,
  promoCaption = MARKETING_PROMO_CAPTION,
} = {}) {
  const baseUrl = String(appUrl || 'https://www.cerebrexiaigims.com').replace(/\/+$/, '');
  const safeName = escapeHtml(String(firstName || '').trim()) || 'Delegate';
  const safeCode = escapeHtml(promoCode);
  const safeCaption = escapeHtml(promoCaption);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Cerebrexia '26 — Complete Your Basic Registration</title>
</head>
<body style="margin:0;padding:0;background-color:#f4f4f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1f2937;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">
    Official Lineup Out: Akhil Sachdeva (18 Dec), Asees Kaur (19 Dec) &amp; Darshan Raval (20 Dec). Use code ${safeCode} at checkout.
  </div>

  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f4f4f7;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background-color:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">

          <!-- Header: Cerebrexia Logo + Pending Action Badge -->
          <tr>
            <td align="center" style="padding:28px 24px 16px;">
              <img src="${baseUrl}/logo.jpg"
                   alt="Cerebrexia '26"
                   width="120"
                   style="display:block;width:120px;max-width:120px;height:auto;border:0;border-radius:12px;margin:0 auto 14px;" />
              <div style="font-size:13px;font-weight:700;color:#111827;margin-bottom:10px;">
                Cerebrexia &rsquo;26
              </div>
              <span style="display:inline-block;padding:6px 14px;border-radius:6px;background-color:#fef2f2;border:1px solid #fecaca;color:#b91c1c;font-size:11px;font-weight:700;letter-spacing:0.8px;text-transform:uppercase;">
                &#9888; STATUS: PENDING ACTION
              </span>
            </td>
          </tr>

          <!-- Main Body -->
          <tr>
            <td style="padding:8px 32px 24px;">
              <h2 style="margin:0 0 12px;font-size:20px;color:#111827;">Hi ${safeName},</h2>
              <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#4b5563;">
                The wait is over. We have officially unlocked the artist lineup, and this year, we are going bigger than ever.
              </p>

              <!-- Official Lineup Box -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f9fafb;border-left:4px solid #4f46e5;margin:0 0 20px;">
                <tr>
                  <td style="padding:16px 18px;">
                    <div style="font-size:11px;font-weight:700;letter-spacing:1px;color:#6b7280;text-transform:uppercase;margin-bottom:10px;">
                      OFFICIAL LINEUP CONFIRMED
                    </div>
                    <div style="font-size:16px;font-weight:800;color:#111827;line-height:1.55;">
                      <span style="color:#4f46e5;">18 DEC:</span> AKHIL SACHDEVA<br />
                      <span style="color:#4f46e5;">19 DEC:</span> ASEES KAUR<br />
                      <span style="color:#4f46e5;">20 DEC:</span> DARSHAN RAVAL
                    </div>
                  </td>
                </tr>
              </table>

              <p style="margin:0 0 10px;font-size:14.5px;line-height:1.6;color:#374151;">
                Your profile is active, but you do not have a valid <strong>Delegate ID</strong>. Without this, you are missing out on:
              </p>
              <ul style="margin:0 0 22px;padding-left:20px;font-size:14px;line-height:1.8;color:#4b5563;">
                <li>Access to <strong>all Cerebrexia events</strong></li>
                <li><strong>Bus Transportation</strong> on designated IGIMS Patna routes</li>
                <li>Eligibility for in-campus accommodation facilities</li>
                <li>Participation in Arm Wrestling, Dare to Dart &amp; Push-up Challenge</li>
                <li>Audience viewership across <strong>all events</strong></li>
              </ul>

              <!-- Exclusive Promo Code Box -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f5f3ff;border:2px dashed #6d28d9;border-radius:10px;margin:0 0 22px;">
                <tr>
                  <td align="center" style="padding:20px 16px;">
                    <div style="font-size:11px;font-weight:700;letter-spacing:1px;color:#5b21b6;text-transform:uppercase;margin-bottom:10px;">
                      YOUR EXCLUSIVE ACCESS CODE
                    </div>
                    <div style="display:inline-block;background-color:#ffffff;padding:10px 28px;border-radius:6px;font-size:24px;font-weight:800;letter-spacing:4px;color:#4c1d95;">
                      ${safeCode}
                    </div>
                    <div style="font-size:13px;color:#5b21b6;margin-top:10px;">
                      ${safeCaption}
                    </div>
                  </td>
                </tr>
              </table>

              <!-- Primary CTA -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td align="center" style="padding:4px 0 8px;">
                    <a href="${baseUrl}/events"
                       style="display:inline-block;background-color:#4f46e5;color:#ffffff;text-decoration:none;font-size:15px;font-weight:700;padding:13px 28px;border-radius:8px;">
                      Complete Basic Registration &rarr;
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Divider -->
          <tr>
            <td style="padding:0 32px;">
              <hr style="border:0;border-top:1px solid #e5e7eb;margin:0;" />
            </td>
          </tr>

          <!-- Title Sponsor Footer -->
          <tr>
            <td style="padding:24px 32px 28px;">
              <div style="font-size:11px;font-weight:700;letter-spacing:1.2px;color:#9ca3af;text-transform:uppercase;margin-bottom:12px;">
                TITLE SPONSOR
              </div>
              <a href="https://jeevandanhealth.org/" target="_blank" style="text-decoration:none;">
                <img src="${baseUrl}/title-sponsor.jpg"
                     alt="Jeevandan Health"
                     width="180"
                     style="display:block;width:180px;max-width:180px;height:auto;border:0;border-radius:10px;margin-bottom:14px;" />
              </a>
              <p style="margin:0 0 12px;font-size:14px;line-height:1.6;font-style:italic;color:#4b5563;">
                &ldquo;It gives me immense pride to welcome you to Jeevandan Health, a place where healing is not just a mission, but a heartfelt promise. We are proud to power Cerebrexia &rsquo;26.&rdquo;
              </p>
              <div style="font-size:13.5px;font-weight:700;color:#111827;">Dr. Prashant Kumar</div>
              <div style="font-size:12.5px;color:#6b7280;">Director, Jeevandan Health</div>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * Sends a batch of emails via Resend's /emails/batch endpoint (max 100 payloads per call).
 */
export async function sendResendBatch(apiKey, payloads) {
  const res = await fetch('https://api.resend.com/emails/batch', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payloads),
  });

  const text = await res.text();
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch (_) {}

  if (!res.ok) {
    const err = new Error(`Resend API error (${res.status}): ${json?.message || text || 'Unknown error'}`);
    err.status = res.status;
    throw err;
  }
  return json;
}

/**
 * Sends a single email via Resend's /emails endpoint.
 */
export async function sendResendSingle(apiKey, payload) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const text = await res.text();
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch (_) {}

  if (!res.ok) {
    const err = new Error(`Resend API error (${res.status}): ${json?.message || text || 'Unknown error'}`);
    err.status = res.status;
    throw err;
  }
  return json;
}
