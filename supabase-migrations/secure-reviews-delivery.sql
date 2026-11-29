-- ============================================================================
-- reviews, shipping_rates, pickup_points — storefront reads, admin writes
-- Foydalanuvchilar audit 2026-11-28 (audit-reports/2026-11-28-users), item 3
--
-- BEFORE (production, read-only check 2026-11-29):
--   * RLS DISABLED on all three; anon and authenticated had every right
--     (incl. TRUNCATE) → anyone with the public anon key could insert an
--     already approved review, approve / delete reviews, change delivery
--     prices and pickup points
--   * get_essential_data (catalog for every visitor) returned ALL reviews,
--     unapproved included; the storefront only hid them in the browser
--   * /api/admin/shipping-rates and /api/admin/pickup-points were protected
--     by ADMIN_PASSWORD, whose value is the placeholder compiled into the
--     public JS bundle (fixed in the app part of this release)
--
-- AFTER:
--   * reviews: RLS ON; anon / authenticated read only APPROVED reviews;
--     admins (is_admin) read all and may approve / delete; nobody inserts
--     directly — customers submit through /api/reviews (server: author from
--     the session, purchase checked, approved = false)
--   * get_essential_data: unapproved reviews only for admins (one changed
--     WHERE; refuses to run if the live function differs from the expected one)
--   * shipping_rates, pickup_points: RLS ON; anon / authenticated read
--     (checkout); no client writes — admins change them through
--     /api/admin/* (Supabase admin session, service role)
--
-- Idempotent. Run AFTER the app release that uses /api/reviews and the
-- admin-session check in /api/admin/* (old app: reviews could not be
-- submitted, the old admin delivery screens keep working through the routes).
-- ============================================================================

BEGIN;

-- 0. Preflight
DO $$
DECLARE v_md5 text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.admin_users) THEN
    RAISE EXCEPTION 'secure-reviews-delivery: admin_users is empty';
  END IF;
  IF to_regprocedure('public.is_admin()') IS NULL THEN
    RAISE EXCEPTION 'secure-reviews-delivery: public.is_admin() is missing';
  END IF;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public.get_essential_data(boolean)'::regprocedure;
  -- expected: the version from restrict-hidden-products.sql, or this file's
  -- own version (re-run)
  IF v_md5 IS DISTINCT FROM '1983012edc903ef1a6e5964c5a7a4e5c' AND v_md5 IS DISTINCT FROM 'c86f37e37127f4017da4cadeb1d3d157' THEN
    RAISE EXCEPTION 'secure-reviews-delivery: get_essential_data differs from the expected version (md5 %)', v_md5;
  END IF;
END $$;

-- 1. reviews
ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE p record;
BEGIN
  FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'reviews' LOOP
    EXECUTE format('DROP POLICY %I ON public.reviews', p.policyname);
  END LOOP;
END $$;
REVOKE ALL ON public.reviews FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.reviews TO anon, authenticated;
GRANT UPDATE (approved), DELETE ON public.reviews TO authenticated;
GRANT ALL ON public.reviews TO service_role;
CREATE POLICY reviews_read_approved ON public.reviews
  FOR SELECT TO anon, authenticated USING (approved IS TRUE OR public.is_admin());
CREATE POLICY reviews_admin_moderate ON public.reviews
  FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY reviews_admin_delete ON public.reviews
  FOR DELETE TO authenticated USING (public.is_admin());

-- 2. catalog: unapproved reviews only for admins
CREATE OR REPLACE FUNCTION public.get_essential_data(lightweight boolean DEFAULT true)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  result jsonb;
  products_data jsonb;
  categories_data jsonb;
  reviews_data jsonb;
  v_admin boolean := COALESCE(public.is_admin(), false);
BEGIN
  -- Categories (ordered by created_at ascending) — unchanged
  SELECT COALESCE(jsonb_agg(row_to_json(c)::jsonb ORDER BY c.created_at ASC), '[]'::jsonb)
  INTO categories_data
  FROM categories c;

  -- Reviews with product name and image. Customers get only APPROVED reviews
  -- of visible products; admins get everything (moderation queue).
  SELECT COALESCE(jsonb_agg(
    row_to_json(r)::jsonb || jsonb_build_object(
      'product_name', p.name,
      'product_image', p.image
    )
    ORDER BY r.created_at DESC
  ), '[]'::jsonb)
  INTO reviews_data
  FROM reviews r
  LEFT JOIN products p ON r.product_id = p.id
  WHERE v_admin OR (p.visible IS NOT FALSE AND r.approved IS TRUE);

  -- Products (lightweight excludes heavy columns); hidden ones only for admins
  IF lightweight THEN
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'name', p.name,
        'price', p.price,
        'original_price', p.original_price,
        'image', p.image,
        'stock', p.stock,
        'weight', p.weight,
        'category_name', p.category_name,
        'material', p.material,
        'colors', p.colors,
        'sizes', p.sizes,
        'tags', p.tags,
        'badge', p.badge,
        'visible', p.visible,
        'variants', COALESCE(p.variants, '[]'::jsonb),
        'volume_pricing', p.volume_pricing,
        'rating', p.rating,
        'review_count', p.review_count,
        'barcode', p.barcode,
        'uzum_url', p.uzum_url,
        'created_at', p.created_at
      )
      ORDER BY p.created_at DESC
    ), '[]'::jsonb)
    INTO products_data
    FROM products p
    WHERE v_admin OR p.visible IS NOT FALSE;
  ELSE
    SELECT COALESCE(jsonb_agg(row_to_json(p)::jsonb ORDER BY p.created_at DESC), '[]'::jsonb)
    INTO products_data
    FROM products p
    WHERE v_admin OR p.visible IS NOT FALSE;
  END IF;

  result := jsonb_build_object(
    'products', products_data,
    'categories', categories_data,
    'reviews', reviews_data
  );

  RETURN result;
END;
$function$;

-- 3. shipping_rates, pickup_points: read for the storefront, no client writes
DO $$
DECLARE t text; p record;
BEGIN
  FOREACH t IN ARRAY ARRAY['shipping_rates', 'pickup_points'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = t LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, t);
    END LOOP;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO anon, authenticated USING (true)', t || '_storefront_read', t);
  END LOOP;
END $$;

COMMIT;

-- POST-CHECK (read-only, expected values in comments):
-- select relname, relrowsecurity from pg_class where oid in ('public.reviews'::regclass, 'public.shipping_rates'::regclass, 'public.pickup_points'::regclass);  -- all true
-- select table_name, grantee, string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants
--  where table_schema = 'public' and table_name in ('reviews','shipping_rates','pickup_points') and grantee in ('anon','authenticated') group by 1, 2;
--   -- SELECT everywhere; plus reviews/authenticated: DELETE (and column UPDATE approved)
-- select md5(prosrc) from pg_proc where oid = 'public.get_essential_data(boolean)'::regprocedure;   -- c86f37e37127f4017da4cadeb1d3d157
-- select count(*) from public.reviews; select count(*) from public.shipping_rates; select count(*) from public.pickup_points;  -- unchanged (0 / 13 / 206 on 2026-11-29)
