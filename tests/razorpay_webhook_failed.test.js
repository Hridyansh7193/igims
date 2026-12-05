import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyWebhookSignatureAnyAccount } from '../api/_razorpayRotation.js';

process.env.RAZORPAY_WEBHOOK_SECRET = 'test_secret_a';
process.env.RAZORPAY_B_WEBHOOK_SECRET = 'test_secret_b';

const sign = (body, secret) =>
  crypto.createHmac('sha256', secret).update(Buffer.from(body)).digest('hex');

console.log('=== RUNNING RAZORPAY WEBHOOK & ACCOUNT A/B SIGNATURE TESTS ===');

const payload = JSON.stringify({
  event: 'payment.failed',
  payload: { payment: { entity: { id: 'pay_test_1', order_id: 'order_test_1', amount: 200000 } } },
});

// 1. Valid Account A signature
const resA = verifyWebhookSignatureAnyAccount(Buffer.from(payload), sign(payload, 'test_secret_a'));
assert.deepEqual(resA, { valid: true, account: 'A' });
console.log('  ✅ PASS: Valid Account A webhook signature accepted');

// 2. Valid Account B signature
const resB = verifyWebhookSignatureAnyAccount(Buffer.from(payload), sign(payload, 'test_secret_b'));
assert.deepEqual(resB, { valid: true, account: 'B' });
console.log('  ✅ PASS: Valid Account B webhook signature accepted');

// 3. Invalid webhook signature rejected
const resBad = verifyWebhookSignatureAnyAccount(Buffer.from(payload), 'deadbeef');
assert.deepEqual(resBad, { valid: false, account: null });
console.log('  ✅ PASS: Invalid webhook signature rejected');

// 4. Empty signature rejected
const resEmpty = verifyWebhookSignatureAnyAccount(Buffer.from(payload), '');
assert.deepEqual(resEmpty, { valid: false, account: null });
console.log('  ✅ PASS: Empty webhook signature rejected');

console.log('=== ALL WEBHOOK SIGNATURE TESTS PASSED ===');
