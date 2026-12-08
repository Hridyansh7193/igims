import { createClient } from '@supabase/supabase-js';
import {
  escapeHtml,
  timingSafeMatch,
  verifyToken,
  checkRateLimit,
  setSecureCorsHeaders,
  resolveSupabaseServerKey,
  isSheetsSyncEnabled,
} from './_security.js';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SUPABASE_KEY = resolveSupabaseServerKey();

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const ADMIN_JWT_SECRET = process.env.ADMIN_JWT_SECRET || (ADMIN_PASSWORD ? `${ADMIN_PASSWORD}_secure_crx26_salt` : null);

let configuredWebhookUrl = process.env.GOOGLE_SHEETS_WEBHOOK_URL || null;

export default async function handler(req, res) {
  setSecureCorsHeaders(req, res, 'GET, POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const clientIp = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || 'unknown';

  // Rate limit: 60 requests per minute
  const rate = checkRateLimit(clientIp, 'sheets_sync', 60, 60000);
  if (!rate.allowed) {
    return res.status(429).json({ success: false, error: 'Rate limit exceeded. Please wait a moment.' });
  }

  // GET: Return current webhook status
  if (req.method === 'GET') {
    const activeUrl = process.env.GOOGLE_SHEETS_WEBHOOK_URL || configuredWebhookUrl;
    const syncEnabled = isSheetsSyncEnabled() && Boolean(activeUrl);
    return res.status(200).json({
      configured: Boolean(activeUrl),
      hasEnvUrl: Boolean(process.env.GOOGLE_SHEETS_WEBHOOK_URL),
      syncEnabled,
      webhookUrl: activeUrl ? activeUrl.slice(0, 30) + '...' : null,
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  // Safety check: block synchronization if disabled in current environment (default disabled in Preview)
  if (!isSheetsSyncEnabled()) {
    return res.status(403).json({
      success: false,
      error: 'Google Sheets synchronization is disabled on this deployment (GOOGLE_SHEETS_SYNC_ENABLED is not enabled).',
    });
  }

  if (!SUPABASE_URL || !SUPABASE_KEY) {
    return res.status(500).json({ success: false, error: 'Database service is not configured on the server.' });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
  const { action, webhookUrl, type, data } = req.body || {};
  let targetUrl = process.env.GOOGLE_SHEETS_WEBHOOK_URL || webhookUrl || configuredWebhookUrl;

  // ACTION 1: Set / Update Webhook URL (Admin only)
  if (action === 'SET_WEBHOOK_URL') {
    const token = req.headers['x-admin-token'] || req.body?.token;
    const isAuthed = verifyToken(token, ADMIN_JWT_SECRET) || (ADMIN_PASSWORD && timingSafeMatch(req.body?.admin_password, ADMIN_PASSWORD));
    if (!isAuthed) {
      return res.status(401).json({ error: 'Admin authorization required.' });
    }

    if (!webhookUrl || typeof webhookUrl !== 'string' || !webhookUrl.startsWith('https://script.google.com/')) {
      return res.status(400).json({ error: 'Invalid Google Apps Script Web App URL. Must start with https://script.google.com/' });
    }

    configuredWebhookUrl = webhookUrl.trim();
    return res.status(200).json({ success: true, message: 'Google Sheets webhook URL updated successfully.' });
  }

  // ACTION 2: Test Connection (Admin only)
  if (action === 'TEST_CONNECTION') {
    const token = req.headers['x-admin-token'] || req.body?.token;
    const isAuthed = verifyToken(token, ADMIN_JWT_SECRET) || (ADMIN_PASSWORD && timingSafeMatch(req.body?.admin_password, ADMIN_PASSWORD));
    if (!isAuthed) {
      return res.status(401).json({ error: 'Admin authorization required.' });
    }
    if (!targetUrl) {
      return res.status(400).json({ success: false, error: 'No Google Sheets webhook URL configured yet.' });
    }
    try {
      const resp = await fetch(targetUrl);
      const text = await resp.text();
      return res.status(200).json({
        success: resp.ok,
        status: resp.status,
        response: text.slice(0, 300),
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to connect to Google Sheets: ' + err.message });
    }
  }

  // ACTION 3: Batch Sync / Export All (Admin only)
  if (action === 'SYNC_ALL' || action === 'EXPORT_ALL') {
    const token = req.headers['x-admin-token'] || req.body?.token;
    const isAuthed = verifyToken(token, ADMIN_JWT_SECRET) || (ADMIN_PASSWORD && timingSafeMatch(req.body?.admin_password, ADMIN_PASSWORD));
    if (!isAuthed) {
      return res.status(401).json({ error: 'Admin authorization required.' });
    }

    if (!targetUrl) {
      return res.status(400).json({ error: 'Google Sheets webhook URL is not configured.' });
    }

    try {
      let participants = [];
      let basicRegs = [];
      let sports = [];
      let cultural = [];
      let formResponses = [];
      let tickets = [];
      let accommodations = [];

      // Try RPC first (bypasses RLS safely if function created in Supabase)
      const { data: rpcData, error: rpcErr } = await supabase.rpc('get_all_fest_data_for_sheets');
      if (!rpcErr && rpcData && typeof rpcData === 'object') {
        participants = rpcData.participants || [];
        basicRegs = rpcData.basic_registrations || [];
        sports = rpcData.sports_registrations || [];
        cultural = rpcData.cultural_registrations || [];
        formResponses = rpcData.event_form_responses || [];
        tickets = rpcData.tickets || [];
        const { data: accData } = await supabase
          .from('accommodation_bookings')
          .select('*')
          .order('created_at', { ascending: false });
        accommodations = accData || [];
      } else {
        // Fallback to direct table queries
        const [pRes, brRes, sRes, cRes, efrRes, tktRes, accRes] = await Promise.all([
          supabase.from('participants').select('*'),
          supabase.from('basic_registrations').select('*'),
          supabase.from('sports_registrations').select('*'),
          supabase.from('cultural_registrations').select('*'),
          supabase.from('event_form_responses').select('*'),
          supabase.from('tickets').select('*'),
          supabase.from('accommodation_bookings').select('*').order('created_at', { ascending: false }),
        ]);

        participants = pRes.data || [];
        basicRegs = brRes.data || [];
        sports = sRes.data || [];
        cultural = cRes.data || [];
        formResponses = efrRes.data || [];
        tickets = tktRes.data || [];
        accommodations = accRes.data || [];
      }

      // Map participant IDs & emails for fast lookup
      const pMap = new Map();
      participants.forEach((p) => {
        pMap.set(p.user_id, p);
        if (p.id) pMap.set(p.id, p);
      });

      // Map form responses by user_id + event_name
      const efrMap = new Map();
      formResponses.forEach((f) => {
        efrMap.set(`${f.user_id}_${f.event_name}`, f);
      });

      // Map tickets by user_id
      const ticketsByUser = new Map();
      tickets.forEach((t) => {
        const arr = ticketsByUser.get(t.user_id) || [];
        arr.push(t);
        ticketsByUser.set(t.user_id, arr);
      });

      // 1. Format Participants List
      const formattedParticipants = participants.map((p) => {
        const uTickets = ticketsByUser.get(p.user_id) || [];
        const uSports = sports.filter((s) => s.user_id === p.user_id).map((s) => s.event_name);
        const uCultural = cultural.filter((c) => c.user_id === p.user_id).map((c) => c.event_name);
        return {
          ...p,
          sports: uSports,
          cultural: uCultural,
          events_count: uSports.length + uCultural.length,
          ticket_numbers: uTickets.map((t) => t.ticket_number).join(', '),
        };
      });

      // 2. Format Basic Registrations
      const formattedBR = basicRegs.map((br) => {
        const p = pMap.get(br.user_id) || {};
        const brTickets = (ticketsByUser.get(br.user_id) || []).filter((t) => t.pass_type?.includes('BASIC') || t.pass_type?.includes('CONCERT'));
        return {
          ...br,
          first_name: p.first_name || '',
          last_name: p.last_name || p.surname || '',
          user_email: p.email || br.user_email || '',
          phone_number: p.phone_number || br.phone_number || '',
          college_name: p.college_name || br.college_name || '',
          tickets: brTickets,
        };
      });

      // 3. Format Sports Registrations
      const formattedSports = sports.map((s) => {
        const p = pMap.get(s.user_id) || {};
        const fr = efrMap.get(`${s.user_id}_${s.event_name}`);
        const evTickets = (ticketsByUser.get(s.user_id) || []).filter((t) => t.metadata?.event_name === s.event_name);
        return {
          ...s,
          candidate_name: `${p.first_name || ''} ${p.last_name || p.surname || ''}`.trim() || 'Candidate',
          email: p.email || '',
          phone_number: p.phone_number || '',
          college_name: p.college_name || '',
          ticket_number: evTickets.map((t) => t.ticket_number).join(', '),
          form_answers: fr?.answers || [],
          form_label: fr?.form_label || '',
        };
      });

      // 4. Format Cultural Registrations
      const formattedCultural = cultural.map((c) => {
        const p = pMap.get(c.user_id) || {};
        const fr = efrMap.get(`${c.user_id}_${c.event_name}`);
        const evTickets = (ticketsByUser.get(c.user_id) || []).filter((t) => t.metadata?.event_name === c.event_name);
        return {
          ...c,
          candidate_name: `${p.first_name || ''} ${p.last_name || p.surname || ''}`.trim() || 'Candidate',
          email: p.email || '',
          phone_number: p.phone_number || '',
          college_name: p.college_name || '',
          ticket_number: evTickets.map((t) => t.ticket_number).join(', '),
          form_answers: fr?.answers || [],
          form_label: fr?.form_label || '',
        };
      });

      // Dispatch Batch to Google Apps Script
      const sheetPayload = {
        action: 'BATCH_SYNC',
        participants: formattedParticipants,
        basicRegistrations: formattedBR,
        sportsRegistrations: formattedSports,
        culturalRegistrations: formattedCultural,
        accommodationBookings: accommodations,
      };

      const gResp = await fetch(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sheetPayload),
      });

      const gResult = await gResp.json();
      return res.status(200).json({
        success: true,
        message: 'All Google Sheets synced successfully (including accommodations)!',
        stats: {
          participants: formattedParticipants.length,
          basicRegistrations: formattedBR.length,
          sportsRegistrations: formattedSports.length,
          culturalRegistrations: formattedCultural.length,
          accommodationBookings: accommodations.length,
        },
        googleResult: gResult,
      });
    } catch (err) {
      console.error('[sync-google-sheets] Batch export error:', err);
      return res.status(500).json({ success: false, error: err.message });
    }
  }

  // ACTION 4: Single Record Sync (Automatic Live Sync)
  if (!targetUrl) {
    // If webhook URL isn't configured, silently accept to avoid breaking user checkout flows
    return res.status(200).json({ success: true, queued: false, notice: 'Google Sheets webhook URL not configured' });
  }

  try {
    let enrichedData = { ...data };

    // If candidate contact info is missing, enrich it from `participants`
    if (enrichedData.user_id && (!enrichedData.email || !enrichedData.candidate_name)) {
      try {
        const { data: p } = await supabase
          .from('participants')
          .select('*')
          .eq('user_id', enrichedData.user_id)
          .maybeSingle();
        if (p) {
          enrichedData.email = enrichedData.email || p.email;
          enrichedData.phone_number = enrichedData.phone_number || p.phone_number;
          enrichedData.college_name = enrichedData.college_name || p.college_name;
          enrichedData.candidate_name = enrichedData.candidate_name || `${p.first_name || ''} ${p.last_name || p.surname || ''}`.trim();
        }
      } catch (_) {}
    }

    const payloadToForward = {
      action: 'SYNC_RECORD',
      type: type || 'ALL_PARTICIPANTS',
      data: enrichedData,
    };

    const gRes = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payloadToForward),
    });

    const gData = await gRes.json();
    return res.status(200).json({ success: true, googleResponse: gData });
  } catch (err) {
    console.warn('[sync-google-sheets] Single sync error:', err.message);
    return res.status(200).json({ success: false, error: err.message });
  }
}
