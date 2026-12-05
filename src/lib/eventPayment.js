import { supabase } from './supabaseClient';
import { submitHostedCheckoutForm, RAZORPAY_KEY_ID } from './razorpay';

/**
 * Opens Razorpay Checkout for an event fee and resolves only after the server
 * has verified the payment signature + amount.
 *
 * Resolves  { payment_id, order_id, amount }
 * Rejects   Error (message is user-friendly); err.cancelled = true if the user closed the popup.
 */
export async function payForEvent({ slug, eventName, selection, form, prefill = {} }) {
  const { data: sess } = await supabase.auth.getSession();
  const token = sess?.session?.access_token;
  if (!token) throw new Error('Please sign in again to continue.');
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

  // 1. Server creates the order and decides the amount
  const orderRes = await fetch('/api/create-event-order', {
    method: 'POST',
    headers,
    body: JSON.stringify({ slug, eventName, selection, form }),
  });
  const order = await orderRes.json().catch(() => ({}));
  if (!orderRes.ok) throw new Error(order.error || 'Could not start the payment.');

  const keyToUse = order.key_id || RAZORPAY_KEY_ID;
  if (!keyToUse) throw new Error('Payment gateway is not configured.');

  const isPreviewHost = typeof window !== 'undefined' && (
    (window.location.hostname.endsWith('.vercel.app') && !window.location.hostname.includes('cerebrexiaigims')) ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1'
  );
  if (isPreviewHost && keyToUse.startsWith('rzp_live_')) {
    throw new Error('Security Alert: Live payments are blocked on Preview deployments.');
  }

  submitHostedCheckoutForm({
    keyId: keyToUse,
    orderId: order.order_id,
    amountPaise: order.amount,
    currency: order.currency || 'INR',
    name: "Cerebrexia '26 | IGIMS Patna",
    description: (eventName || 'Event Entry').replace(/[^\x20-\x7E]/g, '').trim().slice(0, 150),
    prefill,
    callbackUrl: typeof window !== 'undefined' ? `${window.location.origin}/api/razorpay-callback` : '/api/razorpay-callback',
    cancelUrl: typeof window !== 'undefined' ? `${window.location.origin}/events?payment_status=cancelled` : '/events?payment_status=cancelled',
  });
  return new Promise(() => {});
}
