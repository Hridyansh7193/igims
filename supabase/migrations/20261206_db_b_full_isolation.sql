-- ==============================================================================
-- Phase 2A: Complete Database B Isolation Schema
-- Run this in SUPABASE DATABASE B (Secondary Account B Database) ONLY.
-- Mirrors Database A business tables without REFERENCES auth.users(id).
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  college TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);
CREATE INDEX IF NOT EXISTS idx_db_b_participants_user_id ON public.participants (user_id);

CREATE TABLE IF NOT EXISTS public.basic_registrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  participant_id UUID REFERENCES public.participants(id) ON DELETE CASCADE,
  registration_type TEXT NOT NULL DEFAULT 'SOLO',
  group_size INTEGER NOT NULL DEFAULT 1,
  payment_status TEXT NOT NULL DEFAULT 'PENDING',
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);
CREATE INDEX IF NOT EXISTS idx_db_b_basic_reg_user_id ON public.basic_registrations (user_id);

CREATE TABLE IF NOT EXISTS public.sports_registrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  participant_id UUID REFERENCES public.participants(id) ON DELETE CASCADE,
  event_name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Sports',
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  CONSTRAINT sports_registrations_user_event_key UNIQUE (user_id, event_name)
);

CREATE TABLE IF NOT EXISTS public.cultural_registrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  participant_id UUID REFERENCES public.participants(id) ON DELETE CASCADE,
  event_name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Cultural',
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  CONSTRAINT cultural_registrations_user_event_key UNIQUE (user_id, event_name)
);

CREATE TABLE IF NOT EXISTS public.event_form_responses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  participant_id TEXT,
  event_name TEXT NOT NULL,
  category TEXT,
  form_slug TEXT NOT NULL,
  form_label TEXT,
  form_title TEXT,
  answers JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, event_name)
);

CREATE TABLE IF NOT EXISTS public.event_payments (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id UUID NOT NULL,
  event_name TEXT,
  form_slug TEXT,
  selection TEXT,
  amount_inr NUMERIC(10, 2) NOT NULL,
  razorpay_order_id TEXT NOT NULL UNIQUE,
  razorpay_payment_id TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'CREATED',
  payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS event_payments_user_idx ON public.event_payments (user_id, form_slug, status);

CREATE TABLE IF NOT EXISTS public.payment_reconciliations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  razorpay_payment_id TEXT UNIQUE NOT NULL,
  razorpay_order_id TEXT,
  lead_name TEXT,
  lead_email TEXT,
  lead_phone TEXT,
  lead_college TEXT,
  amount_paid NUMERIC(10, 2) NOT NULL DEFAULT 0,
  promo_code TEXT,
  payment_status TEXT NOT NULL DEFAULT 'PROCESSING',
  source TEXT NOT NULL DEFAULT 'SERVER_VERIFIED',
  notes TEXT,
  ticket_count INTEGER NOT NULL DEFAULT 1,
  ticket_numbers TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  attendee_names TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  attendee_emails TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_number TEXT UNIQUE NOT NULL,
  basic_registration_id UUID REFERENCES public.basic_registrations(id) ON DELETE CASCADE,
  user_id UUID,
  attendee_name TEXT NOT NULL,
  attendee_email TEXT NOT NULL,
  attendee_phone TEXT,
  attendee_college TEXT,
  role TEXT NOT NULL DEFAULT 'LEAD',
  qr_token TEXT UNIQUE NOT NULL,
  pass_type TEXT NOT NULL DEFAULT 'BASIC_REGISTRATION_PRONITES',
  payment_status TEXT NOT NULL DEFAULT 'PAID',
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.checkins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id UUID NOT NULL REFERENCES public.tickets(id) ON DELETE CASCADE UNIQUE,
  checked_in_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  checked_in_by TEXT
);

CREATE TABLE IF NOT EXISTS public.email_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id TEXT NOT NULL,
  ticket_number TEXT NOT NULL,
  recipient_email TEXT NOT NULL,
  payload JSONB DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'PENDING',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_email_outbox_payment_ticket UNIQUE (payment_id, ticket_number)
);

-- Service-role-only RLS on all DB B tables
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'participants', 'basic_registrations', 'sports_registrations',
    'cultural_registrations', 'event_form_responses', 'event_payments',
    'payment_reconciliations', 'tickets', 'checkins', 'email_outbox'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;

-- Atomic Basic Registration Finalization RPC for DB B
CREATE OR REPLACE FUNCTION public.finalize_br_atomic(
  p_payment_id TEXT,
  p_lock_owner TEXT,
  p_reconciliation JSONB,
  p_tickets JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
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

  IF p_tickets IS NULL
     OR pg_catalog.jsonb_typeof(p_tickets) <> 'array'
     OR pg_catalog.jsonb_array_length(p_tickets) = 0 THEN
    RAISE EXCEPTION 'p_tickets must be a non-empty JSON array';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.jsonb_to_recordset(p_tickets) AS x(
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
    razorpay_payment_id, razorpay_order_id, lead_name, lead_email,
    lead_phone, lead_college, amount_paid, promo_code,
    payment_status, source, notes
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
    UPDATE public.payment_reconciliations
    SET payment_status = 'PROCESSING', notes = p_lock_owner, updated_at = NOW()
    WHERE id = v_rec.id;
  END IF;

  INSERT INTO public.tickets (
    ticket_number, basic_registration_id, user_id, attendee_name, attendee_email,
    attendee_phone, attendee_college, role, qr_token, pass_type, payment_status, metadata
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
  FROM pg_catalog.jsonb_to_recordset(p_tickets) AS x(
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

  INSERT INTO public.email_outbox (payment_id, ticket_number, recipient_email, payload, status)
  SELECT
    p_payment_id,
    x.ticket_number,
    lower(trim(x.attendee_email)),
    pg_catalog.jsonb_build_object('ticket_number', x.ticket_number, 'attendee_name', x.attendee_name),
    'PENDING'
  FROM pg_catalog.jsonb_to_recordset(p_tickets) AS x(
    ticket_number TEXT,
    attendee_name TEXT,
    attendee_email TEXT
  )
  WHERE x.attendee_email IS NOT NULL AND length(trim(x.attendee_email)) > 0
  ON CONFLICT (payment_id, ticket_number) DO NOTHING;

  SELECT
    pg_catalog.array_agg(x.ticket_number),
    pg_catalog.array_agg(x.attendee_name),
    pg_catalog.array_agg(x.attendee_email)
  INTO v_ticket_numbers, v_attendee_names, v_attendee_emails
  FROM pg_catalog.jsonb_to_recordset(p_tickets) AS x(
    ticket_number TEXT,
    attendee_name TEXT,
    attendee_email TEXT
  );

  UPDATE public.payment_reconciliations
  SET payment_status = 'PAID',
      ticket_count = COALESCE(pg_catalog.jsonb_array_length(p_tickets), 1),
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

REVOKE ALL ON FUNCTION public.finalize_br_atomic(TEXT, TEXT, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_br_atomic(TEXT, TEXT, JSONB, JSONB) TO service_role;
