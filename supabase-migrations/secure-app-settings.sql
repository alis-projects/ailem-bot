-- ============================================================================
-- URGENT: app_settings — writes only after a server-side admin check
-- Foydalanuvchilar audit 2026-11-28 (audit-reports/2026-11-28-users), item 1
--
-- BEFORE (production, read-only check 2026-11-28):
--   * RLS on public.app_settings was DISABLED
--   * anon and authenticated had INSERT / UPDATE / DELETE / TRUNCATE
--   * bonus_config (purchaseBonus %, referralCommission %) is read by the
--     payment functions (payment_internal fulfil / payme_* / admin_approve_order)
--     → anyone with the public anon key could raise the bonus percentage that
--     the next paid order credits, or wipe the banners
--   * values checked against the verified backup of 2026-11-26: unchanged
--
-- AFTER:
--   * RLS ON; anon / authenticated may only SELECT the storefront columns
--     (id, banners, sale_banner, sale_timer, updated_at) — nothing else, no writes
--   * admins read everything with admin_get_settings() and change it with
--     admin_update_settings(jsonb): SECURITY DEFINER, is_admin() check, input
--     validation, audit_logs row in the same transaction
--   * the app server and the payment functions are unaffected (service_role /
--     SECURITY DEFINER bypass RLS)
--
-- Idempotent. Run AFTER the app release that uses admin_get_settings /
-- admin_update_settings (the old admin panel would lose saving settings; the
-- old storefront select('*') would lose the banners until the new app is live).
-- ============================================================================

BEGIN;

-- 0. Preflight
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.app_settings WHERE id = 1) THEN
    RAISE EXCEPTION 'secure-app-settings: app_settings row id = 1 is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.admin_users) THEN
    RAISE EXCEPTION 'secure-app-settings: admin_users is empty — nobody could save settings';
  END IF;
  IF to_regprocedure('public.is_admin()') IS NULL THEN
    RAISE EXCEPTION 'secure-app-settings: public.is_admin() is missing';
  END IF;
END $$;

-- 1. Table: RLS on, storefront columns readable, no client writes
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE p record;
BEGIN
  FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'app_settings' LOOP
    EXECUTE format('DROP POLICY %I ON public.app_settings', p.policyname);
  END LOOP;
END $$;

CREATE POLICY app_settings_storefront_read ON public.app_settings
  FOR SELECT TO anon, authenticated USING (true);

REVOKE ALL ON public.app_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, banners, sale_banner, sale_timer, updated_at) ON public.app_settings TO anon, authenticated;
GRANT ALL ON public.app_settings TO service_role;

-- 2. Admin read: every column
CREATE OR REPLACE FUNCTION public.admin_get_settings()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RETURN jsonb_build_object('result', 'forbidden');
  END IF;
  RETURN jsonb_build_object('result', 'ok', 'settings',
    (SELECT to_jsonb(s) FROM public.app_settings s WHERE s.id = 1));
END;
$$;
REVOKE ALL ON FUNCTION public.admin_get_settings() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_settings() TO authenticated;

-- 3. Admin write: only known keys, validated, audited in the same transaction
--    p_changes: any subset of {banners, sale_banner, sale_timer, bonus_config, inventory}
CREATE OR REPLACE FUNCTION public.admin_update_settings(p_changes jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_key text;
  v_val jsonb;
  v_old public.app_settings%ROWTYPE;
  v_new public.app_settings%ROWTYPE;
  v_old_part jsonb := '{}'::jsonb;
  v_new_part jsonb := '{}'::jsonb;
  v_num numeric;
BEGIN
  IF NOT public.is_admin() THEN
    RETURN jsonb_build_object('result', 'forbidden');
  END IF;
  IF p_changes IS NULL OR jsonb_typeof(p_changes) IS DISTINCT FROM 'object' OR p_changes = '{}'::jsonb THEN
    RETURN jsonb_build_object('result', 'invalid', 'field', NULL);
  END IF;

  -- validate every key before changing anything
  FOR v_key, v_val IN SELECT key, value FROM jsonb_each(p_changes) LOOP
    IF v_key = 'banners' THEN
      IF jsonb_typeof(v_val) IS DISTINCT FROM 'array' OR jsonb_array_length(v_val) > 20
         OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_val) e WHERE jsonb_typeof(e) IS DISTINCT FROM 'object') THEN
        RETURN jsonb_build_object('result', 'invalid', 'field', v_key);
      END IF;
    ELSIF v_key IN ('sale_banner', 'sale_timer') THEN
      IF COALESCE(jsonb_typeof(v_val), '') NOT IN ('object', 'null') THEN
        RETURN jsonb_build_object('result', 'invalid', 'field', v_key);
      END IF;
    ELSIF v_key = 'bonus_config' THEN
      -- exactly the two percentages the payment functions read, 0..100
      -- IS DISTINCT FROM: a missing key gives NULL, which must also be refused
      IF jsonb_typeof(v_val) IS DISTINCT FROM 'object'
         OR (SELECT count(*) FROM jsonb_object_keys(v_val) k WHERE k NOT IN ('purchaseBonus', 'referralCommission')) > 0
         OR jsonb_typeof(v_val -> 'purchaseBonus') IS DISTINCT FROM 'number'
         OR jsonb_typeof(v_val -> 'referralCommission') IS DISTINCT FROM 'number' THEN
        RETURN jsonb_build_object('result', 'invalid', 'field', v_key);
      END IF;
      FOREACH v_num IN ARRAY ARRAY[(v_val ->> 'purchaseBonus')::numeric, (v_val ->> 'referralCommission')::numeric] LOOP
        IF v_num < 0 OR v_num > 100 THEN
          RETURN jsonb_build_object('result', 'invalid', 'field', v_key);
        END IF;
      END LOOP;
    ELSIF v_key = 'inventory' THEN
      IF jsonb_typeof(v_val) IS DISTINCT FROM 'object'
         OR (SELECT count(*) FROM jsonb_object_keys(v_val) k WHERE k <> 'low_stock_threshold') > 0
         OR jsonb_typeof(v_val -> 'low_stock_threshold') IS DISTINCT FROM 'number'
         OR (v_val ->> 'low_stock_threshold')::numeric <> trunc((v_val ->> 'low_stock_threshold')::numeric)
         OR (v_val ->> 'low_stock_threshold')::numeric < 0
         OR (v_val ->> 'low_stock_threshold')::numeric > 1000000 THEN
        RETURN jsonb_build_object('result', 'invalid', 'field', v_key);
      END IF;
    ELSE
      RETURN jsonb_build_object('result', 'invalid', 'field', v_key);
    END IF;
  END LOOP;

  SELECT * INTO v_old FROM public.app_settings WHERE id = 1 FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;

  UPDATE public.app_settings SET
    banners      = CASE WHEN p_changes ? 'banners'      THEN p_changes -> 'banners'      ELSE banners END,
    sale_banner  = CASE WHEN p_changes ? 'sale_banner'  THEN NULLIF(p_changes -> 'sale_banner', 'null'::jsonb) ELSE sale_banner END,
    sale_timer   = CASE WHEN p_changes ? 'sale_timer'   THEN NULLIF(p_changes -> 'sale_timer', 'null'::jsonb)  ELSE sale_timer END,
    bonus_config = CASE WHEN p_changes ? 'bonus_config' THEN p_changes -> 'bonus_config' ELSE bonus_config END,
    inventory    = CASE WHEN p_changes ? 'inventory'    THEN p_changes -> 'inventory'    ELSE inventory END
  WHERE id = 1
  RETURNING * INTO v_new;

  FOR v_key IN SELECT jsonb_object_keys(p_changes) LOOP
    v_old_part := v_old_part || jsonb_build_object(v_key, to_jsonb(v_old) -> v_key);
    v_new_part := v_new_part || jsonb_build_object(v_key, to_jsonb(v_new) -> v_key);
  END LOOP;

  -- admin_id / admin_email / created_at are stamped by audit_logs_stamp
  INSERT INTO public.audit_logs (action, entity_type, entity_id, old_data, new_data, metadata)
  VALUES (CASE WHEN p_changes ? 'bonus_config' THEN 'bonus_config.update' ELSE 'settings.update' END,
          CASE WHEN p_changes ? 'bonus_config' THEN 'bonus_config' ELSE 'settings' END,
          '1', v_old_part::text, v_new_part::text,
          jsonb_build_object('keys', (SELECT jsonb_agg(k) FROM jsonb_object_keys(p_changes) k), 'via', 'admin_update_settings')::text);

  RETURN jsonb_build_object('result', 'ok', 'settings', to_jsonb(v_new));
END;
$$;
REVOKE ALL ON FUNCTION public.admin_update_settings(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_settings(jsonb) TO authenticated;

COMMIT;

-- POST-CHECK (read-only, expected values in comments):
-- select relrowsecurity from pg_class where oid = 'public.app_settings'::regclass;                    -- true
-- select grantee, string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants
--  where table_schema = 'public' and table_name = 'app_settings' and grantee in ('anon','authenticated') group by 1;  -- no rows (column grants only)
-- select grantee, string_agg(column_name || ':' || privilege_type, ',' order by column_name) from information_schema.column_privileges
--  where table_schema = 'public' and table_name = 'app_settings' and grantee in ('anon','authenticated') group by 1;
--   -- both: banners, id, sale_banner, sale_timer, updated_at : SELECT only
-- select has_column_privilege('anon', 'public.app_settings', 'bonus_config', 'SELECT');               -- false
-- select has_table_privilege('anon', 'public.app_settings', 'UPDATE');                                -- false
-- select bonus_config, inventory, updated_at from public.app_settings where id = 1;                   -- unchanged (1 / 3, 10, 2026-02-12)
