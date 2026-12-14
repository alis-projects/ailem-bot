-- In-app notifications. Apply before deploying the inbox endpoints.
BEGIN;

CREATE TABLE IF NOT EXISTS public.customer_inbox_reads (
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  notification_id text NOT NULL CHECK (char_length(notification_id) BETWEEN 1 AND 100),
  read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, notification_id)
);

CREATE TABLE IF NOT EXISTS public.customer_inbox_preferences (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  marketing_enabled boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS public.customer_support_threads (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  session_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid()
);

CREATE TABLE IF NOT EXISTS public.customer_announcements (
  id uuid PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('new_product', 'sale')),
  product_id uuid REFERENCES public.products(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 100),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'new_product' OR product_id IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS customer_announcements_one_per_product
  ON public.customer_announcements(product_id) WHERE kind = 'new_product';
CREATE INDEX IF NOT EXISTS customer_announcements_recent
  ON public.customer_announcements(created_at DESC);

ALTER TABLE public.customer_inbox_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_inbox_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_support_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_announcements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_inbox_reads, public.customer_inbox_preferences,
  public.customer_support_threads, public.customer_announcements
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.customer_inbox_reads, public.customer_support_threads,
  public.customer_announcements TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.customer_inbox_preferences TO service_role;

CREATE OR REPLACE FUNCTION public.read_customer_notification_inbox(p_user_id uuid)
RETURNS TABLE (
  id text, kind text, status text, title text, body text, created_at timestamptz,
  order_ref text, product_id uuid, is_read boolean
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  WITH own_orders AS MATERIALIZED (
    SELECT o.id::text AS db_id, COALESCE(NULLIF(o.order_number, ''), o.id::text) AS ref,
           o.status, o.items
    FROM public.orders o WHERE o.user_id::text = p_user_id::text
  ), recent_events AS MATERIALIZED (
    SELECT e.id, o.ref, o.db_id, e.to_status, e.at
    FROM own_orders o JOIN public.order_status_events e ON e.order_id = o.db_id
    WHERE e.at >= now() - interval '90 days'
      AND e.to_status IN ('approved', 'shipped', 'delivered', 'completed', 'rejected', 'cancelled', 'return_pending', 'refunded')
  ), review_requests AS (
    SELECT DISTINCT ON (p.id) p.id, p.name, o.ref, e.at
    FROM own_orders o
    JOIN recent_events e ON e.db_id = o.db_id AND e.to_status IN ('delivered', 'completed')
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(o.items) = 'array' THEN o.items ELSE '[]'::jsonb END
    ) AS item(value)
    JOIN public.products p ON p.id::text = COALESCE(item.value->>'productId', item.value->>'product_id', item.value->>'id')
    WHERE o.status IN ('delivered', 'completed')
      AND NOT EXISTS (
        SELECT 1 FROM public.reviews r WHERE r.user_id = p_user_id AND r.product_id = p.id
      )
    ORDER BY p.id, e.at DESC, e.id DESC
  ), candidates AS (
    SELECT 'order:' || e.id AS id, 'order'::text AS kind, e.to_status AS status,
           NULL::text AS title, NULL::text AS body, e.at AS created_at,
           e.ref AS order_ref, NULL::uuid AS product_id
    FROM recent_events e
    UNION ALL
    SELECT 'review:' || r.id, 'review', NULL, NULL, r.name, r.at, r.ref, r.id
    FROM review_requests r
    UNION ALL
    SELECT 'chat:' || m.id, 'chat', NULL, NULL, left(m.message, 160), m.created_at, NULL, NULL
    FROM public.customer_support_threads t
    JOIN public.support_messages m ON m.session_id = t.session_id::text
    WHERE t.user_id = p_user_id AND m.sender = 'admin' AND m.created_at >= now() - interval '90 days'
    UNION ALL
    SELECT 'announcement:' || a.id, a.kind, NULL, a.title, a.body, a.created_at, NULL, a.product_id
    FROM public.customer_announcements a
    LEFT JOIN public.products p ON p.id = a.product_id
    WHERE a.created_at >= now() - interval '90 days'
      AND (a.product_id IS NULL OR (p.id IS NOT NULL AND p.visible IS DISTINCT FROM false))
      AND COALESCE((SELECT s.marketing_enabled FROM public.customer_inbox_preferences s WHERE s.user_id = p_user_id), true)
  )
  SELECT c.id, c.kind, c.status, c.title, c.body, c.created_at, c.order_ref, c.product_id,
         r.notification_id IS NOT NULL
  FROM candidates c
  LEFT JOIN public.customer_inbox_reads r ON r.user_id = p_user_id AND r.notification_id = c.id
  ORDER BY c.created_at DESC, c.id DESC
  LIMIT 100;
$$;
REVOKE ALL ON FUNCTION public.read_customer_notification_inbox(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_customer_notification_inbox(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.publish_customer_announcement(
  p_id uuid, p_kind text, p_product_id uuid, p_title text, p_body text,
  p_admin_id uuid, p_admin_email text
)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  published public.customer_announcements;
BEGIN
  IF p_product_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.products p WHERE p.id = p_product_id AND p.visible IS DISTINCT FROM false
  ) THEN
    RETURN 'product_unavailable';
  END IF;

  INSERT INTO public.customer_announcements (id, kind, product_id, title, body)
  VALUES (p_id, p_kind, p_product_id, p_title, p_body)
  ON CONFLICT DO NOTHING RETURNING * INTO published;

  IF NOT FOUND THEN
    IF EXISTS (
      SELECT 1 FROM public.customer_announcements a WHERE a.id = p_id
        AND a.kind = p_kind AND a.product_id IS NOT DISTINCT FROM p_product_id
        AND a.title = p_title AND a.body = p_body
    ) THEN
      RETURN 'published';
    END IF;
    RETURN 'duplicate';
  END IF;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, admin_id, admin_email, new_data)
  VALUES ('customer_announcement.publish', 'customer_announcement', published.id::text, p_admin_id, p_admin_email, to_jsonb(published));
  RETURN 'published';
END;
$$;
REVOKE ALL ON FUNCTION public.publish_customer_announcement(uuid, text, uuid, text, text, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.publish_customer_announcement(uuid, text, uuid, text, text, uuid, text)
  TO service_role;

COMMIT;
