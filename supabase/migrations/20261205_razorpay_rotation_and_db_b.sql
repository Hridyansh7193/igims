-- ==============================================================================
-- 3:1 RAZORPAY PAYMENT ROTATION & DUAL SUPABASE SETUP
-- ==============================================================================
-- Part 1: Run this in SUPABASE DATABASE A (Existing Primary Database)
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.payment_rotation_counter (
  id INTEGER PRIMARY KEY DEFAULT 1,
  total_orders BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT single_row_check CHECK (id = 1)
);

INSERT INTO public.payment_rotation_counter (id, total_orders)
VALUES (1, 0)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.payment_rotation_counter ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.payment_rotation_counter FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.payment_rotation_counter TO service_role;

-- Atomic 3:1 rotation allocator (1,2,3 -> A, 4 -> B, 5,6,7 -> A, 8 -> B, ...)
CREATE OR REPLACE FUNCTION public.next_razorpay_rotation_slot()
RETURNS TABLE (rotation_index BIGINT, assigned_account TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  next_val BIGINT;
BEGIN
  UPDATE public.payment_rotation_counter
  SET total_orders = total_orders + 1,
      updated_at = NOW()
  WHERE id = 1
  RETURNING total_orders INTO next_val;

  IF next_val IS NULL THEN
    INSERT INTO public.payment_rotation_counter (id, total_orders)
    VALUES (1, 1)
    ON CONFLICT (id) DO UPDATE
      SET total_orders = public.payment_rotation_counter.total_orders + 1,
          updated_at = NOW()
    RETURNING total_orders INTO next_val;
  END IF;

  rotation_index := next_val;
  IF (next_val % 4) = 0 THEN
    assigned_account := 'B';
  ELSE
    assigned_account := 'A';
  END IF;

  RETURN NEXT;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.next_razorpay_rotation_slot() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_razorpay_rotation_slot() TO service_role;

-- Permanent order-to-account mapping
CREATE TABLE IF NOT EXISTS public.razorpay_order_accounts (
  razorpay_order_id TEXT PRIMARY KEY,
  account TEXT NOT NULL CHECK (account IN ('A', 'B')),
  rotation_index BIGINT,
  order_type TEXT,
  amount_inr NUMERIC(10, 2),
  user_id UUID,
  status TEXT NOT NULL DEFAULT 'CREATED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_razorpay_order_accounts_account
  ON public.razorpay_order_accounts (account, created_at DESC);

ALTER TABLE public.razorpay_order_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.razorpay_order_accounts FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.razorpay_order_accounts TO service_role;

-- ==============================================================================
-- Part 2: Run this in SUPABASE DATABASE B (Secondary Account B Database)
-- ==============================================================================
-- CREATE TABLE IF NOT EXISTS public.account_b_payments (
--   id BIGSERIAL PRIMARY KEY,
--   razorpay_order_id TEXT UNIQUE NOT NULL,
--   razorpay_payment_id TEXT UNIQUE,
--   user_id UUID,
--   order_type TEXT NOT NULL DEFAULT 'general',
--   customer_name TEXT,
--   customer_email TEXT,
--   customer_phone TEXT,
--   amount_inr NUMERIC(10, 2) NOT NULL DEFAULT 0,
--   currency TEXT NOT NULL DEFAULT 'INR',
--   payment_status TEXT NOT NULL DEFAULT 'CREATED',
--   metadata JSONB DEFAULT '{}'::jsonb,
--   created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
--   updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
-- );
--
-- CREATE INDEX IF NOT EXISTS idx_account_b_payments_status
--   ON public.account_b_payments (payment_status, created_at DESC);
--
-- ALTER TABLE public.account_b_payments ENABLE ROW LEVEL SECURITY;
-- REVOKE ALL ON TABLE public.account_b_payments FROM PUBLIC, anon, authenticated;
-- GRANT ALL ON TABLE public.account_b_payments TO service_role;
-- GRANT USAGE, SELECT ON SEQUENCE public.account_b_payments_id_seq TO service_role;
