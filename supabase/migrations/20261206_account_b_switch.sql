-- ==============================================================================
-- ACCOUNT B PAUSE / RESUME SWITCH (DB A)
-- Default: account_b_enabled = FALSE (fails closed to Account A for new orders)
-- ==============================================================================

ALTER TABLE public.payment_rotation_counter
  ADD COLUMN IF NOT EXISTS account_b_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS updated_by TEXT;

CREATE OR REPLACE FUNCTION public.next_razorpay_rotation_slot()
RETURNS TABLE (rotation_index BIGINT, assigned_account TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_enabled BOOLEAN;
  next_val BIGINT;
BEGIN
  SELECT account_b_enabled INTO v_enabled
  FROM public.payment_rotation_counter
  WHERE id = 1
  FOR UPDATE;

  IF NOT COALESCE(v_enabled, FALSE) THEN
    rotation_index := NULL;
    assigned_account := 'A';
    RETURN NEXT;
    RETURN;
  END IF;

  UPDATE public.payment_rotation_counter
  SET total_orders = total_orders + 1,
      updated_at = NOW()
  WHERE id = 1
  RETURNING total_orders INTO next_val;

  IF next_val IS NULL THEN
    INSERT INTO public.payment_rotation_counter (id, total_orders, account_b_enabled)
    VALUES (1, 1, TRUE)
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
