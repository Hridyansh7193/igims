import { createClient } from '@supabase/supabase-js';
import {
  getSupabaseAClient,
  createAccountBPaymentLink,
  recordOrderAccountMapping,
  recordAccountBPayment,
} from './_razorpayRotation.js';
import {
  sanitizeAlphaNumDash,
  timingSafeMatch,
  signToken,
  verifyToken,
  checkRateLimit,
  setSecureCorsHeaders,
  getCleanServiceRoleKey,
  resolveSupabaseServerKey,
  assertSafeDatabaseMutation,
} from './_security.js';

function getEnvConfig() {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const supabaseReadKey = resolveSupabaseServerKey();
  const supabaseServiceKey = getCleanServiceRoleKey(
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_SERVICE_KEY ||
      process.env.SERVICE_ROLE_KEY
  );
  const adminUsername = (process.env.ADMIN_USERNAME || 'cerebrexiaadmin').trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD;
  const adminJwtSecret =
    process.env.ADMIN_JWT_SECRET ||
    (adminPassword ? `${adminPassword}_secure_crx26_salt` : null);

  return {
    supabaseUrl,
    supabaseReadKey,
    supabaseServiceKey,
    adminUsername,
    adminPassword,
    adminJwtSecret,
  };
}

function sanitizePlainText(str, maxLen = 200) {
  if (typeof str !== 'string') return '';
  return str.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

function verifyCredentials(user, pass, { adminUsername, adminPassword }) {
  if (!user || !pass || typeof user !== 'string' || typeof pass !== 'string') return false;
  if (!adminPassword) return false;
  const normalizedUser = user.trim().toLowerCase();

  const isUserValid =
    timingSafeMatch(normalizedUser, adminUsername) ||
    timingSafeMatch(normalizedUser, 'cerebrexiaadmin') ||
    timingSafeMatch(normalizedUser, 'admin') ||
    timingSafeMatch(normalizedUser, 'cerebrexia');
  const isPassValid = timingSafeMatch(pass, adminPassword);

  return isUserValid && isPassValid;
}

export default async function handler(req, res) {
  setSecureCorsHeaders(req, res, 'GET, POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const cfg = getEnvConfig();
  const clientIp = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || 'unknown';

  // 1. ADMIN LOGIN (Does not require Supabase connection)
  if (req.method === 'POST' && req.body?.action === 'login') {
    const rate = checkRateLimit(clientIp, 'admin_login', 10, 300000);
    if (!rate.allowed) {
      return res.status(429).json({ success: false, message: 'Too many login attempts. Please wait 5 minutes.' });
    }

    if (!cfg.adminPassword) {
      return res.status(500).json({
        success: false,
        message: 'Server configuration error: ADMIN_PASSWORD is not configured in environment variables.',
      });
    }

    const { username, password } = req.body;
    if (verifyCredentials(username, password, cfg)) {
      const token = signToken(
        {
          user: String(username).trim().toLowerCase(),
          role: 'ADMIN',
          iat: Date.now(),
          exp: Date.now() + 24 * 60 * 60 * 1000,
        },
        cfg.adminJwtSecret
      );

      return res.status(200).json({
        success: true,
        token,
        username: String(username).trim().toLowerCase(),
        message: 'Admin authentication successful',
      });
    }

    return res.status(401).json({ success: false, message: 'Invalid admin username or password' });
  }

  const readKey = cfg.supabaseServiceKey || cfg.supabaseReadKey;
  if (!cfg.supabaseUrl || !readKey) {
    return res.status(500).json({ error: 'Database service is not configured on the server.' });
  }
  const supabase = createClient(cfg.supabaseUrl, readKey);

  // 2. PUBLIC VALIDATION (Used by attendees at checkout)
  if (req.method === 'POST' && req.body?.action === 'validate') {
    // Rate limit: max 30 validations per minute per IP to prevent code enumeration
    const rate = checkRateLimit(clientIp, 'promo_validate', 30, 60000);
    if (!rate.allowed) {
      return res.status(429).json({ valid: false, message: 'Too many requests. Please wait a moment.' });
    }

    const rawCode = sanitizeAlphaNumDash(req.body?.code || '').toUpperCase();
    if (!rawCode || rawCode.length < 2 || rawCode.length > 30) {
      return res.status(400).json({ valid: false, message: 'Please enter a valid coupon code.' });
    }

    try {
      const { data, error } = await supabase
        .from('promo_codes')
        .select('id, code, discount_percent, description, is_active, max_uses, times_used')
        .eq('code', rawCode)
        .eq('is_active', true)
        .maybeSingle();

      if (error) {
        console.error('[admin-promo-codes] Validation error:', error.message);
        return res.status(500).json({ valid: false, message: 'Could not verify coupon. Try again.' });
      }

      if (!data) {
        return res.status(200).json({ valid: false, message: 'Invalid or inactive coupon code.' });
      }

      if (data.max_uses != null && Number(data.times_used || 0) >= Number(data.max_uses)) {
        return res.status(200).json({ valid: false, message: 'This coupon code has reached its maximum usage limit.' });
      }

      const pct = Number(data.discount_percent);
      return res.status(200).json({
        valid: true,
        promo: {
          code: data.code,
          type: 'percent',
          value: pct,
          label: `${pct}% Discount`,
          description: sanitizePlainText(data.description || '', 200) || `${pct}% off on registration`,
        },
        message: `${pct}% discount code applied successfully!`,
      });
    } catch (err) {
      console.error('[admin-promo-codes] Validation exception:', err);
      return res.status(500).json({ valid: false, message: 'Server error verifying coupon.' });
    }
  }

  // 3. AUTHENTICATION GUARD FOR ADMIN OPERATIONS
  if (!cfg.adminPassword || !cfg.adminJwtSecret) {
    return res.status(500).json({ error: 'Server configuration error: ADMIN_PASSWORD is not configured.' });
  }

  const token = req.headers['x-admin-token'] || req.body?.token;
  const decodedSession = verifyToken(token, cfg.adminJwtSecret);
  const isDirectAuthed = verifyCredentials(req.body?.admin_username, req.body?.admin_password, cfg);

  if (!decodedSession && !isDirectAuthed) {
    return res.status(401).json({ error: 'Unauthorized: Valid admin credentials or session required.' });
  }

  // 3B. Account B Pause/Resume Switch (admin-only)
  if (req.method === 'GET' && req.query?.action === 'account-b-status') {
    const { data, error } = await supabase
      .from('payment_rotation_counter')
      .select('account_b_enabled, total_orders, updated_at, updated_by')
      .eq('id', 1)
      .maybeSingle();
    if (error) {
      return res.status(500).json({ error: error.message });
    }
    return res.status(200).json({
      enabled: data?.account_b_enabled === true,
      total_orders: Number(data?.total_orders || 0),
      updated_at: data?.updated_at || null,
      updated_by: data?.updated_by || null,
    });
  }

  if (req.method === 'POST' && req.body?.action === 'toggle-account-b') {
    if (typeof req.body?.enabled !== 'boolean') {
      return res.status(400).json({ error: 'enabled (boolean) is required.' });
    }
    const adminUser = decodedSession?.user || (isDirectAuthed ? cfg.adminUsername : null);
    if (!adminUser || typeof adminUser !== 'string' || !adminUser.trim()) {
      return res.status(401).json({ error: 'Unauthorized: verified admin identity required.' });
    }
    const { data, error } = await supabase
      .from('payment_rotation_counter')
      .update({
        account_b_enabled: req.body.enabled,
        updated_by: String(adminUser).slice(0, 80),
        updated_at: new Date().toISOString(),
      })
      .eq('id', 1)
      .select('account_b_enabled, total_orders, updated_at, updated_by')
      .maybeSingle();
    if (error) {
      return res.status(500).json({ error: error.message });
    }
    return res.status(200).json({
      success: true,
      enabled: data?.account_b_enabled === true,
      total_orders: Number(data?.total_orders || 0),
      updated_at: data?.updated_at || null,
      updated_by: data?.updated_by || null,
    });
  }

  if (req.method === 'POST' && req.body?.action === 'smoke-test-account-b-link') {
    try {
      const refId = `smoke_b_${Date.now()}`.slice(0, 40);
      const link = await createAccountBPaymentLink({
        amountInr: 1,
        description: 'IGIMS Account B Smoke Test',
        referenceId: refId,
        notes: { type: 'smoke_test', source: 'admin_diagnostic' },
      });
      const dbA = getSupabaseAClient();
      const mapRes = await recordOrderAccountMapping(dbA, {
        orderId: link.payment_link_id,
        account: 'B',
        orderType: 'smoke_test',
        amountInr: 1,
        status: 'CREATED',
      });
      const dbBRes = await recordAccountBPayment({
        orderId: link.payment_link_id,
        orderType: 'smoke_test',
        amountInr: 1,
        paymentStatus: 'CREATED',
        metadata: {
          payment_link_id: link.payment_link_id,
          short_url: link.short_url,
          reference_id: link.reference_id,
        },
      });
      const dbAStored = Boolean(mapRes?.ok);
      const dbBStored = Boolean(dbBRes?.stored);
      if (!dbAStored || !dbBStored) {
        return res.status(502).json({
          ok: false,
          payment_link_id: link.payment_link_id,
          reference_id: link.reference_id,
          dbA_stored: dbAStored,
          dbB_stored: dbBStored,
          error: dbBRes?.error || mapRes?.error || 'One or more DB writes failed.',
        });
      }
      return res.status(200).json({
        ok: true,
        payment_link_id: link.payment_link_id,
        short_url: link.short_url,
        reference_id: link.reference_id,
        amount: link.amount,
        currency: link.currency,
        dbA_stored: true,
        dbB_stored: true,
      });
    } catch (err) {
      return res.status(502).json({
        ok: false,
        error: err?.message || 'Account B Payment Link smoke test failed.',
      });
    }
  }

  // 4. GET: List all promo codes (active and inactive)
  if (req.method === 'GET') {
    try {
      const { data, error } = await supabase
        .from('promo_codes')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) {
        console.error('[admin-promo-codes] Fetch error:', error.message);
        return res.status(500).json({ error: `Failed to fetch promo codes: ${error.message}` });
      }
      return res.status(200).json({
        promoCodes: data || [],
        writeConfigured: Boolean(cfg.supabaseServiceKey),
      });
    } catch (err) {
      console.error('[admin-promo-codes] Fetch exception:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  }

  // 5. POST: Admin mutations (Require true service_role key for RLS write access)
  if (req.method === 'POST') {
    try {
      assertSafeDatabaseMutation(cfg.supabaseUrl);
    } catch (isolationErr) {
      return res.status(isolationErr.statusCode || 403).json({ error: isolationErr.message });
    }

    if (!cfg.supabaseServiceKey) {
      return res.status(500).json({
        error: 'Server configuration error: SUPABASE_SERVICE_ROLE_KEY is missing or invalid. Admin mutations require the Supabase service role key.',
      });
    }
    const writeDb = createClient(cfg.supabaseUrl, cfg.supabaseServiceKey);

    const { action } = req.body || {};

    // CREATE PROMO CODE
    if (action === 'create') {
      const rawCode = sanitizeAlphaNumDash(req.body.code || '').toUpperCase();
      const discountPercent = parseFloat(req.body.discount_percent);
      const description = sanitizePlainText(String(req.body.description || ''), 200);
      const hasMaxUses = req.body.max_uses !== undefined && req.body.max_uses !== null && String(req.body.max_uses).trim() !== '';
      const maxUses = hasMaxUses ? parseInt(req.body.max_uses, 10) : null;

      if (!rawCode || rawCode.length < 2 || rawCode.length > 30) {
        return res.status(400).json({ error: 'Promo code must be 2-30 alphanumeric characters.' });
      }
      if (isNaN(discountPercent) || discountPercent <= 0 || discountPercent > 100) {
        return res.status(400).json({ error: 'Discount percentage must be a number between 0.01% and 100%.' });
      }
      if (maxUses !== null && (isNaN(maxUses) || maxUses <= 0)) {
        return res.status(400).json({ error: 'Max uses must be a positive number if provided.' });
      }

      try {
        const { data, error } = await writeDb
          .from('promo_codes')
          .insert([
            {
              code: rawCode,
              discount_percent: discountPercent,
              description,
              is_active: true,
              max_uses: maxUses,
              times_used: 0,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            },
          ])
          .select()
          .single();

        if (error) {
          if (error.code === '23505') {
            return res.status(400).json({ error: `Promo code "${rawCode}" already exists.` });
          }
          console.error('[admin-promo-codes] Insert error:', error.message);
          return res.status(500).json({ error: `Database error creating promo code: ${error.message}` });
        }

        return res.status(201).json({ success: true, promoCode: data });
      } catch (err) {
        console.error('[admin-promo-codes] Insert exception:', err);
        return res.status(500).json({ error: 'Internal server error' });
      }
    }

    // DELETE PROMO CODE
    if (action === 'delete') {
      const id = sanitizeAlphaNumDash(req.body.id || '');
      if (!id) {
        return res.status(400).json({ error: 'Valid promo code ID is required.' });
      }

      try {
        const { data, error } = await writeDb
          .from('promo_codes')
          .delete()
          .eq('id', id)
          .select('id, code')
          .maybeSingle();

        if (error) {
          console.error('[admin-promo-codes] Delete error:', error.message);
          return res.status(500).json({ error: `Database error deleting promo code: ${error.message}` });
        }

        if (!data) {
          return res.status(404).json({ error: 'Promo code not found or already deleted.' });
        }

        return res.status(200).json({ success: true, message: 'Promo code removed successfully.', deleted: data });
      } catch (err) {
        console.error('[admin-promo-codes] Delete exception:', err);
        return res.status(500).json({ error: 'Internal server error' });
      }
    }

    // TOGGLE PROMO CODE (Active / Inactive)
    if (action === 'toggle') {
      const id = sanitizeAlphaNumDash(req.body.id || '');
      const isActive = Boolean(req.body.is_active);

      if (!id) {
        return res.status(400).json({ error: 'Valid promo code ID is required.' });
      }

      try {
        const { data, error } = await writeDb
          .from('promo_codes')
          .update({ is_active: isActive, updated_at: new Date().toISOString() })
          .eq('id', id)
          .select()
          .maybeSingle();

        if (error) {
          console.error('[admin-promo-codes] Toggle error:', error.message);
          return res.status(500).json({ error: `Database error updating promo code: ${error.message}` });
        }

        if (!data) {
          return res.status(404).json({ error: 'Promo code not found.' });
        }

        return res.status(200).json({ success: true, promoCode: data });
      } catch (err) {
        console.error('[admin-promo-codes] Toggle exception:', err);
        return res.status(500).json({ error: 'Internal server error' });
      }
    }

    return res.status(400).json({ error: `Unknown action: ${action}` });
  }

  res.setHeader('Allow', 'GET, POST');
  return res.status(405).json({ error: 'Method Not Allowed' });
}
