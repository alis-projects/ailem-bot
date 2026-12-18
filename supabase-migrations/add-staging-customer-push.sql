-- Apply on staging after the mobile sessions and inbox migrations.
BEGIN;

CREATE TABLE IF NOT EXISTS public.customer_push_devices (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  mobile_session_id uuid NOT NULL,
  fid text NOT NULL UNIQUE CHECK (fid ~ '^[A-Za-z0-9_-]{22}$'),
  orders_since timestamptz,
  reviews_since timestamptz,
  marketing_since timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.customer_push_deliveries (
  device_id uuid NOT NULL REFERENCES public.customer_push_devices(id) ON DELETE CASCADE,
  notice_id text NOT NULL,
  claim uuid NOT NULL,
  attempts integer NOT NULL,
  retry_at timestamptz NOT NULL,
  finished_at timestamptz,
  PRIMARY KEY (device_id, notice_id)
);

ALTER TABLE public.customer_push_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_push_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_push_devices, public.customer_push_deliveries
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.customer_push_devices, public.customer_push_deliveries TO service_role;

CREATE OR REPLACE FUNCTION public.save_customer_push_device(
  p_id uuid, p_uid uuid, p_sid uuid, p_fid text, p_orders boolean, p_reviews boolean, p_marketing boolean
)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE prior_user uuid;
BEGIN
  PERFORM 1 FROM public.customer_mobile_sessions
  WHERE id = p_sid AND user_id = p_uid AND revoked_at IS NULL AND expires_at > now()
  FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  -- Serialize writes for a single installation, including the first write.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_id::text, 0));
  IF p_fid IS NULL THEN
    DELETE FROM public.customer_push_devices WHERE id = p_id AND user_id = p_uid AND mobile_session_id = p_sid;
    RETURN true;
  END IF;

  SELECT user_id INTO prior_user FROM public.customer_push_devices WHERE id = p_id;
  IF prior_user IS DISTINCT FROM p_uid THEN
    DELETE FROM public.customer_push_devices WHERE id = p_id;
  END IF;

  INSERT INTO public.customer_push_devices AS device (
    id, user_id, mobile_session_id, fid, orders_since, reviews_since, marketing_since
  ) VALUES (
    p_id, p_uid, p_sid, p_fid,
    CASE WHEN p_orders THEN now() END,
    CASE WHEN p_reviews THEN now() END,
    CASE WHEN p_marketing THEN now() END
  )
  ON CONFLICT (id) DO UPDATE SET
    mobile_session_id = excluded.mobile_session_id,
    fid = excluded.fid,
    updated_at = now(),
    orders_since = CASE WHEN p_orders THEN COALESCE(device.orders_since, now()) END,
    reviews_since = CASE WHEN p_reviews THEN COALESCE(device.reviews_since, now()) END,
    marketing_since = CASE WHEN p_marketing THEN COALESCE(device.marketing_since, now()) END;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_customer_push_devices()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.customer_push_devices WHERE mobile_session_id = NEW.id;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS customer_push_on_logout ON public.customer_mobile_sessions;
CREATE TRIGGER customer_push_on_logout AFTER UPDATE OF revoked_at ON public.customer_mobile_sessions
FOR EACH ROW WHEN (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL)
EXECUTE FUNCTION public.revoke_customer_push_devices();

CREATE OR REPLACE FUNCTION public.claim_customer_push_deliveries()
RETURNS TABLE (device_id uuid, fid text, notice_id text, kind text, status text, claim uuid, attempts integer)
LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$
  WITH candidates AS MATERIALIZED (
    SELECT device.id, device.fid, notice.id AS notice_id, notice.kind, notice.status
    FROM public.customer_push_devices device
    JOIN public.customer_mobile_sessions session
      ON session.id = device.mobile_session_id AND session.user_id = device.user_id
      AND session.revoked_at IS NULL AND session.expires_at > statement_timestamp()
    CROSS JOIN LATERAL public.read_customer_notification_inbox(device.user_id) notice
    LEFT JOIN public.customer_push_deliveries job ON job.device_id = device.id AND job.notice_id = notice.id
    WHERE device.updated_at > now() - interval '30 days'
      AND notice.created_at > now() - interval '24 hours'
      AND NOT notice.is_read
      AND notice.created_at >= CASE notice.kind
        WHEN 'order' THEN device.orders_since WHEN 'chat' THEN device.orders_since
        WHEN 'review' THEN device.reviews_since
        WHEN 'new_product' THEN device.marketing_since WHEN 'sale' THEN device.marketing_since END
      AND (job.device_id IS NULL OR (job.finished_at IS NULL AND job.retry_at <= now() AND job.attempts < 5))
    ORDER BY notice.created_at, device.id, notice.id
    LIMIT 20
  ), claimed AS (
    INSERT INTO public.customer_push_deliveries AS job (device_id, notice_id, claim, attempts, retry_at)
    SELECT id, notice_id, gen_random_uuid(), 1, now() + interval '3 minutes' FROM candidates
    ON CONFLICT (device_id, notice_id) DO UPDATE SET
      claim = excluded.claim,
      attempts = job.attempts + 1,
      retry_at = excluded.retry_at
    WHERE job.finished_at IS NULL AND job.retry_at <= now() AND job.attempts < 5
    RETURNING job.*
  )
  SELECT job.device_id, c.fid, job.notice_id, c.kind, c.status, job.claim, job.attempts
  FROM claimed job JOIN candidates c ON c.id = job.device_id AND c.notice_id = job.notice_id;
$$;

REVOKE ALL ON FUNCTION public.save_customer_push_device(uuid, uuid, uuid, text, boolean, boolean, boolean),
  public.revoke_customer_push_devices(), public.claim_customer_push_deliveries() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_customer_push_device(uuid, uuid, uuid, text, boolean, boolean, boolean),
  public.revoke_customer_push_devices(), public.claim_customer_push_deliveries() TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
