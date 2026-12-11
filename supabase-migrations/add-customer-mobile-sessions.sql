-- Flutter customer sessions. Apply before enabling Telegram mobile login.
-- The website's signed cookies do not depend on these objects.
BEGIN;

CREATE TABLE IF NOT EXISTS public.customer_mobile_sessions (
  id uuid PRIMARY KEY,
  telegram_proof_hash text NOT NULL UNIQUE CHECK (telegram_proof_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);

ALTER TABLE public.customer_mobile_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.customer_mobile_sessions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.customer_mobile_sessions TO service_role;

CREATE INDEX IF NOT EXISTS customer_mobile_sessions_expiry_idx
  ON public.customer_mobile_sessions (expires_at);
CREATE INDEX IF NOT EXISTS customer_mobile_sessions_user_idx
  ON public.customer_mobile_sessions (user_id);

-- Claim the Telegram proof before touching the profile. The unique key also
-- rejects simultaneous exchanges. Revoked rows keep their proof until expiry.
CREATE OR REPLACE FUNCTION public.claim_customer_mobile_session(
  p_id uuid, p_proof_hash text, p_expires_at timestamptz
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
BEGIN
  WITH expired AS (
    SELECT id FROM public.customer_mobile_sessions
    WHERE expires_at <= statement_timestamp()
    ORDER BY expires_at
    LIMIT 100
    FOR UPDATE SKIP LOCKED
  )
  DELETE FROM public.customer_mobile_sessions AS sessions
  USING expired WHERE sessions.id = expired.id;

  INSERT INTO public.customer_mobile_sessions (id, telegram_proof_hash, expires_at)
  VALUES (p_id, p_proof_hash, p_expires_at)
  ON CONFLICT (telegram_proof_hash) DO NOTHING;
  RETURN FOUND;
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
    'bonus_points', u.bonus_points
  )
  FROM public.customer_mobile_sessions AS sessions
  JOIN public.users AS u ON u.id = sessions.user_id
  WHERE sessions.id = p_id
    AND sessions.user_id = p_user_id
    AND sessions.revoked_at IS NULL
    AND sessions.expires_at > statement_timestamp();
$$;

REVOKE ALL ON FUNCTION public.claim_customer_mobile_session(uuid, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.read_customer_mobile_session(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_customer_mobile_session(uuid, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.read_customer_mobile_session(uuid, uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
