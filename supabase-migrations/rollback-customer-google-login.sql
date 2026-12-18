-- Disable Google app login before running. Keep customer profiles and historical orders.
BEGIN;

-- Revoke sessions belonging to Google-only accounts, including their push devices.
UPDATE public.customer_mobile_sessions AS session
SET revoked_at = now()
FROM public.users AS customer
WHERE customer.id = session.user_id AND session.revoked_at IS NULL
  AND to_jsonb(customer)->>'google_subject' IS NOT NULL AND customer.telegram_id IS NULL;

DROP FUNCTION IF EXISTS public.create_google_mobile_session(uuid, text, timestamptz, text, text, text);
CREATE OR REPLACE FUNCTION public.read_customer_mobile_session(p_id uuid, p_user_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
  SELECT jsonb_build_object(
    'id', u.id,
    'name', u.name,
    'phone', u.phone,
    'telegram_id', u.telegram_id,
    'bonus_points', u.bonus_points
  )
  FROM public.customer_mobile_sessions AS sessions
  JOIN public.users AS u ON u.id = sessions.user_id
  WHERE sessions.id = p_id
    AND sessions.user_id = p_user_id
    AND sessions.revoked_at IS NULL
    AND sessions.expires_at > statement_timestamp();
$$;

REVOKE ALL ON FUNCTION public.read_customer_mobile_session(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_customer_mobile_session(uuid, uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
