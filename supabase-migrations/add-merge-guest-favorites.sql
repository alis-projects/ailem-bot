-- Apply before deploying guest favorites merging.
BEGIN;

DO $migration$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid = to_regprocedure('public.merge_customer_guest_favorites(uuid,text[])')
      AND md5(prosrc) <> 'd04d71f8d61f61e28dc23c7156cd036e'
  ) THEN
    RAISE EXCEPTION 'Unexpected existing guest favorites function';
  END IF;
END;
$migration$;

CREATE OR REPLACE FUNCTION public.merge_customer_guest_favorites(p_user_id uuid, p_favorites text[])
RETURNS text[]
LANGUAGE sql
SECURITY INVOKER
SET search_path TO pg_catalog
AS $function$
  UPDATE public.users AS customer
  SET favorites = ARRAY (
    SELECT saved.id
    FROM unnest(customer.favorites) WITH ORDINALITY AS saved(id, position)
    WHERE saved.id IS NOT NULL
    GROUP BY saved.id ORDER BY min(saved.position)
  ) || ARRAY (
    SELECT product.id::text
    FROM unnest(p_favorites) WITH ORDINALITY AS guest(id, position)
    JOIN public.products AS product ON product.id = CASE
      WHEN guest.id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      THEN guest.id::uuid
    END
    WHERE product.visible IS DISTINCT FROM false
      AND NOT (product.id::text = ANY(COALESCE(array_remove(customer.favorites, NULL), '{}'::text[])))
    GROUP BY product.id ORDER BY min(guest.position)
    LIMIT GREATEST(0, 500 - COALESCE(cardinality(customer.favorites), 0))
  )
  WHERE customer.id = p_user_id
  RETURNING customer.favorites;
$function$;

REVOKE ALL ON FUNCTION public.merge_customer_guest_favorites(uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merge_customer_guest_favorites(uuid, text[]) TO service_role;

COMMIT;
