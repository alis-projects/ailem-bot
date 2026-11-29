-- ============================================================================
-- walk_in_customers and stock_notifications — admin only
-- Foydalanuvchilar audit 2026-11-28 (audit-reports/2026-11-28-users), item 3
--
-- BEFORE (production, read-only check 2026-11-29):
--   * walk_in_customers: RLS DISABLED, anon and authenticated had every right
--     (incl. TRUNCATE) → anyone with the public anon key read the names,
--     phones and notes of in-store customers and could change or wipe them;
--     update_walk_in_customer_stats(text, numeric) executable by anon
--   * stock_notifications: RLS DISABLED, anon and authenticated had every
--     right → anyone could list who waits for which product (user_id) and add
--     or delete subscriptions in anyone's name
--
-- AFTER:
--   * both tables: RLS ON, no rights for anon; authenticated only through
--     is_admin() policies (Do'kondagi mijozlar, Ombor so'rovlari, the
--     back-in-stock notifier run from the admin panel)
--   * a customer's own subscription goes through the app server
--     (/api/stock-notifications, customer from the session cookie)
--   * update_walk_in_customer_stats: not executable by anon
--
-- Idempotent. Run AFTER the app release that uses /api/stock-notifications
-- (the old product page subscribed directly and would stop working).
-- ============================================================================

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.admin_users) THEN
    RAISE EXCEPTION 'secure-walkin-stock-notifications: admin_users is empty';
  END IF;
  IF to_regprocedure('public.is_admin()') IS NULL THEN
    RAISE EXCEPTION 'secure-walkin-stock-notifications: public.is_admin() is missing';
  END IF;
END $$;

-- 1. walk_in_customers
ALTER TABLE public.walk_in_customers ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE p record;
BEGIN
  FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'walk_in_customers' LOOP
    EXECUTE format('DROP POLICY %I ON public.walk_in_customers', p.policyname);
  END LOOP;
END $$;
REVOKE ALL ON public.walk_in_customers FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.walk_in_customers TO authenticated;
GRANT ALL ON public.walk_in_customers TO service_role;
CREATE POLICY walk_in_customers_admin_all ON public.walk_in_customers
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DO $$
BEGIN
  IF to_regprocedure('public.update_walk_in_customer_stats(text, numeric)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.update_walk_in_customer_stats(text, numeric) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.update_walk_in_customer_stats(text, numeric) TO authenticated, service_role;
  END IF;
END $$;

-- 2. stock_notifications
ALTER TABLE public.stock_notifications ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE p record;
BEGIN
  FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_notifications' LOOP
    EXECUTE format('DROP POLICY %I ON public.stock_notifications', p.policyname);
  END LOOP;
END $$;
REVOKE ALL ON public.stock_notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE, DELETE ON public.stock_notifications TO authenticated;
GRANT ALL ON public.stock_notifications TO service_role;
CREATE POLICY stock_notifications_admin_read ON public.stock_notifications
  FOR SELECT TO authenticated USING (public.is_admin());
CREATE POLICY stock_notifications_admin_update ON public.stock_notifications
  FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY stock_notifications_admin_delete ON public.stock_notifications
  FOR DELETE TO authenticated USING (public.is_admin());

COMMIT;

-- POST-CHECK (read-only, expected values in comments):
-- select relname, relrowsecurity from pg_class where oid in ('public.walk_in_customers'::regclass, 'public.stock_notifications'::regclass);  -- both true
-- select table_name, grantee, string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants
--  where table_schema = 'public' and table_name in ('walk_in_customers','stock_notifications') and grantee in ('anon','authenticated') group by 1, 2;
--   -- anon: none; authenticated: walk_in DELETE,INSERT,SELECT,UPDATE; stock DELETE,SELECT,UPDATE
-- select tablename, policyname, cmd from pg_policies where tablename in ('walk_in_customers','stock_notifications');  -- only *_admin_* policies
-- select has_function_privilege('anon', 'public.update_walk_in_customer_stats(text, numeric)', 'EXECUTE');           -- false
-- select count(*) from public.walk_in_customers; select count(*) from public.stock_notifications;                    -- unchanged (1 / 1 on 2026-11-29)
