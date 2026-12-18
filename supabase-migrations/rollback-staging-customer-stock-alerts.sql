-- Disable stock alerts first. Restore the session-aware base push selector.
BEGIN;

DROP TRIGGER IF EXISTS products_customer_stock_alerts ON public.products;
DROP FUNCTION IF EXISTS payment_internal.notify_customer_stock_alerts();
DROP FUNCTION IF EXISTS public.subscribe_customer_stock_alert(uuid, uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.save_customer_push_device_with_stock(uuid, uuid, uuid, text, boolean, boolean, boolean, boolean);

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

REVOKE ALL ON FUNCTION public.claim_customer_push_deliveries() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_customer_push_deliveries() TO service_role;
DROP FUNCTION IF EXISTS public.read_customer_inbox_with_stock_alerts(uuid);

-- Keep existing stock subscriptions and their notification history.
REVOKE ALL ON public.customer_stock_alerts FROM service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
