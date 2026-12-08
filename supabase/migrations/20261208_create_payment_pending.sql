-- ==============================================================================
-- Database A: payment_pending table for 100% discount (₹0) promo code orders
-- Run this in SUPABASE DATABASE A SQL Editor.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.payment_pending (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  full_name TEXT,
  email TEXT,
  phone TEXT,
  college TEXT,
  promo_code TEXT,
  original_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  final_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  registration_type TEXT DEFAULT 'SOLO',
  group_size INTEGER NOT NULL DEFAULT 1,
  notes JSONB DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'PENDING',
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_payment_pending_user_id ON public.payment_pending(user_id);
CREATE INDEX IF NOT EXISTS idx_payment_pending_promo_code ON public.payment_pending(promo_code);

ALTER TABLE public.payment_pending ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.payment_pending FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.payment_pending TO service_role;
