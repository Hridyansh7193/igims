-- ==============================================================================
-- TRANSACTIONAL BASIC REGISTRATION IDEMPOTENCY & EMAIL OUTBOX
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.email_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id TEXT NOT NULL,
  ticket_number TEXT NOT NULL,
  recipient_email TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SENDING', 'SENT', 'FAILED')),
  claimed_by TEXT,
  claimed_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_email_outbox_payment_ticket UNIQUE (payment_id, ticket_number)
);

CREATE INDEX IF NOT EXISTS idx_email_outbox_status
  ON public.email_outbox (payment_id, status, claimed_at);

ALTER TABLE public.email_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.email_outbox FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.email_outbox TO service_role;

-- Atomic Basic Registration finalizer
CREATE OR REPLACE FUNCTION public.finalize_br_atomic(
  p_payment_id TEXT,
  p_lock_owner TEXT,
  p_reconciliation JSONB,
  p_tickets JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_rec RECORD;
  v_existing_tickets JSONB;
  v_ticket_numbers TEXT[];
  v_attendee_names TEXT[];
  v_attendee_emails TEXT[];
BEGIN
  IF p_payment_id IS NULL OR length(trim(p_payment_id)) = 0 THEN
    RAISE EXCEPTION 'p_payment_id is required';
  END IF;
  IF p_lock_owner IS NULL OR length(trim(p_lock_owner)) = 0 THEN
    RAISE EXCEPTION 'p_lock_owner is required';
  END IF;
  IF p_tickets IS NULL OR jsonb_typeof(p_tickets) <> 'array' OR jsonb_array_length(p_tickets) = 0 THEN
    RAISE EXCEPTION 'p_tickets must be a non-empty JSON array';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_tickets) AS x(
      ticket_number TEXT,
      attendee_name TEXT,
      attendee_email TEXT,
      qr_token TEXT
    )
    WHERE NULLIF(trim(COALESCE(x.ticket_number, '')), '') IS NULL
       OR NULLIF(trim(COALESCE(x.attendee_name, '')), '') IS NULL
       OR NULLIF(trim(COALESCE(x.attendee_email, '')), '') IS NULL
       OR NULLIF(trim(COALESCE(x.qr_token, '')), '') IS NULL
  ) THEN
    RAISE EXCEPTION 'Each ticket must include ticket_number, attendee_name, attendee_email, and qr_token';
  END IF;

  INSERT INTO public.payment_reconciliations (
    razorpay_payment_id,
    razorpay_order_id,
    lead_name,
    lead_email,
    lead_phone,
    lead_college,
    amount_paid,
    promo_code,
    payment_status,
    source,
    notes
  )
  VALUES (
    p_payment_id,
    p_reconciliation->>'razorpay_order_id',
    COALESCE(NULLIF(p_reconciliation->>'lead_name', ''), 'Attendee'),
    COALESCE(p_reconciliation->>'lead_email', ''),
    p_reconciliation->>'lead_phone',
    p_reconciliation->>'lead_college',
    COALESCE((p_reconciliation->>'amount_paid')::NUMERIC, 0),
    p_reconciliation->>'promo_code',
    'PROCESSING',
    COALESCE(NULLIF(p_reconciliation->>'source', ''), 'WEB_CHECKOUT'),
    p_lock_owner
  )
  ON CONFLICT (razorpay_payment_id) DO NOTHING;

  SELECT * INTO v_rec
  FROM public.payment_reconciliations
  WHERE razorpay_payment_id = p_payment_id
  FOR UPDATE;

  IF v_rec.payment_status = 'PAID' THEN
    SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
    INTO v_existing_tickets
    FROM public.tickets t
    WHERE t.metadata @> jsonb_build_object('razorpay_payment_id', p_payment_id);

    RETURN jsonb_build_object('status', 'ALREADY_PAID', 'tickets', v_existing_tickets);
  END IF;

  IF v_rec.payment_status = 'PROCESSING' THEN
    IF v_rec.notes IS DISTINCT FROM p_lock_owner THEN
      IF v_rec.updated_at >= NOW() - INTERVAL '120 seconds' THEN
        RETURN jsonb_build_object('status', 'LOCKED_BY_OTHER', 'tickets', '[]'::jsonb);
      END IF;

      UPDATE public.payment_reconciliations
      SET notes = p_lock_owner, updated_at = NOW()
      WHERE id = v_rec.id;
    END IF;
  ELSE
    -- Existing non-PAID, non-PROCESSING row (e.g. FAILED / CREATED): claim ownership atomically
    UPDATE public.payment_reconciliations
    SET payment_status = 'PROCESSING',
        notes = p_lock_owner,
        updated_at = NOW()
    WHERE id = v_rec.id;
  END IF;

  -- Insert tickets
  INSERT INTO public.tickets (
    ticket_number,
    basic_registration_id,
    user_id,
    attendee_name,
    attendee_email,
    attendee_phone,
    attendee_college,
    role,
    qr_token,
    pass_type,
    payment_status,
    metadata
  )
  SELECT
    x.ticket_number,
    NULLIF(x.basic_registration_id, '')::UUID,
    NULLIF(x.user_id, '')::UUID,
    x.attendee_name,
    x.attendee_email,
    x.attendee_phone,
    x.attendee_college,
    COALESCE(NULLIF(x.role, ''), 'LEAD'),
    x.qr_token,
    COALESCE(NULLIF(x.pass_type, ''), 'BASIC_REGISTRATION_PRONITES'),
    'PAID',
    COALESCE(x.metadata, '{}'::jsonb)
  FROM jsonb_to_recordset(p_tickets) AS x(
    ticket_number TEXT,
    basic_registration_id TEXT,
    user_id TEXT,
    attendee_name TEXT,
    attendee_email TEXT,
    attendee_phone TEXT,
    attendee_college TEXT,
    role TEXT,
    qr_token TEXT,
    pass_type TEXT,
    metadata JSONB
  );

  -- Queue per-ticket email outbox jobs in the same transaction (preserves duplicate recipient emails)
  INSERT INTO public.email_outbox (payment_id, ticket_number, recipient_email, payload, status)
  SELECT
    p_payment_id,
    x.ticket_number,
    lower(trim(x.attendee_email)),
    jsonb_build_object('ticket_number', x.ticket_number, 'attendee_name', x.attendee_name),
    'PENDING'
  FROM jsonb_to_recordset(p_tickets) AS x(
    ticket_number TEXT,
    attendee_name TEXT,
    attendee_email TEXT
  )
  WHERE x.attendee_email IS NOT NULL AND length(trim(x.attendee_email)) > 0
  ON CONFLICT (payment_id, ticket_number) DO NOTHING;

  SELECT
    ARRAY_AGG(x.ticket_number),
    ARRAY_AGG(x.attendee_name),
    ARRAY_AGG(x.attendee_email)
  INTO v_ticket_numbers, v_attendee_names, v_attendee_emails
  FROM jsonb_to_recordset(p_tickets) AS x(
    ticket_number TEXT,
    attendee_name TEXT,
    attendee_email TEXT
  );

  UPDATE public.payment_reconciliations
  SET
    payment_status = 'PAID',
    ticket_count = COALESCE(jsonb_array_length(p_tickets), 1),
    ticket_numbers = COALESCE(v_ticket_numbers, '{}'::TEXT[]),
    attendee_names = COALESCE(v_attendee_names, '{}'::TEXT[]),
    attendee_emails = COALESCE(v_attendee_emails, '{}'::TEXT[]),
    updated_at = NOW()
  WHERE id = v_rec.id AND notes = p_lock_owner;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'OWNERSHIP_LOST for payment %', p_payment_id;
  END IF;

  RETURN jsonb_build_object('status', 'COMMITTED', 'tickets', p_tickets);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.finalize_br_atomic(TEXT, TEXT, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_br_atomic(TEXT, TEXT, JSONB, JSONB) TO service_role;

-- Atomic email outbox claim (prevents concurrent workers from claiming the same job)
CREATE OR REPLACE FUNCTION public.claim_email_outbox_jobs(
  p_payment_id TEXT,
  p_worker_id TEXT
)
RETURNS SETOF public.email_outbox
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RETURN QUERY
  UPDATE public.email_outbox
  SET status = 'SENDING',
      claimed_by = p_worker_id,
      claimed_at = NOW(),
      updated_at = NOW()
  WHERE payment_id = p_payment_id
    AND (
      status = 'PENDING'
      OR (status = 'SENDING' AND claimed_at < NOW() - INTERVAL '120 seconds')
    )
  RETURNING *;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_email_outbox_jobs(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_email_outbox_jobs(TEXT, TEXT) TO service_role;

-- Safe bulk reconciliation sync that never overwrites active PROCESSING locks
CREATE OR REPLACE FUNCTION public.sync_payment_reconciliations_safe(p_records JSONB)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count INTEGER := 0;
BEGIN
  WITH upserted AS (
    INSERT INTO public.payment_reconciliations (
      razorpay_payment_id,
      razorpay_order_id,
      lead_name,
      lead_email,
      lead_phone,
      lead_college,
      ticket_count,
      ticket_numbers,
      attendee_names,
      attendee_emails,
      amount_paid,
      promo_code,
      payment_status,
      source,
      created_at,
      updated_at
    )
    SELECT
      x.razorpay_payment_id,
      x.razorpay_order_id,
      x.lead_name,
      x.lead_email,
      x.lead_phone,
      x.lead_college,
      COALESCE(x.ticket_count, 1),
      COALESCE(x.ticket_numbers, '{}'::TEXT[]),
      COALESCE(x.attendee_names, '{}'::TEXT[]),
      COALESCE(x.attendee_emails, '{}'::TEXT[]),
      x.amount_paid,
      x.promo_code,
      COALESCE(NULLIF(x.payment_status, ''), 'PAID'),
      COALESCE(NULLIF(x.source, ''), 'RAZORPAY_WEB'),
      COALESCE(x.created_at, NOW()),
      NOW()
    FROM jsonb_to_recordset(p_records) AS x(
      razorpay_payment_id TEXT,
      razorpay_order_id TEXT,
      lead_name TEXT,
      lead_email TEXT,
      lead_phone TEXT,
      lead_college TEXT,
      ticket_count INTEGER,
      ticket_numbers TEXT[],
      attendee_names TEXT[],
      attendee_emails TEXT[],
      amount_paid NUMERIC,
      promo_code TEXT,
      payment_status TEXT,
      source TEXT,
      created_at TIMESTAMPTZ
    )
    ON CONFLICT (razorpay_payment_id) DO UPDATE
    SET
      razorpay_order_id = EXCLUDED.razorpay_order_id,
      lead_name = EXCLUDED.lead_name,
      lead_email = EXCLUDED.lead_email,
      lead_phone = EXCLUDED.lead_phone,
      lead_college = EXCLUDED.lead_college,
      ticket_count = EXCLUDED.ticket_count,
      ticket_numbers = EXCLUDED.ticket_numbers,
      attendee_names = EXCLUDED.attendee_names,
      attendee_emails = EXCLUDED.attendee_emails,
      amount_paid = EXCLUDED.amount_paid,
      promo_code = EXCLUDED.promo_code,
      payment_status = EXCLUDED.payment_status,
      source = EXCLUDED.source,
      updated_at = NOW()
    WHERE public.payment_reconciliations.payment_status <> 'PROCESSING'
    RETURNING 1
  )
  SELECT COUNT(*) INTO v_count FROM upserted;

  RETURN v_count;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.sync_payment_reconciliations_safe(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_payment_reconciliations_safe(JSONB) TO service_role;
