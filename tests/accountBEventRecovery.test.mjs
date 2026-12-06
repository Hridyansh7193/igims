import test from 'node:test';
import assert from 'node:assert/strict';
import { getSupabaseBClient } from '../api/_razorpayRotation.js';
import { finalizeEventPayment } from '../api/_finalizeEventPayment.js';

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
