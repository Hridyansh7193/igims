-- Migration: Create private `failure` table for manual BR passes
-- and `failure_checkins` for 4-day Gate Scanner check-in tracking.
-- Locked down with RLS + REVOKE ALL from anon/authenticated/PUBLIC so only service_role
-- backend API endpoints can read or modify records.

CREATE TABLE IF NOT EXISTS public.failure (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_number TEXT UNIQUE NOT NULL,
  qr_token TEXT UNIQUE NOT NULL,
  attendee_name TEXT NOT NULL,
  attendee_email TEXT NOT NULL,
  attendee_phone TEXT DEFAULT '',
  attendee_college TEXT DEFAULT '',
  role TEXT NOT NULL DEFAULT 'DELEGATE',
  pass_type TEXT NOT NULL DEFAULT 'BASIC_REGISTRATION_PRONITES',
  payment_status TEXT NOT NULL DEFAULT 'PAID',
  unique_code TEXT,
  unique_code_assigned_at TIMESTAMPTZ,
  unique_code_assigned_by TEXT,
  issued_by TEXT NOT NULL DEFAULT 'admin',
  notes TEXT DEFAULT '',
  email_sent BOOLEAN NOT NULL DEFAULT false,
  email_message_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE TABLE IF NOT EXISTS public.failure_checkins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  failure_id UUID NOT NULL REFERENCES public.failure(id) ON DELETE CASCADE,
  event_day TEXT NOT NULL,
  scan_date DATE NOT NULL DEFAULT CURRENT_DATE,
  scanned_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  scanned_by TEXT DEFAULT 'Gate Volunteer',
  gate_location TEXT DEFAULT 'Gate 1 Main',
  CONSTRAINT unique_failure_daily_checkin UNIQUE (failure_id, event_day)
);

CREATE INDEX IF NOT EXISTS idx_failure_qr_token ON public.failure(qr_token);
CREATE INDEX IF NOT EXISTS idx_failure_ticket_number ON public.failure(ticket_number);
CREATE INDEX IF NOT EXISTS idx_failure_email ON public.failure(LOWER(attendee_email));
CREATE UNIQUE INDEX IF NOT EXISTS idx_failure_unique_code
  ON public.failure(unique_code)
  WHERE unique_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_failure_checkins_failure_day
  ON public.failure_checkins(failure_id, event_day);

-- Completely hide from public / anon / authenticated client queries
ALTER TABLE public.failure ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.failure_checkins ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.failure FROM anon, authenticated, PUBLIC;
REVOKE ALL ON TABLE public.failure_checkins FROM anon, authenticated, PUBLIC;

GRANT ALL ON TABLE public.failure TO service_role;
GRANT ALL ON TABLE public.failure_checkins TO service_role;
