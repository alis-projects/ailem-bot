-- B10: Keep product/variant barcodes and disabled pickup points out of the
-- customer Data API. Run after deploying the app that calls get_catalog_product.
-- To roll back to the previous application image, first restore direct product
-- reads: GRANT SELECT ON public.products TO anon, authenticated;
-- The previous app can use the filtered catalog and pickup points as-is.

BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

CREATE OR REPLACE FUNCTION private.catalog_product_without_barcodes(product jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE STRICT
SET search_path = pg_catalog
AS $$
  SELECT (product - 'barcode') || jsonb_build_object(
    'variants', COALESCE((
      SELECT jsonb_agg(variant - 'barcode' ORDER BY position)
      FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(product -> 'variants') = 'array' THEN product -> 'variants' ELSE '[]'::jsonb END
      ) WITH ORDINALITY AS entry(variant, position)
      WHERE jsonb_typeof(variant) = 'object'
    ), '[]'::jsonb)
  );
$$;
REVOKE ALL ON FUNCTION private.catalog_product_without_barcodes(jsonb) FROM PUBLIC, anon, authenticated;

-- Retain the current catalog implementation (including review permissions
-- and ordering) behind an unexposed function. Existing clients still use
-- get_essential_data(lightweight) with the same response structure.
DO $$
BEGIN
  IF to_regprocedure('private.get_essential_data(boolean)') IS NULL THEN
    ALTER FUNCTION public.get_essential_data(boolean) SET SCHEMA private;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION private.get_essential_data(boolean) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_essential_data(lightweight boolean DEFAULT true)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  catalog jsonb := private.get_essential_data(lightweight);
  products jsonb;
BEGIN
  IF public.is_admin() THEN
    RETURN catalog;
  END IF;
  SELECT COALESCE(jsonb_agg(private.catalog_product_without_barcodes(product) ORDER BY position), '[]'::jsonb)
    INTO products
    FROM jsonb_array_elements(catalog -> 'products') WITH ORDINALITY AS entry(product, position);
  RETURN jsonb_set(catalog, '{products}', products);
END;
$$;

REVOKE ALL ON FUNCTION public.get_essential_data(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_essential_data(boolean) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_catalog_product(p_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT CASE WHEN access.is_admin THEN to_jsonb(p)
              ELSE private.catalog_product_without_barcodes(to_jsonb(p)) END
  FROM public.products p
  CROSS JOIN (SELECT COALESCE(public.is_admin(), false) AS is_admin) access
  WHERE p.id = p_id AND (p.visible IS NOT FALSE OR access.is_admin);
$$;

REVOKE ALL ON FUNCTION public.get_catalog_product(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_catalog_product(uuid) TO anon, authenticated, service_role;

-- Retain proxy visibility, admin category counting and legacy edit checks.
-- The variant JSON requires the same protection as the barcode column.
REVOKE SELECT ON public.products FROM PUBLIC, anon, authenticated;
REVOKE SELECT (barcode, variants) ON public.products FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, category_name, updated_at) ON public.products TO anon, authenticated;

-- Restrictive so the existing permissive SELECT policy cannot bypass it.
-- is_active is a legacy column present on some older databases only.
DROP POLICY IF EXISTS pickup_points_active_or_admin ON public.pickup_points;
CREATE POLICY pickup_points_active_or_admin ON public.pickup_points
AS RESTRICTIVE FOR SELECT TO anon, authenticated
USING (
  (SELECT public.is_admin())
  OR (active IS TRUE AND (to_jsonb(pickup_points) ->> 'is_active') IS DISTINCT FROM 'false')
);

NOTIFY pgrst, 'reload schema';

COMMIT;
