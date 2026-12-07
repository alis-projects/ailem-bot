-- secure-uzum-clicks.sql — admin launch review 2026-11-30 (Foydalanuvchilar audit, item 3)
--
-- uzum_clicks («Uzumda ko'rish» click counter): anon and authenticated could
-- read every click and had UPDATE / DELETE / TRUNCATE grants. Now:
--   * the storefront (anon / authenticated) can only ADD a click: product_id
--     of an existing product, nothing else (clicked_at / id from defaults);
--   * only admins read the counter («Mahsulotlar»);
--   * nobody changes or deletes clicks from the browser.
-- Safe to run twice. Does not touch any row. Run in the Supabase SQL Editor.
-- Rollback: not needed for the app (old and new app use the same calls); do
-- not restore the public SELECT.

BEGIN;

ALTER TABLE public.uzum_clicks ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE p record;
BEGIN
  FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'uzum_clicks' LOOP
    EXECUTE format('DROP POLICY %I ON public.uzum_clicks', p.policyname);
  END LOOP;
END $$;

REVOKE ALL ON public.uzum_clicks FROM PUBLIC, anon, authenticated;
GRANT INSERT (product_id) ON public.uzum_clicks TO anon, authenticated;
GRANT SELECT ON public.uzum_clicks TO authenticated;
GRANT ALL ON public.uzum_clicks TO service_role;

CREATE POLICY uzum_clicks_storefront_insert ON public.uzum_clicks
  FOR INSERT TO anon, authenticated
  WITH CHECK (product_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_id));

CREATE POLICY uzum_clicks_admin_read ON public.uzum_clicks
  FOR SELECT TO authenticated
  USING (public.is_admin());

COMMIT;

-- Check (read-only):
-- select policyname, cmd, roles from pg_policies where tablename = 'uzum_clicks';  -- 2 rows
-- select grantee, privilege_type from information_schema.role_table_grants where table_name = 'uzum_clicks' and grantee in ('anon','authenticated');  -- authenticated SELECT only (+ column INSERT)
