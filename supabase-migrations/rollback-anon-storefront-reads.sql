-- Restore the grants and Uzum insert policy verified by the forward migration.
-- Use only after restrict-anon-storefront-reads.sql applied successfully.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $guard$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'Run the storefront ACL rollback as postgres, the original grantor';
  END IF;
END
$guard$;

GRANT SELECT ON TABLE public.categories, public.pickup_points, public.shipping_rates TO anon;
GRANT SELECT (id, category_name, updated_at) ON TABLE public.products TO anon;
GRANT SELECT (id, product_id, user_name, rating, comment, images, verified, approved, created_at, updated_at)
  ON TABLE public.reviews TO anon;
GRANT SELECT (id, banners, sale_banner, sale_timer, updated_at) ON TABLE public.app_settings TO anon;
GRANT EXECUTE ON FUNCTION public.get_essential_data(boolean), public.get_catalog_product(uuid) TO anon;
GRANT INSERT (product_id) ON TABLE public.uzum_clicks TO anon, authenticated;
CREATE POLICY uzum_clicks_storefront_insert ON public.uzum_clicks
  FOR INSERT TO anon, authenticated
  WITH CHECK (product_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_id));

NOTIFY pgrst, 'reload schema';
COMMIT;
