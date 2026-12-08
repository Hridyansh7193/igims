import { assertSafeDatabaseMutation } from './_security.js';
import { getAccountCredentials, isAccountBConfigured } from './_razorpayRotation.js';
import { buildAuthUserEmailMap, finalizeBasicRegistration } from './_finalizeBasicRegistration.js';
import { finalizeAccommodationBooking, isAccommodationOrderOrPayment } from './_finalizeAccommodation.js';
import { createGmailTransporter, getGmailConfig } from './_email.js';

function basicAuthHeader(keyId, keySecret) {
  return `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;
}

/**
 * Fetches captured Razorpay payments across Account A and (if configured) Account B.
 */
export async function fetchAllCapturedRazorpayPayments({ maxPerAccount = 400 } = {}) {
  const accountsToScan = [];
  const credsA = getAccountCredentials('A');
  if (!credsA.error && credsA.keyId && credsA.keySecret) {
    accountsToScan.push({ account: 'A', authHeader: basicAuthHeader(credsA.keyId, credsA.keySecret) });
  }
  if (isAccountBConfigured()) {
    const credsB = getAccountCredentials('B');
    if (!credsB.error && credsB.keyId && credsB.keySecret) {
      accountsToScan.push({ account: 'B', authHeader: basicAuthHeader(credsB.keyId, credsB.keySecret) });
    }
  }

  if (accountsToScan.length === 0) {
    throw new Error(credsA.error || 'Razorpay credentials are not configured on the server.');
  }

  const allPayments = [];
  const seenIds = new Set();
  const warnings = [];

  for (const acc of accountsToScan) {
    let skip = 0;
    const pageSize = 100;
    while (skip < maxPerAccount) {
      const url = `https://api.razorpay.com/v1/payments?count=${pageSize}&skip=${skip}`;
      const resp = await fetch(url, { headers: { Authorization: acc.authHeader } });
      if (!resp.ok) {
        const text = await resp.text();
        const msg = `Razorpay Account ${acc.account} lookup failed (${resp.status}): ${text.slice(0, 160)}`;
        if (acc.account === 'A') throw new Error(msg);
        warnings.push(msg);
        break;
      }
      const data = await resp.json();
      const items = Array.isArray(data?.items) ? data.items : [];
      for (const p of items) {
        if (!p?.id || seenIds.has(p.id)) continue;
        seenIds.add(p.id);
        allPayments.push({
          ...p,
          _account: acc.account,
          _authHeader: acc.authHeader,
        });
      }
      if (items.length < pageSize) break;
      skip += pageSize;
    }
  }

  return {
    payments: allPayments,
    captured: allPayments.filter((p) => p.status === 'captured'),
    warnings,
  };
}

function isBrPassTicket(ticket) {
  const pt = String(ticket?.pass_type || '').toUpperCase();
  const tn = String(ticket?.ticket_number || '').toUpperCase();
  return !pt || pt.includes('BASIC') || pt.includes('CONCERT') || tn.startsWith('CRX26-BR-');
}

function safeNotesObject(val) {
  return val && typeof val === 'object' && !Array.isArray(val) ? val : {};
}

async function fetchOrderWithAuth(orderId, authHeader) {
  if (!orderId || !authHeader) return null;
  try {
    const r = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(orderId)}`, {
      headers: { Authorization: authHeader },
    });
    return r.ok ? await r.json() : null;
  } catch (_) {
    return null;
  }
}

/**
 * Loads DB A + DB B state, reconciles every captured Razorpay payment against:
 *   1. `accommodation_bookings` (missing accommodation records)
 *   2. `tickets` / `basic_registrations` / `payment_reconciliations` (wrongly issued BRs, missing BRs, group-size mismatches)
 * Optionally fixes missing accommodations, removes wrongly issued BR tickets for non-BR payments, and recovers missing BRs.
 */
export async function runAccommodationAndBrAudit({
  dbA,
  dbB = null,
  fix = false,
  fixScope = 'all',
  maxBrRecoveriesPerRun = 10,
} = {}) {
  if (!dbA) throw new Error('Primary database client unavailable.');
  if (fix) {
    assertSafeDatabaseMutation(dbA?.supabaseUrl || process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL);
    if (dbB) {
      assertSafeDatabaseMutation(dbB?.supabaseUrl);
    }
  }

  const [
    rzpResult,
    accResA,
    tktResA,
    brResA,
    partResA,
    recResA,
    evtResA,
    ordMapResA,
    pbResA,
    tktResB,
    brResB,
    partResB,
    recResB,
    evtResB,
    accPayResB,
  ] = await Promise.all([
    fetchAllCapturedRazorpayPayments({ maxPerAccount: 400 }),
    dbA.from('accommodation_bookings').select('*').order('created_at', { ascending: false }),
    dbA.from('tickets').select('*').order('created_at', { ascending: false }),
    dbA.from('basic_registrations').select('*'),
    dbA.from('participants').select('*'),
    dbA.from('payment_reconciliations').select('*'),
    dbA.from('event_payments').select('*'),
    dbA.from('razorpay_order_accounts').select('*'),
    dbA.from('portal_bookings').select('*'),
    dbB ? dbB.from('tickets').select('*').order('created_at', { ascending: false }) : Promise.resolve({ data: [] }),
    dbB ? dbB.from('basic_registrations').select('*') : Promise.resolve({ data: [] }),
    dbB ? dbB.from('participants').select('*') : Promise.resolve({ data: [] }),
    dbB ? dbB.from('payment_reconciliations').select('*') : Promise.resolve({ data: [] }),
    dbB ? dbB.from('event_payments').select('*') : Promise.resolve({ data: [] }),
    dbB ? dbB.from('account_b_payments').select('*') : Promise.resolve({ data: [] }),
  ]);

  const accommodations = Array.isArray(accResA?.data) ? accResA.data : [];
  const ticketsA = (Array.isArray(tktResA?.data) ? tktResA.data : []).map((t) => ({ ...t, _db: 'A' }));
  const ticketsB = (Array.isArray(tktResB?.data) ? tktResB.data : []).map((t) => ({ ...t, _db: 'B' }));
  const allTickets = [...ticketsA, ...ticketsB];

  const reconciliations = [
    ...(Array.isArray(recResA?.data) ? recResA.data : []).map((r) => ({ ...r, _db: 'A' })),
    ...(Array.isArray(recResB?.data) ? recResB.data : []).map((r) => ({ ...r, _db: 'B' })),
  ];

  const eventPayments = [
    ...(Array.isArray(evtResA?.data) ? evtResA.data : []),
    ...(Array.isArray(evtResB?.data) ? evtResB.data : []),
  ];

  const orderMapByOrderId = new Map();
  for (const row of ordMapResA?.data || []) {
    if (row.razorpay_order_id) orderMapByOrderId.set(row.razorpay_order_id, row);
  }
  const accBByOrderId = new Map();
  const accBByPaymentId = new Map();
  for (const row of accPayResB?.data || []) {
    if (row.razorpay_order_id) accBByOrderId.set(row.razorpay_order_id, row);
    if (row.razorpay_payment_id) accBByPaymentId.set(row.razorpay_payment_id, row);
  }

  const accByPayId = new Map();
  const accByOrderId = new Map();
  for (const a of accommodations) {
    if (a.razorpay_payment_id) accByPayId.set(a.razorpay_payment_id, a);
    if (a.razorpay_order_id) accByOrderId.set(a.razorpay_order_id, a);
  }

  const eventByPayId = new Map();
  const eventByOrderId = new Map();
  for (const e of eventPayments) {
    if (e.razorpay_payment_id) eventByPayId.set(e.razorpay_payment_id, e);
    if (e.razorpay_order_id) eventByOrderId.set(e.razorpay_order_id, e);
  }

  const brTicketsByPayId = new Map();
  const ticketNumberCounts = new Map();
  for (const t of allTickets) {
    if (t.ticket_number) {
      ticketNumberCounts.set(t.ticket_number, (ticketNumberCounts.get(t.ticket_number) || 0) + 1);
    }
    if (!isBrPassTicket(t)) continue;
    const payId = String(t.metadata?.razorpay_payment_id || '').trim();
    if (payId) {
      const list = brTicketsByPayId.get(payId) || [];
      list.push(t);
      brTicketsByPayId.set(payId, list);
    }
  }

  const recByPayId = new Map();
  for (const r of reconciliations) {
    if (r.razorpay_payment_id) recByPayId.set(r.razorpay_payment_id, r);
  }

  const festStartEpochSec = Math.floor(Date.UTC(2026, 10, 1) / 1000);
  const capturedFestPayments = rzpResult.captured.filter(
    (p) => !p.created_at || Number(p.created_at) >= festStartEpochSec
  );

  // Enrich orders from Razorpay ONLY when order notes/type aren't already clear on payment or local order map
  const fetchedOrders = new Map();
  const needOrderFetch = [];
  for (const p of capturedFestPayments) {
    if (!p.order_id) continue;
    const pNotes = safeNotesObject(p.notes);
    const localB = accBByPaymentId.get(p.id) || accBByOrderId.get(p.order_id);
    const localA = orderMapByOrderId.get(p.order_id);
    if (pNotes.type || localB?.metadata?.type || localB?.order_type || localA?.order_type) continue;
    needOrderFetch.push(p);
  }

  for (let i = 0; i < needOrderFetch.length; i += 10) {
    const chunk = needOrderFetch.slice(i, i + 10);
    const results = await Promise.allSettled(chunk.map((p) => fetchOrderWithAuth(p.order_id, p._authHeader)));
    results.forEach((resItem, idx) => {
      if (resItem.status === 'fulfilled' && resItem.value) {
        fetchedOrders.set(chunk[idx].order_id, resItem.value);
      }
    });
  }

  const missingAccommodations = [];
  const wronglyIssuedBr = [];
  const missingBr = [];
  const countMismatchBr = [];
  const matchedBrPayments = [];
  const matchedAccommodationPayments = [];
  const eventPaymentsSeen = [];

  for (const p of capturedFestPayments) {
    const order = p.order_id ? fetchedOrders.get(p.order_id) || null : null;
    const localB = accBByPaymentId.get(p.id) || (p.order_id ? accBByOrderId.get(p.order_id) : null);
    const localA = p.order_id ? orderMapByOrderId.get(p.order_id) : null;
    const mergedNotes = {
      ...safeNotesObject(localB?.metadata),
      ...safeNotesObject(order?.notes),
      ...safeNotesObject(p.notes),
    };
    const mergedOrderLike = order || (Object.keys(mergedNotes).length > 0 ? { id: p.order_id || p.id, amount: p.amount, notes: mergedNotes } : null);
    const rawType = String(mergedNotes.type || mergedNotes.order_type || localB?.order_type || localA?.order_type || '').trim().toLowerCase();
    const desc = String(p.description || order?.description || mergedNotes.description || '').toLowerCase();
    const amountInr = Math.round(Number(p.amount || 0) / 100);

    const linkedBrTickets = brTicketsByPayId.get(p.id) || [];

    const looksAccommodation =
      rawType === 'accommodation' ||
      isAccommodationOrderOrPayment(p, mergedOrderLike) ||
      Boolean(accByPayId.get(p.id) || (p.order_id && accByOrderId.get(p.order_id)));

    if (looksAccommodation) {
      const existingAcc = accByPayId.get(p.id) || (p.order_id ? accByOrderId.get(p.order_id) : null);
      if (!existingAcc) {
        missingAccommodations.push({
          payment_id: p.id,
          order_id: p.order_id || null,
          account: p._account,
          amount_inr: amountInr,
          email: mergedNotes.email || p.email || localB?.customer_email || '',
          phone: mergedNotes.phone || p.contact || localB?.customer_phone || '',
          name: mergedNotes.name || localB?.customer_name || '',
          gender: mergedNotes.gender || (desc.includes('girls') ? 'GIRLS' : 'BOYS'),
          description: p.description || '',
          created_at: p.created_at ? new Date(p.created_at * 1000).toISOString() : null,
          _payment: p,
          _order: mergedOrderLike,
        });
      } else {
        matchedAccommodationPayments.push(p.id);
      }

      if (linkedBrTickets.length > 0) {
        wronglyIssuedBr.push({
          payment_id: p.id,
          order_id: p.order_id || null,
          account: p._account,
          amount_inr: amountInr,
          reason: 'ACCOMMODATION_PAYMENT_WRONGLY_ISSUED_BR',
          email: p.email || mergedNotes.email || linkedBrTickets[0]?.attendee_email || '',
          name: mergedNotes.name || linkedBrTickets[0]?.attendee_name || '',
          tickets: linkedBrTickets.map((t) => ({
            id: t.id,
            ticket_number: t.ticket_number,
            attendee_name: t.attendee_name,
            attendee_email: t.attendee_email,
            _db: t._db,
          })),
        });
      }
      continue;
    }

    const looksEvent =
      rawType === 'event' ||
      Boolean(eventByPayId.get(p.id) || (p.order_id && eventByOrderId.get(p.order_id))) ||
      desc.includes('event registration');

    if (looksEvent) {
      eventPaymentsSeen.push(p.id);
      if (linkedBrTickets.length > 0) {
        wronglyIssuedBr.push({
          payment_id: p.id,
          order_id: p.order_id || null,
          account: p._account,
          amount_inr: amountInr,
          reason: 'EVENT_PAYMENT_WRONGLY_ISSUED_BR',
          email: p.email || mergedNotes.email || linkedBrTickets[0]?.attendee_email || '',
          name: mergedNotes.name || linkedBrTickets[0]?.attendee_name || '',
          tickets: linkedBrTickets.map((t) => ({
            id: t.id,
            ticket_number: t.ticket_number,
            attendee_name: t.attendee_name,
            attendee_email: t.attendee_email,
            _db: t._db,
          })),
        });
      }
      continue;
    }

    // Ignore micro-payments (< ₹500 unless explicit basic_registration)
    if (rawType !== 'basic_registration' && amountInr < 500) {
      continue;
    }

    // Basic Registration (BR) check
    const rawGroupSize = Number(mergedNotes.group_size);
    const expectedCount =
      Number.isFinite(rawGroupSize) && rawGroupSize >= 1 && rawGroupSize <= 50
        ? Math.trunc(rawGroupSize)
        : 1;
    const issuedCount = linkedBrTickets.length;

    if (issuedCount === 0) {
      missingBr.push({
        payment_id: p.id,
        order_id: p.order_id || null,
        account: p._account,
        amount_inr: amountInr,
        expected_tickets: expectedCount,
        email: mergedNotes.email || p.email || localB?.customer_email || '',
        phone: mergedNotes.phone || p.contact || localB?.customer_phone || '',
        name: mergedNotes.name || localB?.customer_name || '',
        created_at: p.created_at ? new Date(p.created_at * 1000).toISOString() : null,
        _payment: p,
        _order: mergedOrderLike,
      });
    } else {
      const unpaidTickets = linkedBrTickets.filter((t) => t.payment_status !== 'PAID');
      const rec = recByPayId.get(p.id);
      const hasCountIssue = issuedCount < expectedCount || unpaidTickets.length > 0 || (rec && rec.ticket_count !== issuedCount);

      if (hasCountIssue) {
        countMismatchBr.push({
          payment_id: p.id,
          order_id: p.order_id || null,
          account: p._account,
          amount_inr: amountInr,
          expected_tickets: expectedCount,
          issued_tickets: issuedCount,
          reconciliation_count: rec?.ticket_count ?? null,
          unpaid_ticket_count: unpaidTickets.length,
          email: mergedNotes.email || p.email || linkedBrTickets[0]?.attendee_email || '',
          name: mergedNotes.name || linkedBrTickets[0]?.attendee_name || '',
          ticket_numbers: linkedBrTickets.map((t) => t.ticket_number),
        });
      } else {
        matchedBrPayments.push(p.id);
      }
    }
  }

  // Check for duplicate ticket_number across all tickets
  const duplicateTicketNumbers = Array.from(ticketNumberCounts.entries())
    .filter(([, count]) => count > 1)
    .map(([ticket_number, count]) => ({ ticket_number, count }));

  // Optionally apply fixes
  const fixActions = {
    accommodationsRecovered: [],
    accommodationsFailed: [],
    wrongBrTicketsRemoved: [],
    brRecovered: [],
    brFailed: [],
    reconciliationsRepaired: 0,
  };

  if (fix) {
    const shouldFixAcc = fixScope === 'all' || fixScope === 'accommodations';
    const shouldFixBr = fixScope === 'all' || fixScope === 'br_mismatches';
    const authUserEmailMap = await buildAuthUserEmailMap(dbA);

    if (shouldFixAcc && missingAccommodations.length > 0) {
      for (const item of missingAccommodations) {
        try {
          const out = await finalizeAccommodationBooking(dbA, {
            payment: item._payment,
            order: item._order,
            authUserEmailMap,
          });
          if (out.missingUser) {
            fixActions.accommodationsFailed.push({
              payment_id: item.payment_id,
              email: item.email,
              error: out.error,
            });
          } else {
            fixActions.accommodationsRecovered.push({
              payment_id: item.payment_id,
              booking_id: out.booking?.booking_id,
              full_name: out.booking?.full_name,
              email: out.booking?.email,
              amount_inr: out.booking?.amount_inr,
            });
          }
        } catch (err) {
          fixActions.accommodationsFailed.push({
            payment_id: item.payment_id,
            email: item.email,
            error: err.message,
          });
        }
      }
    }

    if (shouldFixBr && wronglyIssuedBr.length > 0) {
      for (const wrong of wronglyIssuedBr) {
        for (const t of wrong.tickets) {
          const targetClient = t._db === 'B' && dbB ? dbB : dbA;
          try {
            await targetClient.from('tickets').delete().eq('id', t.id);
            fixActions.wrongBrTicketsRemoved.push({
              ticket_number: t.ticket_number,
              payment_id: wrong.payment_id,
              db: t._db,
              reason: wrong.reason,
            });
          } catch (_) {}
        }
        for (const client of [dbA, dbB].filter(Boolean)) {
          try {
            await client.from('payment_reconciliations').delete().eq('razorpay_payment_id', wrong.payment_id);
          } catch (_) {}
          try {
            await client.from('email_outbox').delete().eq('payment_id', wrong.payment_id);
          } catch (_) {}
        }
      }
    }

    if (shouldFixBr && missingBr.length > 0) {
      const brBatch = missingBr.slice(0, maxBrRecoveriesPerRun);
      let pooledTransporter = null;
      if (getGmailConfig().configured) {
        try {
          pooledTransporter = createGmailTransporter({ pool: true });
        } catch (_) {}
      }
      try {
        const authEmailMapB = dbB ? await buildAuthUserEmailMap(dbB) : authUserEmailMap;
        for (const item of brBatch) {
          try {
            const useDbB = item.account === 'B' && Boolean(dbB);
            const targetClient = useDbB ? dbB : dbA;
            const out = await finalizeBasicRegistration(targetClient, {
              payment: item._payment,
              order: item._order,
              sendEmail: true,
              authUserEmailMap: useDbB ? authEmailMapB : authUserEmailMap,
              transporter: pooledTransporter,
            });
            fixActions.brRecovered.push({
              payment_id: item.payment_id,
              email: out.email,
              ticket_numbers: (out.tickets || []).map((t) => t.ticket_number),
              emailsSent: out.emailsSent,
            });
          } catch (err) {
            fixActions.brFailed.push({
              payment_id: item.payment_id,
              email: item.email,
              error: err.message,
            });
          }
        }
      } finally {
        try { pooledTransporter?.close?.(); } catch (_) {}
      }
    }

    // Repair count mismatch reconciliations where tickets already exist cleanly
    if (shouldFixBr && countMismatchBr.length > 0) {
      for (const cm of countMismatchBr) {
        const ticketsForPay = brTicketsByPayId.get(cm.payment_id) || [];
        if (ticketsForPay.length === 0) continue;
        const dbTag = ticketsForPay[0]._db;
        const targetClient = dbTag === 'B' && dbB ? dbB : dbA;
        try {
          await targetClient
            .from('payment_reconciliations')
            .update({
              ticket_count: ticketsForPay.length,
              ticket_numbers: ticketsForPay.map((t) => t.ticket_number),
              attendee_names: ticketsForPay.map((t) => t.attendee_name),
              attendee_emails: ticketsForPay.map((t) => t.attendee_email),
              payment_status: 'PAID',
              updated_at: new Date().toISOString(),
            })
            .eq('razorpay_payment_id', cm.payment_id);
          fixActions.reconciliationsRepaired += 1;
        } catch (_) {}
      }
    }
  }

  // Reload fresh accommodations list if any were recovered
  let latestAccommodations = accommodations;
  if (fix && fixActions.accommodationsRecovered.length > 0) {
    const { data: refreshed } = await dbA
      .from('accommodation_bookings')
      .select('*')
      .order('created_at', { ascending: false });
    if (Array.isArray(refreshed)) latestAccommodations = refreshed;
  }

  // Strip internal _payment / _order handles before serializing JSON
  const sanitizeList = (list) =>
    list.map(({ _payment, _order, ...rest }) => rest);

  return {
    success: true,
    fixed: fix,
    warnings: rzpResult.warnings,
    accommodations: latestAccommodations,
    summary: {
      razorpayCapturedCount: rzpResult.captured.length,
      totalAccommodationsInDb: latestAccommodations.length,
      missingAccommodationCount: missingAccommodations.length,
      matchedBrCount: matchedBrPayments.length,
      totalBrTicketsInDb: allTickets.filter(isBrPassTicket).length,
      wronglyIssuedBrCount: wronglyIssuedBr.length,
      missingBrCount: missingBr.length,
      countMismatchBrCount: countMismatchBr.length,
      duplicateTicketNumbersCount: duplicateTicketNumbers.length,
      eventPaymentsScanned: eventPaymentsSeen.length,
      remainingMissingBrAfterBatch: fix ? Math.max(0, missingBr.length - maxBrRecoveriesPerRun) : missingBr.length,
    },
    mismatches: {
      missingAccommodations: sanitizeList(missingAccommodations),
      wronglyIssuedBr,
      missingBr: sanitizeList(missingBr),
      countMismatchBr,
      duplicateTicketNumbers,
    },
    fixActions: fix ? fixActions : null,
  };
}
