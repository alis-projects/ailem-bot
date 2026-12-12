-- Apply before deploying the inventory alert code.
BEGIN;

DO $migration$
BEGIN
  IF EXISTS (
    SELECT 1 FROM (VALUES
      (to_regprocedure('payment_internal.record_inventory_crossings()'), '74e56e68b3da9347306b9d9c3b675932'),
      (to_regprocedure('public.claim_inventory_alerts()'), '4323721149c87df9057caf49bb13566a')
    ) AS expected(target, body_hash)
    JOIN pg_proc ON oid = expected.target
    WHERE md5(prosrc) <> expected.body_hash
  ) THEN
    RAISE EXCEPTION 'Unexpected existing inventory alert function';
  END IF;
END;
$migration$;

CREATE TABLE IF NOT EXISTS payment_internal.inventory_alerts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_name text NOT NULL,
  variant_label text,
  stock integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('low', 'out')),
  attempted_at timestamptz
);
CREATE INDEX IF NOT EXISTS inventory_alerts_pending ON payment_internal.inventory_alerts (id)
  WHERE attempted_at IS NULL;
ALTER TABLE payment_internal.inventory_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON payment_internal.inventory_alerts FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION payment_internal.record_inventory_crossings()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog
AS $function$
DECLARE
  saved_threshold numeric;
  threshold integer := 10;
BEGIN
  SELECT payment_internal.json_num(inventory -> 'low_stock_threshold') INTO saved_threshold
  FROM public.app_settings WHERE id = 1;
  IF saved_threshold BETWEEN 0 AND 1000 AND trunc(saved_threshold) = saved_threshold THEN
    threshold := saved_threshold::integer;
  END IF;

  -- The product row lock serializes stock transitions, even when two orders
  -- decrement different variants of the same product at the same time.
  WITH positions AS (
    SELECT snapshot.is_old,
      CASE
        WHEN item.variant IS NULL THEN 'product'
        WHEN NULLIF(item.variant ->> 'variantId', '') IS NOT NULL THEN 'id:' || (item.variant ->> 'variantId')
        ELSE 'selection:' || jsonb_build_array(
          lower(btrim(item.variant ->> 'color')), lower(btrim(item.variant ->> 'size'))
        )::text
      END AS position_key,
      NULLIF(concat_ws(' / ', NULLIF(item.variant ->> 'color', ''), NULLIF(item.variant ->> 'size', '')), '') AS label,
      COALESCE(CASE WHEN item.variant IS NULL THEN snapshot.stock
        ELSE payment_internal.json_num(item.variant -> 'stock') END, 0) AS stock
    FROM (VALUES (true, OLD.stock, OLD.variants), (false, NEW.stock, NEW.variants))
      AS snapshot(is_old, stock, variants)
    LEFT JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(snapshot.variants) = 'array' THEN snapshot.variants ELSE '[]'::jsonb END
    ) AS item(variant) ON true
  ),
  unique_positions AS (
    SELECT is_old, position_key, min(label) AS label, min(stock) AS stock
    FROM positions GROUP BY is_old, position_key HAVING count(*) = 1
  )
  INSERT INTO payment_internal.inventory_alerts (product_name, variant_label, stock, kind)
  SELECT NEW.name, after.label, after.stock, CASE WHEN after.stock = 0 THEN 'out' ELSE 'low' END
  FROM unique_positions AS before
  JOIN unique_positions AS after USING (position_key)
  WHERE before.is_old AND NOT after.is_old
    AND ((before.stock > 0 AND after.stock = 0)
      OR (before.stock > threshold AND after.stock > 0 AND after.stock <= threshold));

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION payment_internal.record_inventory_crossings() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS products_inventory_crossings ON public.products;
CREATE TRIGGER products_inventory_crossings
AFTER UPDATE OF stock, variants ON public.products FOR EACH ROW
WHEN (OLD.stock IS DISTINCT FROM NEW.stock OR OLD.variants IS DISTINCT FROM NEW.variants)
EXECUTE FUNCTION payment_internal.record_inventory_crossings();

-- Reserve each event for a single send attempt. Telegram has no idempotency
-- key, so an ambiguous send is logged and is not automatically retried.
CREATE OR REPLACE FUNCTION public.claim_inventory_alerts()
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO pg_catalog
AS $function$
  WITH candidates AS (
    SELECT id FROM payment_internal.inventory_alerts
    WHERE attempted_at IS NULL ORDER BY id LIMIT 25 FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE payment_internal.inventory_alerts AS alerts SET attempted_at = now()
    FROM candidates WHERE alerts.id = candidates.id
    RETURNING alerts.id, alerts.product_name, alerts.variant_label, alerts.stock, alerts.kind
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(claimed) ORDER BY id), '[]'::jsonb) FROM claimed;
$function$;
REVOKE ALL ON FUNCTION public.claim_inventory_alerts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_inventory_alerts() TO service_role;
COMMIT;
