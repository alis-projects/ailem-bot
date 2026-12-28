-- Apply after deploying the removal of Uzum click tracking, at least 24 hours
-- after the original storefront API cutover.
-- Run deploy/storefront-anon-read-inventory.sql before applying and compare
-- its results with the expected grants below. Review alternate RPCs separately.
-- Roll back with rollback-anon-storefront-reads.sql.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog;

-- Keep this manifest in step with the rollback file. Abort on drift instead of
-- applying a revocation for which the rollback would reconstruct different ACLs.
DO $preflight$
DECLARE
  drift text;
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'Run the storefront ACL migration as postgres, the expected grantor';
  END IF;

  WITH storefront_tables AS (
    SELECT c.oid, c.relname, c.relacl
    FROM pg_catalog.pg_class c
    WHERE c.relnamespace = 'public'::regnamespace
      AND c.relname IN ('products', 'categories', 'reviews', 'pickup_points', 'shipping_rates', 'app_settings')
  ),
  storefront_rpcs(signature) AS (
    VALUES ('public.get_essential_data(boolean)'), ('public.get_catalog_product(uuid)')
  ),
  expected_scope(object_name, column_name) AS (
    VALUES ('public.categories', ''), ('public.pickup_points', ''), ('public.shipping_rates', '')
    UNION ALL
    SELECT 'public.products', unnest(ARRAY['id', 'category_name', 'updated_at'])
    UNION ALL
    SELECT 'public.reviews', unnest(ARRAY[
      'id', 'product_id', 'user_name', 'rating', 'comment', 'images',
      'verified', 'approved', 'created_at', 'updated_at'
    ])
    UNION ALL
    SELECT 'public.app_settings', unnest(ARRAY['id', 'banners', 'sale_banner', 'sale_timer', 'updated_at'])
    UNION ALL
    SELECT signature, '' FROM storefront_rpcs
    UNION ALL
    SELECT 'public.uzum_clicks', 'product_id'
  ),
  expected AS (
    SELECT object_name, column_name, 'postgres'::regrole::oid AS grantor, 'anon'::regrole::oid AS grantee,
           false AS is_grantable
    FROM expected_scope
    UNION ALL
    SELECT 'public.uzum_clicks', 'product_id', 'postgres'::regrole::oid, 'authenticated'::regrole::oid, false
  ),
  actual(object_name, column_name, grantor, grantee, is_grantable) AS (
    SELECT format('public.%I', t.relname), '', a.grantor, a.grantee, a.is_grantable
    FROM storefront_tables t
    CROSS JOIN LATERAL pg_catalog.aclexplode(t.relacl) a
    WHERE a.grantee = 'anon'::regrole AND a.privilege_type = 'SELECT'
    UNION ALL
    SELECT format('public.%I', t.relname), col.attname::text, a.grantor, a.grantee, a.is_grantable
    FROM storefront_tables t
    JOIN pg_catalog.pg_attribute col ON col.attrelid = t.oid AND col.attnum > 0 AND NOT col.attisdropped
    CROSS JOIN LATERAL pg_catalog.aclexplode(col.attacl) a
    WHERE a.grantee = 'anon'::regrole AND a.privilege_type = 'SELECT'
    UNION ALL
    SELECT r.signature, '', a.grantor, a.grantee, a.is_grantable
    FROM storefront_rpcs r
    JOIN pg_catalog.pg_proc p ON p.oid = r.signature::regprocedure
    CROSS JOIN LATERAL pg_catalog.aclexplode(p.proacl) a
    WHERE a.grantee = 'anon'::regrole AND a.privilege_type = 'EXECUTE'
    UNION ALL
    SELECT 'public.uzum_clicks', '', a.grantor, a.grantee, a.is_grantable
    FROM pg_catalog.pg_class c
    CROSS JOIN LATERAL pg_catalog.aclexplode(c.relacl) a
    WHERE c.oid = 'public.uzum_clicks'::regclass
      AND a.grantee IN ('anon'::regrole, 'authenticated'::regrole) AND a.privilege_type = 'INSERT'
    UNION ALL
    SELECT 'public.uzum_clicks', col.attname::text, a.grantor, a.grantee, a.is_grantable
    FROM pg_catalog.pg_attribute col
    CROSS JOIN LATERAL pg_catalog.aclexplode(col.attacl) a
    WHERE col.attrelid = 'public.uzum_clicks'::regclass AND col.attnum > 0 AND NOT col.attisdropped
      AND a.grantee IN ('anon'::regrole, 'authenticated'::regrole) AND a.privilege_type = 'INSERT'
  ),
  differences AS (
    (SELECT * FROM expected EXCEPT SELECT * FROM actual)
    UNION
    (SELECT * FROM actual EXCEPT SELECT * FROM expected)
  )
  SELECT string_agg(DISTINCT format('%s%s (%s)', object_name,
    COALESCE('.' || NULLIF(column_name, ''), ''), grantee::regrole), ', ')
  INTO drift
  FROM differences;

  IF drift IS NOT NULL THEN
    RAISE EXCEPTION 'Existing storefront grants differ from the rollback manifest: %', drift
      USING HINT = 'Compare the production inventory with the migration and rollback before proceeding.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid = 'public.uzum_clicks'::regclass
      AND p.polname = 'uzum_clicks_storefront_insert'
      AND p.polcmd = 'a' AND p.polpermissive AND p.polqual IS NULL
      AND cardinality(p.polroles) = 2
      AND p.polroles @> ARRAY['anon'::regrole::oid, 'authenticated'::regrole::oid]
      AND regexp_replace(pg_get_expr(p.polwithcheck, p.polrelid), '[[:space:]]+', ' ', 'g')
          = '((product_id IS NOT NULL) AND (EXISTS ( SELECT 1 FROM public.products p WHERE (p.id = uzum_clicks.product_id))))'
  ) THEN
    RAISE EXCEPTION 'Existing Uzum click policy differs from the rollback manifest'
      USING HINT = 'Verify the storefront insert policy and both role lists before proceeding.';
  END IF;
END
$preflight$;

REVOKE SELECT ON TABLE public.categories, public.pickup_points, public.shipping_rates FROM anon RESTRICT;
REVOKE SELECT (id, category_name, updated_at) ON TABLE public.products FROM anon RESTRICT;
REVOKE SELECT (id, product_id, user_name, rating, comment, images, verified, approved, created_at, updated_at)
  ON TABLE public.reviews FROM anon RESTRICT;
REVOKE SELECT (id, banners, sale_banner, sale_timer, updated_at) ON TABLE public.app_settings FROM anon RESTRICT;
REVOKE EXECUTE ON FUNCTION public.get_essential_data(boolean), public.get_catalog_product(uuid) FROM anon RESTRICT;
REVOKE INSERT (product_id) ON TABLE public.uzum_clicks FROM anon, authenticated RESTRICT;
DROP POLICY uzum_clicks_storefront_insert ON public.uzum_clicks;

-- Effective checks include PUBLIC grants and inherited grants. Abort instead
-- of changing those roles or leaving an unintended path available to anon.
DO $verify$
DECLARE
  target regclass;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'public.products'::regclass, 'public.categories'::regclass, 'public.reviews'::regclass,
    'public.pickup_points'::regclass, 'public.shipping_rates'::regclass, 'public.app_settings'::regclass
  ]
  LOOP
    IF has_any_column_privilege('anon', target, 'SELECT') THEN
      RAISE EXCEPTION 'anon still inherits SELECT on %', target;
    END IF;
  END LOOP;

  IF has_function_privilege('anon', 'public.get_essential_data(boolean)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.get_catalog_product(uuid)', 'EXECUTE')
  THEN
    RAISE EXCEPTION 'anon still inherits EXECUTE on a storefront RPC';
  END IF;

  IF has_any_column_privilege('anon', 'public.uzum_clicks', 'INSERT')
    OR has_any_column_privilege('authenticated', 'public.uzum_clicks', 'INSERT')
  THEN
    RAISE EXCEPTION 'anon or authenticated still inherits INSERT on public.uzum_clicks';
  END IF;
END
$verify$;

NOTIFY pgrst, 'reload schema';
COMMIT;
