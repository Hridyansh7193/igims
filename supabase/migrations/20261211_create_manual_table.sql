-- Migration: Create private/hidden `manual` table for admin manual BR issuance
-- and `manual_checkins` for 4-day Gate Scanner check-in tracking.
-- Locked down with RLS + REVOKE ALL from anon/authenticated/PUBLIC so only service_role
-- backend API endpoints can read or modify records.

CREATE TABLE IF NOT EXISTS public.manual (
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

CREATE TABLE IF NOT EXISTS public.manual_checkins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  manual_id UUID NOT NULL REFERENCES public.manual(id) ON DELETE CASCADE,
  event_day TEXT NOT NULL,
  scan_date DATE NOT NULL DEFAULT CURRENT_DATE,
  scanned_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  scanned_by TEXT DEFAULT 'Gate Volunteer',
  gate_location TEXT DEFAULT 'Gate 1 Main',
  CONSTRAINT unique_manual_daily_checkin UNIQUE (manual_id, event_day)
);

CREATE INDEX IF NOT EXISTS idx_manual_qr_token ON public.manual(qr_token);
CREATE INDEX IF NOT EXISTS idx_manual_ticket_number ON public.manual(ticket_number);
CREATE INDEX IF NOT EXISTS idx_manual_email ON public.manual(LOWER(attendee_email));
CREATE UNIQUE INDEX IF NOT EXISTS idx_manual_unique_code
  ON public.manual(unique_code)
  WHERE unique_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_manual_checkins_manual_day
  ON public.manual_checkins(manual_id, event_day);

-- Completely hide from public / anon / authenticated client queries
ALTER TABLE public.manual ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.manual_checkins ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.manual FROM anon, authenticated, PUBLIC;
REVOKE ALL ON TABLE public.manual_checkins FROM anon, authenticated, PUBLIC;

GRANT ALL ON TABLE public.manual TO service_role;
GRANT ALL ON TABLE public.manual_checkins TO service_role;
