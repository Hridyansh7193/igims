/**
 * Razorpay Payment Gateway Integration for Cerebrexia '26
 * Handles script loading, transaction creation, and gateway checkout invocation.
 */

const RAZORPAY_SCRIPT_URL = 'https://checkout.razorpay.com/v1/checkout.js';
export const RAZORPAY_KEY_ID =
  import.meta.env.VITE_RAZORPAY_KEY_ID ||
  import.meta.env.RAZORPAY_KEY_ID ||
  '';
export const RAZORPAY_PAYMENT_PAGE_URL =
  import.meta.env.VITE_RAZORPAY_PAYMENT_LINK ||
  import.meta.env.RAZORPAY_PAYMENT_LINK ||
  import.meta.env.VITE_RAZORPAY_PAYMENT_PAGE_URL ||
  '';

let razorpayLoadPromise = null;

/**
 * Loads the Razorpay checkout.js script asynchronously if not already loaded.
 * Safe against concurrent calls and retries cleanly after transient network failures.
 */
export function loadRazorpayScript() {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);
  if (razorpayLoadPromise) return razorpayLoadPromise;

  razorpayLoadPromise = new Promise((resolve) => {
    const existing = document.querySelector(`script[src="${RAZORPAY_SCRIPT_URL}"]`);
    if (existing) {
      if (existing.dataset.loaded === 'true' && window.Razorpay) {
        razorpayLoadPromise = null;
        return resolve(true);
      }
      if (existing.dataset.error === 'true') {
        existing.remove();
      } else {
        existing.addEventListener('load', () => {
          razorpayLoadPromise = null;
          resolve(Boolean(window.Razorpay));
        }, { once: true });
        existing.addEventListener('error', () => {
          razorpayLoadPromise = null;
          existing.remove();
          resolve(false);
        }, { once: true });
        return;
      }
    }

    const script = document.createElement('script');
    script.src = RAZORPAY_SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      script.dataset.loaded = 'true';
      razorpayLoadPromise = null;
      resolve(Boolean(window.Razorpay));
    };
    script.onerror = () => {
      script.dataset.error = 'true';
      script.remove();
      razorpayLoadPromise = null;
      console.warn('[Razorpay] Failed to load official checkout script from CDN.');
      resolve(false);
    };
    document.body.appendChild(script);
  });

  return razorpayLoadPromise;
}

/**
 * Opens the official Razorpay payment page (razorpay.me) in a new tab
 */
export function openRazorpayHostedPage() {
  if (typeof window !== 'undefined') {
    window.open(RAZORPAY_PAYMENT_PAGE_URL, '_blank', 'noopener,noreferrer');
  }
}

/**
 * Launches the Razorpay payment gateway
 * @param {object} options
 * @param {number} options.amount - Final payable amount in INR (e.g. 2000)
 * @param {string} options.description - Description shown in gateway
 * @param {object} options.prefill - { name, email, contact }
 * @param {function} options.onSuccess - Callback on payment success (receives response)
 * @param {function} options.onDismiss - Callback on payment dismissal/cancel
 * @param {function} options.onFallbackPrompt - Called if key is not configured or popup needs fallback
 */
const RAZORPAY_HOSTED_URL = 'https://api.razorpay.com/v1/checkout/embedded';

export function submitHostedCheckoutForm({
  keyId,
  orderId,
  amountPaise,
  currency = 'INR',
  name = "Cerebrexia '26 | IGIMS Patna",
  description = '',
  image = '',
  prefill = {},
  callbackUrl,
  cancelUrl,
}) {
  if (typeof document === 'undefined') return;
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = RAZORPAY_HOSTED_URL;
  form.style.display = 'none';

  const fields = {
    key_id: keyId,
    order_id: orderId,
    amount: String(amountPaise),
    currency,
    name,
    description,
    image: image || `${window.location.origin}/logo.jpg`,
    'prefill[name]': prefill.name || '',
    'prefill[email]': prefill.email || '',
    'prefill[contact]': prefill.contact || '',
    callback_url: callbackUrl || `${window.location.origin}/api/razorpay-callback`,
    cancel_url: cancelUrl || `${window.location.origin}/?payment_status=cancelled`,
  };

  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined || v === null || v === '') continue;
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = k;
    input.value = String(v);
    form.appendChild(input);
  }

  document.body.appendChild(form);
  form.submit();
}

export async function openRazorpayCheckout({
  amount = 2000,
  description = "Basic Registration (BR)",
  prefill = {},
  notes = {},
  onSuccess,
  onDismiss,
  onFallbackPrompt,
}) {
  const keyId = RAZORPAY_KEY_ID;

  // If amount is 0 (100% promo discount / VIP Basic Registration), auto-complete without payment gateway
  if (amount <= 0) {
    if (onSuccess) {
      onSuccess({
        razorpay_payment_id: `pay_comp_${Date.now()}`,
        razorpay_order_id: `order_vip_${Date.now()}`,
        razorpay_signature: 'complimentary_promo_signature',
        method: 'COMPLIMENTARY',
      });
    }
    return;
  }

  // Generate verified server-side Razorpay Order ID to prevent gateway rejection
  let orderId = null;
  let serverKeyId = null;
  try {
    const reqHeaders = { 'Content-Type': 'application/json' };
    if (notes?.source === 'booking_portal' && typeof window !== 'undefined') {
      try {
        const rawSess = sessionStorage.getItem('crx_booking_portal_session');
        const parsedSess = rawSess ? JSON.parse(rawSess) : null;
        if (parsedSess?.token) reqHeaders['x-portal-token'] = parsedSess.token;
      } catch (_) {}
    } else if (typeof window !== 'undefined') {
      try {
        const { supabase } = await import('./supabaseClient');
        const { data: sessData } = await supabase.auth.getSession();
        if (sessData?.session?.access_token) {
          reqHeaders.Authorization = `Bearer ${sessData.session.access_token}`;
        }
      } catch (_) {}
    }

    const orderRes = await fetch('/api/create-razorpay-order', {
      method: 'POST',
      headers: reqHeaders,
      body: JSON.stringify({ amount, notes }),
    });
    const orderData = await orderRes.json().catch(() => ({}));
    if (orderRes.ok) {
      if (orderData.offline_db_b) {
        if (typeof window !== 'undefined') {
          window.location.assign('/dashboard?payment_status=success');
        }
        return;
      }
      if (orderData.zero_amount) {
        if (onSuccess) {
          onSuccess({
            razorpay_payment_id: `free_${orderData.payment_pending_id || Date.now()}`,
            zero_amount: true,
          });
        }
        return;
      }
      if (orderData.payment_link_url) {
        if (typeof window !== 'undefined') {
          window.location.assign(orderData.payment_link_url);
        }
        return;
      }
      orderId = orderData.order_id;
      serverKeyId = orderData.key_id || null;
    } else {
      alert(orderData.error || 'Payment checkout was blocked or could not be initialized.');
      if (onDismiss) onDismiss();
      return;
    }
  } catch (err) {
    console.warn('[Razorpay] Server order creation notice:', err);
  }

  const activeKeyId = serverKeyId || keyId;

  // Security guard: fail closed if live keys are present on a Preview or local deployment
  const isPreviewHost = typeof window !== 'undefined' && (
    (window.location.hostname.endsWith('.vercel.app') && !window.location.hostname.includes('cerebrexiaigims')) ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1'
  );
  if (isPreviewHost && activeKeyId && activeKeyId.startsWith('rzp_live_')) {
    alert('Security Alert: Live Razorpay credentials detected on a non-production deployment. Transactions are blocked for your protection.');
    if (onDismiss) onDismiss();
    return;
  }

  if (!activeKeyId || !orderId) {
    alert('Payment gateway order could not be initialized. Please contact festival administration.');
    if (onDismiss) onDismiss();
    return;
  }

  const isLoaded = await loadRazorpayScript();
  if (isLoaded && window.Razorpay) {
    try {
      const rzp = new window.Razorpay({
        key: activeKeyId,
        amount: Math.round(amount * 100),
        currency: 'INR',
        name: "Cerebrexia '26 | IGIMS Patna",
        description,
        order_id: orderId,
        image: typeof window !== 'undefined' ? `${window.location.origin}/logo.jpg` : '/logo.jpg',
        prefill: {
          name: prefill.name || '',
          email: prefill.email || '',
          contact: prefill.contact || '',
        },
        notes: { ...notes },
        theme: {
          color: '#C0392B',
          backdrop_color: 'rgba(10, 5, 8, 0.92)',
        },
        modal: {
          ondismiss: () => {
            if (onDismiss) onDismiss();
          },
        },
        handler: (response) => {
          if (onSuccess) onSuccess(response);
        },
      });
      rzp.on('payment.failed', (resp) => {
        console.error('[Razorpay] Payment Failed:', resp.error);
        alert(`Payment not completed: ${resp?.error?.description || 'Transaction cancelled or failed.'}`);
      });
      rzp.open();
      return;
    } catch (err) {
      console.warn('[Razorpay] Exception opening Razorpay modal:', err);
      alert('Could not launch payment gateway. Please check your connection and try again.');
      return;
    }
  }

  alert('Could not initialize Razorpay checkout. Please refresh the page and try again.');
}
