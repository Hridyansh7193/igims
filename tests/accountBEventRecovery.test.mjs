import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { getSupabaseBClient, verifyWebhookSignatureAnyAccount } from '../api/_razorpayRotation.js';
import { finalizeEventPayment } from '../api/_finalizeEventPayment.js';
import { validateAccountBEventForm } from '../api/create-event-order.js';
import { createTicketNumber, callFinalizeBrAtomicWithRetry } from '../api/_finalizeBasicRegistration.js';
import { assertSafeDatabaseMutation } from '../api/_security.js';

function createMockDb({ pendingRow = null, failResponsesUpsert = false } = {}) {
  const state = {
    eventPaymentsUpdates: [],
    eventPaymentsInserts: [],
    responsesUpserts: [],
    sportsUpserts: [],
  };
  const db = {
    from(table) {
      if (table === 'event_payments') {
        return {
          update(patch) {
            state.eventPaymentsUpdates.push(patch);
            return {
              eq() {
                return {
                  select() {
                    return {
                      async maybeSingle() {
                        return { data: pendingRow };
                      },
                    };
                  },
                };
              },
            };
          },
          insert(row) {
            state.eventPaymentsInserts.push(row);
            return {
              select() {
                return {
                  async maybeSingle() {
                    return { data: row, error: null };
                  },
                };
              },
            };
          },
        };
      }
      if (table === 'participants') {
        return {
          select() {
            return {
              eq() {
                return {
                  async maybeSingle() {
                    return { data: null };
                  },
                };
              },
            };
          },
        };
      }
      if (table === 'event_form_responses') {
        return {
          async upsert(row) {
            state.responsesUpserts.push(row);
            if (failResponsesUpsert) return { error: new Error('simulated db error') };
            return { error: null };
          },
        };
      }
      if (table === 'sports_registrations') {
        return {
          async upsert(row) {
            state.sportsUpserts.push(row);
            return { error: null };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };
  return { db, state };
}

test('getSupabaseBClient normalizes SUPABASE_B_URL with extra path to bare origin', () => {
  const prevUrl = process.env.SUPABASE_B_URL;
  const prevKey = process.env.SUPABASE_B_SERVICE_ROLE_KEY;
  try {
    process.env.SUPABASE_B_URL = 'https://exampleproj.supabase.co/rest/v1/';
    process.env.SUPABASE_B_SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test.sig';
    const client = getSupabaseBClient();
    assert.ok(client);
    assert.equal(client.supabaseUrl, 'https://exampleproj.supabase.co');
  } finally {
    process.env.SUPABASE_B_URL = prevUrl;
    process.env.SUPABASE_B_SERVICE_ROLE_KEY = prevKey;
  }
});

test('finalizeEventPayment is idempotent across webhook retries and duplicate callbacks', async () => {
  process.env.SUPABASE_URL = 'https://exampleproj.supabase.co';
  const pendingRow = {
    id: 78,
    payload: {
      categoryKey: 'Sports',
      formLabel: 'BGMI Solo',
      formTitle: 'BGMI',
      answers: [{ id: 'ign', label: 'IGN', type: 'text', value: 'Player1' }],
    },
  };
  const { db, state } = createMockDb({ pendingRow });
  const order = {
    id: 'plink_U8hejQkmXdlhGT',
    amount: 20000,
    notes: { user_id: '69d1a348-dbd1-48e1-bbae-f1c226b2813a', event_name: 'BGMI', slug: 'bgmi' },
  };

  const first = await finalizeEventPayment(db, order, 'pay_U8hf0nsABCPXx0');
  const second = await finalizeEventPayment(db, order, 'pay_U8hf0nsABCPXx0');

  assert.deepEqual(first, { recorded: true, registered: true });
  assert.deepEqual(second, { recorded: true, registered: true });
  assert.equal(state.sportsUpserts.length, 2);
  assert.equal(state.sportsUpserts[0].participant_id, null);
});

test('finalizeEventPayment returns registered: false on DB write failure without throwing', async () => {
  process.env.SUPABASE_URL = 'https://exampleproj.supabase.co';
  const pendingRow = {
    id: 78,
    payload: { categoryKey: 'Sports', answers: [] },
  };
  const { db } = createMockDb({ pendingRow, failResponsesUpsert: true });
  const order = {
    id: 'plink_U8hejQkmXdlhGT',
    amount: 20000,
    notes: { user_id: '69d1a348-dbd1-48e1-bbae-f1c226b2813a', event_name: 'BGMI', slug: 'bgmi' },
  };

  const res = await finalizeEventPayment(db, order, 'pay_U8hf0nsABCPXx0');
  assert.deepEqual(res, { recorded: true, registered: false });
});

test('verifyWebhookSignatureAnyAccount validates Account B raw-body HMAC and rejects invalid signatures', () => {
  const prevA = process.env.RAZORPAY_WEBHOOK_SECRET;
  const prevB = process.env.RAZORPAY_B_WEBHOOK_SECRET;
  try {
    process.env.RAZORPAY_WEBHOOK_SECRET = 'secret_a_test';
    process.env.RAZORPAY_B_WEBHOOK_SECRET = 'secret_b_test';
    const rawBody = JSON.stringify({ event: 'payment_link.paid', payload: { payment_link: { entity: { id: 'plink_123' } } } });
    const sigB = crypto.createHmac('sha256', 'secret_b_test').update(rawBody).digest('hex');
    const sigA = crypto.createHmac('sha256', 'secret_a_test').update(rawBody).digest('hex');

    assert.deepEqual(verifyWebhookSignatureAnyAccount(rawBody, sigB), { valid: true, account: 'B' });
    assert.deepEqual(verifyWebhookSignatureAnyAccount(rawBody, sigA), { valid: true, account: 'A' });
    assert.deepEqual(verifyWebhookSignatureAnyAccount(rawBody, 'deadbeef'), { valid: false, account: null });
    assert.deepEqual(verifyWebhookSignatureAnyAccount(rawBody, ''), { valid: false, account: null });
  } finally {
    process.env.RAZORPAY_WEBHOOK_SECRET = prevA;
    process.env.RAZORPAY_B_WEBHOOK_SECRET = prevB;
  }
});

test('validateAccountBEventForm rejects missing, empty, invalid, and non-serializable forms', () => {
  assert.equal(validateAccountBEventForm(null).ok, false);
  assert.equal(validateAccountBEventForm(undefined).ok, false);
  assert.equal(validateAccountBEventForm([]).ok, false);
  assert.equal(validateAccountBEventForm({}).ok, false);
  assert.equal(validateAccountBEventForm({ answers: [] }).ok, false);

  const circular = { answers: [{ id: 'a', value: 'x' }] };
  circular.self = circular;
  assert.equal(validateAccountBEventForm(circular).ok, false);
});

test('validateAccountBEventForm enforces exact 60000 UTF-8 byte limit', () => {
  const base = { answers: [{ id: 'ign', value: '' }] };
  const overhead = Buffer.byteLength(JSON.stringify(base), 'utf8');
  const exactForm = { answers: [{ id: 'ign', value: 'a'.repeat(60000 - overhead) }] };
  const exactRes = validateAccountBEventForm(exactForm, 60000);
  assert.equal(exactRes.ok, true);
  assert.equal(exactRes.bytes, 60000);

  const overForm = { answers: [{ id: 'ign', value: 'a'.repeat(60001 - overhead) }] };
  assert.equal(validateAccountBEventForm(overForm, 60000).ok, false);

  // Multi-byte UTF-8: 20001 '₹' chars = 20001 JS chars (< 60000), but 60003 UTF-8 bytes (> 60000)
  const utf8Over = { answers: [{ id: 'ign', value: '₹'.repeat(20001) }] };
  assert.equal(validateAccountBEventForm(utf8Over, 60000).ok, false);
});

test('createTicketNumber uses 8-char cryptographic hex suffix', () => {
  const t1 = createTicketNumber('BR');
  const t2 = createTicketNumber('BR');
  assert.match(t1, /^CRX26-BR-[0-9A-F]{8}$/);
  assert.notEqual(t1, t2);
});

test('callFinalizeBrAtomicWithRetry retries on tickets_ticket_number_key and stops on unrelated errors or maxAttempts', async () => {
  let calls = 0;
  const dbRetrySuccess = {
    async rpc(_fn, params) {
      calls += 1;
      if (calls === 1) {
        return { data: null, error: { message: 'duplicate key value violates unique constraint "tickets_ticket_number_key"' } };
      }
      return { data: { status: 'COMMITTED', tickets: params.p_tickets }, error: null };
    },
  };
  const res = await callFinalizeBrAtomicWithRetry(dbRetrySuccess, {
    paymentId: 'pay_test',
    workerId: 'w1',
    reconciliation: {},
    initialTickets: [{ ticket_number: 'CRX26-BR-11111111' }],
    rebuildTickets: () => [{ ticket_number: 'CRX26-BR-22222222' }],
  });
  assert.equal(calls, 2);
  assert.equal(res.tickets[0].ticket_number, 'CRX26-BR-22222222');

  let unrelatedCalls = 0;
  const dbUnrelated = {
    async rpc() {
      unrelatedCalls += 1;
      return { data: null, error: { message: 'connection timeout' } };
    },
  };
  await assert.rejects(
    () =>
      callFinalizeBrAtomicWithRetry(dbUnrelated, {
        paymentId: 'pay_test',
        workerId: 'w1',
        reconciliation: {},
        initialTickets: [{ ticket_number: 'CRX26-BR-11111111' }],
        rebuildTickets: () => [{ ticket_number: 'CRX26-BR-22222222' }],
      }),
    /connection timeout/,
  );
  assert.equal(unrelatedCalls, 1);

  let maxCalls = 0;
  const dbAlwaysCollide = {
    async rpc() {
      maxCalls += 1;
      return { data: null, error: { message: 'tickets_ticket_number_key' } };
    },
  };
  await assert.rejects(
    () =>
      callFinalizeBrAtomicWithRetry(dbAlwaysCollide, {
        paymentId: 'pay_test',
        workerId: 'w1',
        reconciliation: {},
        initialTickets: [{ ticket_number: 'CRX26-BR-11111111' }],
        rebuildTickets: () => [{ ticket_number: 'CRX26-BR-22222222' }],
        maxAttempts: 3,
      }),
    /tickets_ticket_number_key/,
  );
  assert.equal(maxCalls, 3);
});

test('razorpay-webhook handler returns HTTP 500 { error: "Retry" } on lock contention without leaking internals', async () => {
  const prevSecretB = process.env.RAZORPAY_B_WEBHOOK_SECRET;
  const prevKeyIdB = process.env.RAZORPAY_B_KEY_ID;
  const prevKeySecB = process.env.RAZORPAY_B_KEY_SECRET;
  const prevSupaUrl = process.env.SUPABASE_URL;
  const prevSupaKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevFetch = globalThis.fetch;

  try {
    process.env.RAZORPAY_B_WEBHOOK_SECRET = 'secret_b_handler_test';
    process.env.RAZORPAY_B_KEY_ID = 'rzp_test_dummy';
    process.env.RAZORPAY_B_KEY_SECRET = 'rzp_secret_dummy';
    process.env.SUPABASE_URL = 'https://exampleproj.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.dummy_signature_123456';
    process.env.SUPABASE_B_URL = 'https://exampleprojb.supabase.co';
    process.env.SUPABASE_B_SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.dummy_signature_b_123456';

    const { default: webhookHandler } = await import(`../api/razorpay-webhook.js?test=${Date.now()}`);

    globalThis.fetch = async () =>
      new Response(JSON.stringify({ message: 'currently being finalized by another worker' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });

    const rawBody = JSON.stringify({
      event: 'payment_link.paid',
      payload: {
        payment_link: {
          entity: {
            id: 'plink_test_lock',
            status: 'paid',
            currency: 'INR',
            amount: 20000,
            amount_paid: 20000,
            notes: { type: 'basic_registration', user_id: 'u1' },
          },
        },
        payment: {
          entity: { id: 'pay_test_lock', email: 'test@example.com', amount: 20000, status: 'captured' },
        },
      },
    });
    const sig = crypto.createHmac('sha256', 'secret_b_handler_test').update(rawBody).digest('hex');

    const req = {
      method: 'POST',
      headers: { 'x-razorpay-signature': sig },
      async *[Symbol.asyncIterator]() {
        yield Buffer.from(rawBody);
      },
    };
    const res = {
      statusCode: 200,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        return this;
      },
    };

    await webhookHandler(req, res);
    assert.equal(res.statusCode, 500);
    assert.deepEqual(res.body, { error: 'Retry' });
  } finally {
    process.env.RAZORPAY_B_WEBHOOK_SECRET = prevSecretB;
    process.env.RAZORPAY_B_KEY_ID = prevKeyIdB;
    process.env.RAZORPAY_B_KEY_SECRET = prevKeySecB;
    process.env.SUPABASE_URL = prevSupaUrl;
    process.env.SUPABASE_SERVICE_ROLE_KEY = prevSupaKey;
    globalThis.fetch = prevFetch;
  }
});

test('assertSafeDatabaseMutation blocks Preview mutations on both DB A and configured DB B production URLs', () => {
  const prevVercelEnv = process.env.VERCEL_ENV;
  const prevProdBRef = process.env.SUPABASE_B_PROD_REF;
  try {
    process.env.VERCEL_ENV = 'preview';
    process.env.SUPABASE_B_PROD_REF = 'prodrefb12345';

    assert.throws(
      () => assertSafeDatabaseMutation('https://dgkubrwfrwcfpkgjoxmu.supabase.co'),
      /Security Isolation Violation/,
    );
    assert.throws(
      () => assertSafeDatabaseMutation('https://prodrefb12345.supabase.co'),
      /Security Isolation Violation/,
    );

    process.env.VERCEL_ENV = 'production';
    assert.doesNotThrow(() => assertSafeDatabaseMutation('https://dgkubrwfrwcfpkgjoxmu.supabase.co'));
    assert.doesNotThrow(() => assertSafeDatabaseMutation('https://prodrefb12345.supabase.co'));
  } finally {
    process.env.VERCEL_ENV = prevVercelEnv;
    process.env.SUPABASE_B_PROD_REF = prevProdBRef;
  }
});

test('callFinalizeBrAtomicWithRetry retries on tickets_qr_token_key and regenerates both ticket_number and qr_token', async () => {
  let calls = 0;
  const dbQrCollide = {
    async rpc(_fn, params) {
      calls += 1;
      if (calls === 1) {
        return { data: null, error: { message: 'duplicate key value violates unique constraint "tickets_qr_token_key"' } };
      }
      return { data: { status: 'COMMITTED', tickets: params.p_tickets }, error: null };
    },
  };
  const res = await callFinalizeBrAtomicWithRetry(dbQrCollide, {
    paymentId: 'pay_qr_test',
    workerId: 'w1',
    reconciliation: {},
    initialTickets: [{ ticket_number: 'CRX26-BR-11111111', qr_token: 'CRX26_OLD_TOKEN' }],
    rebuildTickets: () => [{ ticket_number: 'CRX26-BR-22222222', qr_token: 'CRX26_NEW_TOKEN' }],
  });
  assert.equal(calls, 2);
  assert.equal(res.tickets[0].ticket_number, 'CRX26-BR-22222222');
  assert.equal(res.tickets[0].qr_token, 'CRX26_NEW_TOKEN');
});
