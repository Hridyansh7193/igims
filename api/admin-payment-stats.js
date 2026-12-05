import { setSecureCorsHeaders, verifyToken } from './_security.js';
import { getSupabaseAClient, getSupabaseBClient, isAccountBConfigured } from './_razorpayRotation.js';

export default async function handler(req, res) {
  setSecureCorsHeaders(req, res, 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const adminSecret = process.env.ADMIN_JWT_SECRET || process.env.JWT_SECRET;
  const authHeader = String(req.headers.authorization || '');
  const token = authHeader.replace(/^Bearer\s+/i, '');
  const verified = adminSecret && token ? verifyToken(token, adminSecret) : null;
  if (!verified || verified.role !== 'admin') {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const dbA = getSupabaseAClient();
  const dbB = getSupabaseBClient();

  let accountAPayments = [];
  let accountBPayments = [];

  if (dbA) {
    const { data } = await dbA
      .from('razorpay_order_accounts')
      .select('razorpay_order_id, account, rotation_index, order_type, amount_inr, status, created_at')
      .eq('account', 'A')
      .order('created_at', { ascending: false })
      .limit(100);
    if (Array.isArray(data)) accountAPayments = data;
  }

  if (dbB) {
    const { data } = await dbB
      .from('account_b_payments')
      .select('razorpay_order_id, razorpay_payment_id, order_type, customer_email, amount_inr, payment_status, created_at')
      .order('created_at', { ascending: false })
      .limit(100);
    if (Array.isArray(data)) accountBPayments = data;
  } else if (dbA) {
    const { data } = await dbA
      .from('razorpay_order_accounts')
      .select('razorpay_order_id, account, rotation_index, order_type, amount_inr, status, created_at')
      .eq('account', 'B')
      .order('created_at', { ascending: false })
      .limit(100);
    if (Array.isArray(data)) accountBPayments = data;
  }

  const paidA = accountAPayments.filter((p) => p.status === 'PAID');
  const paidB = accountBPayments.filter((p) => (p.payment_status || p.status) === 'PAID');

  const revenueA = paidA.reduce((sum, p) => sum + (Number(p.amount_inr) || 0), 0);
  const revenueB = paidB.reduce((sum, p) => sum + (Number(p.amount_inr) || 0), 0);

  return res.status(200).json({
    accountBConfigured: isAccountBConfigured(),
    supabaseBConfigured: Boolean(dbB),
    accountA: {
      totalOrders: accountAPayments.length,
      paidCount: paidA.length,
      totalRevenue: revenueA,
      recent: accountAPayments.slice(0, 20),
    },
    accountB: {
      totalOrders: accountBPayments.length,
      paidCount: paidB.length,
      totalRevenue: revenueB,
      recent: accountBPayments.slice(0, 20),
    },
    combined: {
      totalPaidCount: paidA.length + paidB.length,
      totalRevenue: revenueA + revenueB,
    },
  });
}
