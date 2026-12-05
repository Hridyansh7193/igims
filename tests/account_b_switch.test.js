import assert from 'node:assert/strict';
import { isAccountBEnabled, allocateRotationAccount } from '../api/_razorpayRotation.js';

process.env.RAZORPAY_KEY_ID = 'rzp_test_a';
process.env.RAZORPAY_KEY_SECRET = 'secret_a';
process.env.RAZORPAY_B_KEY_ID = 'rzp_test_b';
process.env.RAZORPAY_B_KEY_SECRET = 'secret_b';

console.log('=== RUNNING ACCOUNT B PAUSE/RESUME SWITCH TESTS ===');

// 1. Missing DB client fails closed to false -> Account A
assert.equal(await isAccountBEnabled(null), false);
assert.deepEqual(await allocateRotationAccount(null), { account: 'A', rotationIndex: null });
console.log('  ✅ PASS: Missing DB client fails closed to Account A');

// 2. OFF (account_b_enabled: false) routes new orders to Account A
const dbOff = {
  from: () => ({
    select: () => ({
      eq: () => ({
        maybeSingle: async () => ({ data: { account_b_enabled: false }, error: null }),
      }),
    }),
  }),
};
assert.equal(await isAccountBEnabled(dbOff), false);
assert.deepEqual(await allocateRotationAccount(dbOff), { account: 'A', rotationIndex: null });
console.log('  ✅ PASS: Account B OFF routes new orders to Account A');

// 3. ON (account_b_enabled: true) resumes A-A-A-B rotation
let counter = 0;
const dbOn = {
  from: () => ({
    select: () => ({
      eq: () => ({
        maybeSingle: async () => ({ data: { account_b_enabled: true }, error: null }),
      }),
    }),
  }),
  rpc: async () => {
    counter += 1;
    return {
      data: [{ rotation_index: counter, assigned_account: counter % 4 === 0 ? 'B' : 'A' }],
      error: null,
    };
  },
};
const seq = [];
for (let i = 0; i < 8; i++) {
  seq.push((await allocateRotationAccount(dbOn)).account);
}
assert.deepEqual(seq, ['A', 'A', 'A', 'B', 'A', 'A', 'A', 'B']);
console.log('  ✅ PASS: Account B ON resumes A-A-A-B rotation');

console.log('=== ALL ACCOUNT B SWITCH TESTS PASSED ===');
