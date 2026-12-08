-- ==============================================================================
-- Database B Gate Scanner Compatibility Migration
-- Run this in SUPABASE DATABASE B SQL Editor.
-- Adds public.ticket_checkins matching Database A's daily check-in schema.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.ticket_checkins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id UUID NOT NULL REFERENCES public.tickets(id) ON DELETE CASCADE,
  event_day TEXT NOT NULL,
  scan_date DATE NOT NULL DEFAULT CURRENT_DATE,
  scanned_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  scanned_by TEXT DEFAULT 'Gate Volunteer',
  gate_location TEXT DEFAULT 'Main Gate',
  CONSTRAINT unique_ticket_daily_checkin UNIQUE (ticket_id, event_day)
);

CREATE INDEX IF NOT EXISTS idx_db_b_checkins_ticket_id ON public.ticket_checkins(ticket_id);
CREATE INDEX IF NOT EXISTS idx_db_b_checkins_event_day ON public.ticket_checkins(event_day);

ALTER TABLE public.ticket_checkins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ticket_checkins FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.ticket_checkins TO service_role;
