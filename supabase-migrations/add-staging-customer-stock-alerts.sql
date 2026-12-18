-- Staging only. Apply after the variant IDs, customer inbox and staging push migrations.
BEGIN;

CREATE TABLE IF NOT EXISTS public.customer_stock_alerts (
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  variant_id uuid NOT NULL,
  product_name text NOT NULL,
  variant_color text,
  variant_size text,
  created_at timestamptz NOT NULL DEFAULT now(),
  notified_at timestamptz,
  cancelled_at timestamptz,
  PRIMARY KEY (user_id, id),
  CHECK (notified_at IS NULL OR cancelled_at IS NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS customer_stock_alerts_one_pending
  ON public.customer_stock_alerts (user_id, product_id, variant_id)
  WHERE notified_at IS NULL AND cancelled_at IS NULL;
CREATE INDEX IF NOT EXISTS customer_stock_alerts_restocks
  ON public.customer_stock_alerts (product_id, variant_id)
  WHERE notified_at IS NULL AND cancelled_at IS NULL;
CREATE INDEX IF NOT EXISTS customer_stock_alerts_inbox
  ON public.customer_stock_alerts (user_id, notified_at DESC)
  WHERE notified_at IS NOT NULL;
ALTER TABLE public.customer_stock_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_stock_alerts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.customer_stock_alerts TO service_role;

CREATE OR REPLACE FUNCTION public.subscribe_customer_stock_alert(
  p_user_id uuid, p_id uuid, p_product_id uuid, p_variant_id uuid
)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  product public.products;
  variant jsonb;
  subscription public.customer_stock_alerts;
BEGIN
  SELECT * INTO subscription FROM public.customer_stock_alerts
  WHERE user_id = p_user_id AND id = p_id;
  IF NOT FOUND THEN
    -- Serialize registration with product changes. A committed restock either
    -- sees the subscription, or registration sees that stock is available.
    SELECT * INTO product FROM public.products
    WHERE id = p_product_id AND visible IS DISTINCT FROM false AND price > 0
    FOR SHARE;
    IF NOT FOUND THEN RETURN jsonb_build_object('state', 'unavailable'); END IF;

    SELECT value INTO variant FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(product.variants) = 'array' THEN product.variants ELSE '[]'::jsonb END
    ) WHERE value->>'variant_id' = p_variant_id::text;
    IF NOT FOUND THEN RETURN jsonb_build_object('state', 'unavailable'); END IF;

    SELECT * INTO subscription FROM public.customer_stock_alerts
    WHERE user_id = p_user_id AND id = p_id;
    IF NOT FOUND THEN
      IF COALESCE(payment_internal.json_int(variant->'stock'), 0) > 0 THEN
        RETURN jsonb_build_object('state', 'in_stock');
      END IF;
      INSERT INTO public.customer_stock_alerts (
        user_id, id, product_id, variant_id, product_name, variant_color, variant_size
      ) VALUES (
        p_user_id, p_id, p_product_id, p_variant_id, product.name, variant->>'color', variant->>'size'
      )
      ON CONFLICT DO NOTHING
      RETURNING * INTO subscription;
      IF NOT FOUND THEN
        SELECT * INTO subscription FROM public.customer_stock_alerts
        WHERE user_id = p_user_id AND (
          id = p_id OR (product_id = p_product_id AND variant_id = p_variant_id
                       AND notified_at IS NULL AND cancelled_at IS NULL)
        ) ORDER BY (id = p_id) DESC LIMIT 1;
        IF NOT FOUND THEN RETURN jsonb_build_object('state', 'retry'); END IF;
      END IF;
    END IF;
  END IF;
  IF subscription.product_id <> p_product_id OR subscription.variant_id <> p_variant_id THEN
    RETURN jsonb_build_object('state', 'conflict');
  END IF;
  RETURN jsonb_build_object(
    'id', subscription.id, 'state', CASE
      WHEN subscription.notified_at IS NOT NULL THEN 'notified'
      WHEN subscription.cancelled_at IS NOT NULL THEN 'cancelled'
      ELSE 'subscribed'
    END
  );
END;
$$;

-- The trigger runs for both the admin and payment paths, which can update stock
-- in the same transaction as an order. Firebase is handled by the push worker.
CREATE OR REPLACE FUNCTION payment_internal.notify_customer_stock_alerts()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.customer_stock_alerts
    WHERE product_id = NEW.id AND notified_at IS NULL AND cancelled_at IS NULL
  ) THEN RETURN NEW; END IF;

  WITH variants AS (
    SELECT value FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(NEW.variants) = 'array' THEN NEW.variants ELSE '[]'::jsonb END
    )
  ), pending AS (
    SELECT alert.user_id, alert.id, current.value,
           NEW.visible IS DISTINCT FROM false AND NEW.price > 0
             AND COALESCE(payment_internal.json_int(current.value->'stock'), 0) > 0 AS available
    FROM public.customer_stock_alerts alert
    LEFT JOIN variants current ON current.value->>'variant_id' = alert.variant_id::text
    WHERE alert.product_id = NEW.id AND alert.notified_at IS NULL AND alert.cancelled_at IS NULL
  )
  UPDATE public.customer_stock_alerts AS alert SET
    product_name = NEW.name,
    variant_color = pending.value->>'color',
    variant_size = pending.value->>'size',
    notified_at = CASE WHEN pending.available THEN clock_timestamp() END,
    cancelled_at = CASE WHEN pending.value IS NULL THEN clock_timestamp() END
  FROM pending WHERE alert.user_id = pending.user_id AND alert.id = pending.id
    AND alert.notified_at IS NULL AND alert.cancelled_at IS NULL;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS products_customer_stock_alerts ON public.products;
CREATE TRIGGER products_customer_stock_alerts
AFTER UPDATE OF variants, price, visible, name ON public.products
FOR EACH ROW WHEN (
  OLD.variants IS DISTINCT FROM NEW.variants OR OLD.price IS DISTINCT FROM NEW.price
  OR OLD.visible IS DISTINCT FROM NEW.visible OR OLD.name IS DISTINCT FROM NEW.name
)
EXECUTE FUNCTION payment_internal.notify_customer_stock_alerts();

CREATE OR REPLACE FUNCTION public.read_customer_inbox_with_stock_alerts(p_user_id uuid)
RETURNS TABLE (
  id text, kind text, status text, title text, body text, created_at timestamptz,
  order_ref text, product_id uuid, is_read boolean, variant_id uuid
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT * FROM (
    SELECT base.*, NULL::uuid AS variant_id
    FROM public.read_customer_notification_inbox(p_user_id) AS base
    UNION ALL
    SELECT 'stock_alert:' || alert.id, 'stock_alert', NULL, 'Mahsulot yana omborda',
           concat_ws(' · ', alert.product_name, alert.variant_color, alert.variant_size),
           alert.notified_at, NULL, alert.product_id, read.notification_id IS NOT NULL, alert.variant_id
    FROM public.customer_stock_alerts AS alert
    LEFT JOIN public.customer_inbox_reads AS read
      ON read.user_id = alert.user_id AND read.notification_id = 'stock_alert:' || alert.id
    WHERE alert.user_id = p_user_id AND alert.notified_at >= now() - interval '90 days'
  ) inbox ORDER BY inbox.created_at DESC, inbox.id DESC LIMIT 100;
$$;

ALTER TABLE public.customer_push_devices ADD COLUMN IF NOT EXISTS stock_since timestamptz;

CREATE OR REPLACE FUNCTION public.save_customer_push_device_with_stock(
  p_id uuid, p_uid uuid, p_sid uuid, p_fid text, p_orders boolean, p_reviews boolean,
  p_marketing boolean, p_stock boolean
)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF NOT public.save_customer_push_device(p_id, p_uid, p_sid, p_fid, p_orders, p_reviews, p_marketing) THEN
    RETURN false;
  END IF;
  UPDATE public.customer_push_devices
  SET stock_since = CASE WHEN p_stock THEN COALESCE(stock_since, now()) ELSE NULL END
  WHERE id = p_id AND user_id = p_uid AND mobile_session_id = p_sid;
  RETURN true;
END;
$$;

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
    CROSS JOIN LATERAL public.read_customer_inbox_with_stock_alerts(device.user_id) notice
    LEFT JOIN public.customer_push_deliveries job ON job.device_id = device.id AND job.notice_id = notice.id
    WHERE device.updated_at > now() - interval '30 days'
      AND notice.created_at > now() - interval '24 hours'
      AND NOT notice.is_read
      AND notice.created_at >= CASE notice.kind
        WHEN 'order' THEN device.orders_since WHEN 'chat' THEN device.orders_since
        WHEN 'review' THEN device.reviews_since
        WHEN 'new_product' THEN device.marketing_since WHEN 'sale' THEN device.marketing_since
        WHEN 'stock_alert' THEN device.stock_since END
      AND (job.device_id IS NULL OR (job.finished_at IS NULL AND job.retry_at <= now() AND job.attempts < 5))
    ORDER BY notice.created_at, device.id, notice.id
    LIMIT 20
  ), claimed AS (
    INSERT INTO public.customer_push_deliveries AS job (device_id, notice_id, claim, attempts, retry_at)
    SELECT id, notice_id, gen_random_uuid(), 1, now() + interval '3 minutes' FROM candidates
    ON CONFLICT (device_id, notice_id) DO UPDATE SET
      claim = excluded.claim, attempts = job.attempts + 1, retry_at = excluded.retry_at
    WHERE job.finished_at IS NULL AND job.retry_at <= now() AND job.attempts < 5
    RETURNING job.*
  )
  SELECT job.device_id, c.fid, job.notice_id, c.kind, c.status, job.claim, job.attempts
  FROM claimed job JOIN candidates c ON c.id = job.device_id AND c.notice_id = job.notice_id;
$$;

REVOKE ALL ON FUNCTION payment_internal.notify_customer_stock_alerts() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.subscribe_customer_stock_alert(uuid, uuid, uuid, uuid),
  public.read_customer_inbox_with_stock_alerts(uuid),
  public.save_customer_push_device_with_stock(uuid, uuid, uuid, text, boolean, boolean, boolean, boolean),
  public.claim_customer_push_deliveries() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.subscribe_customer_stock_alert(uuid, uuid, uuid, uuid),
  public.read_customer_inbox_with_stock_alerts(uuid),
  public.save_customer_push_device_with_stock(uuid, uuid, uuid, text, boolean, boolean, boolean, boolean),
  public.claim_customer_push_deliveries() TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
