-- Run in Supabase Dashboard -> SQL Editor -> Download CSV
-- Returns every registered user (Auth + participants) who does NOT have a PAID BR
-- across participants, basic_registrations, or tickets.

WITH all_registered AS (
  SELECT
    u.id AS user_id,
    LOWER(TRIM(u.email)) AS email,
    COALESCE(
      NULLIF(TRIM(p.first_name), ''),
      NULLIF(SPLIT_PART(TRIM(COALESCE(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', '')), ' ', 1), ''),
      'Delegate'
    ) AS first_name
  FROM auth.users u
  LEFT JOIN public.participants p ON p.user_id = u.id
  WHERE u.email IS NOT NULL

  UNION

  SELECT
    p.user_id,
    LOWER(TRIM(p.email)) AS email,
    COALESCE(NULLIF(TRIM(p.first_name), ''), 'Delegate') AS first_name
  FROM public.participants p
  WHERE p.email IS NOT NULL
),
paid_users AS (
  SELECT user_id, LOWER(TRIM(email)) AS email
  FROM public.participants
  WHERE payment_status = 'PAID'

  UNION
  SELECT user_id, NULL::text AS email
  FROM public.basic_registrations
  WHERE payment_status = 'PAID'

  UNION
  SELECT user_id, LOWER(TRIM(attendee_email)) AS email
  FROM public.tickets
  WHERE payment_status = 'PAID'
)
SELECT DISTINCT ON (r.email)
  r.email,
  r.first_name
FROM all_registered r
WHERE NOT EXISTS (
  SELECT 1
  FROM paid_users pu
  WHERE (r.user_id IS NOT NULL AND pu.user_id = r.user_id)
     OR (pu.email IS NOT NULL AND pu.email = r.email)
)
ORDER BY r.email;
