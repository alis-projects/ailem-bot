-- ============================================================================
-- Public reviews without author / order ids; payment status details only for
-- the buyer
-- «Sharhlar» audit 2026-11-29, item 11
--
-- BEFORE:
--   * get_essential_data() (storefront catalog, also the server-rendered home
--     page) gave non-admins whole review rows: user_id and order_id included
--   * anon could SELECT every column of approved reviews (column grants
--     include user_id, order_id)
--   * /api/orders/status?ref=<order number or id> showed anyone the items,
--     totals and payment method of any order
--
-- AFTER:
--   * get_essential_data(): reviews for non-admins without user_id and
--     order_id (text, rating, approved photos, verified stay); admins get the
--     whole row as before. Everything else in the function is unchanged.
--   * anon may SELECT only the public review columns (no user_id, order_id);
--     authenticated (admin panel) unchanged
--   * orders.status_token_hash: SHA-256 of a random token handed to the buyer
--     when the order is created (and put into the payment return link). With
--     it — or as the signed-in owner — /api/orders/status shows the order;
--     anyone else sees only its number and status.
--
-- Idempotent. Run BEFORE the app release (the old app reads reviews with
-- select('*') as anon and would get "permission denied" for the closed
-- columns; the new app asks for the public columns only). The status token
-- column is unused by the old app.
-- ============================================================================

BEGIN;

-- 0. Preflight: the catalog function is the expected one (or already changed)
DO $$
DECLARE
  v_md5 text;
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = to_regprocedure('public.get_essential_data(boolean)');
  IF v_md5 IS NULL THEN
    RAISE EXCEPTION 'secure-public-reviews: get_essential_data(boolean) is missing';
  END IF;
  IF v_md5 <> 'c86f37e37127f4017da4cadeb1d3d157'
     AND position('public_review_fields' in (SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure('public.get_essential_data(boolean)'))) = 0 THEN
    RAISE EXCEPTION 'secure-public-reviews: get_essential_data has an unexpected definition (md5 %) — check it first', v_md5;
  END IF;
END $$;

-- 1. Catalog: reviews without author / order ids for non-admins
CREATE OR REPLACE FUNCTION public.get_essential_data(lightweight boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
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
  -- of visible products, without user_id / order_id (public_review_fields);
  -- admins get everything (moderation queue).
  SELECT COALESCE(jsonb_agg(
    (CASE WHEN v_admin THEN row_to_json(r)::jsonb
          ELSE row_to_json(r)::jsonb - 'user_id' - 'order_id' END)
    || jsonb_build_object(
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

-- 2. Direct reads: anon gets the public review columns only
REVOKE SELECT ON public.reviews FROM anon;
GRANT SELECT (id, product_id, user_name, rating, comment, images, verified, approved, created_at, updated_at)
  ON public.reviews TO anon;

-- 3. Payment status: token for the buyer (hash only; the token is never stored)
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS status_token_hash text;

COMMIT;

-- POST-CHECK (read-only, expected values in comments):
-- select has_column_privilege('anon', 'public.reviews', 'user_id', 'SELECT'),
--        has_column_privilege('anon', 'public.reviews', 'order_id', 'SELECT'),
--        has_column_privilege('anon', 'public.reviews', 'comment', 'SELECT');          -- f, f, t
-- select position('public_review_fields' in prosrc) > 0 from pg_proc where proname = 'get_essential_data';  -- t
-- select prosecdef from pg_proc where proname = 'get_essential_data';                        -- t
-- select column_name from information_schema.columns where table_name = 'orders' and column_name = 'status_token_hash';  -- status_token_hash
-- select has_column_privilege('anon', 'public.orders', 'status_token_hash', 'SELECT');      -- f
