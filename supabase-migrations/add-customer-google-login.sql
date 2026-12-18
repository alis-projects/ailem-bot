BEGIN;

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS google_subject text;
CREATE UNIQUE INDEX IF NOT EXISTS users_google_subject_unique
  ON public.users (google_subject);

CREATE OR REPLACE FUNCTION public.create_google_mobile_session(
  p_id uuid, p_proof_hash text, p_expires_at timestamptz,
  p_subject text, p_name text, p_picture text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
DECLARE
  customer public.users%ROWTYPE;
BEGIN
  IF p_subject IS NULL OR p_subject !~ '^[!-~]{1,255}$' THEN
    RETURN NULL;
  END IF;

  IF NOT public.claim_customer_mobile_session(p_id, p_proof_hash, p_expires_at) THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.users (google_subject, name, photo_url, referral_code, role)
  VALUES (p_subject, COALESCE(NULLIF(p_name, ''), 'Mijoz'), COALESCE(p_picture, ''),
          upper(replace(gen_random_uuid()::text, '-', '')), 'customer')
  ON CONFLICT (google_subject) DO NOTHING;

  SELECT * INTO STRICT customer FROM public.users WHERE google_subject = p_subject FOR SHARE;

  UPDATE public.customer_mobile_sessions SET user_id = customer.id WHERE id = p_id;
  RETURN to_jsonb(customer);
END;
$$;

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
    'google_subject', u.google_subject,
    'bonus_points', u.bonus_points
  )
  FROM public.customer_mobile_sessions AS sessions
  JOIN public.users AS u ON u.id = sessions.user_id
  WHERE sessions.id = p_id
    AND sessions.user_id = p_user_id
    AND sessions.revoked_at IS NULL
    AND sessions.expires_at > statement_timestamp();
$$;

REVOKE ALL ON FUNCTION public.create_google_mobile_session(uuid, text, timestamptz, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_google_mobile_session(uuid, text, timestamptz, text, text, text)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
