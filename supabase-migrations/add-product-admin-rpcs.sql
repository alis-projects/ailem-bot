-- add-product-admin-rpcs.sql — admin launch review 2026-11-30
--
-- «Mahsulotlar»: the product write and its «Audit tarixi» entry were two
-- separate browser requests (products audit item 8, deferred). If the
-- journal request failed (network, timeout, closed tab), the change stayed
-- saved without a journal row. Now one SECURITY DEFINER function per action
-- writes the product AND the journal row in the same transaction:
--   admin_save_product(p_id uuid, p_data jsonb, p_expected_updated_at timestamptz, p_meta jsonb)
--     p_id NULL → create ('product.create', or 'product.copy' when
--     p_meta.copied_from_id is given); else update ('product.update' with
--     only the changed fields; nothing changed → no row). Optimistic
--     concurrency as before: p_expected_updated_at ≠ stored → 'stale'.
--   admin_set_product_visible(p_id uuid, p_visible boolean) → 'product.publish' / 'product.hide'
--   admin_delete_product(p_id uuid) → 'product.delete' with the deleted state
-- Results: {result: ok | forbidden | not_found | stale | invalid, product?}.
-- Existing product triggers (reserved-variant guard, SKU uniqueness, variant
-- ids, updated_at) run unchanged; their errors abort the whole call, so
-- nothing is written and nothing journalled.
-- Journal fields are the same as the app wrote before (PRODUCT_AUDIT_FIELDS).
-- Stock changed by payments / approval is not an admin edit and is still
-- not journalled (those paths do not call these functions).
--
-- Direct table writes by admins stay possible (RLS unchanged) so the old app
-- keeps working during the rollout; the new app uses only these functions.
-- Safe to run twice. Run in the Supabase SQL Editor. Changes no rows.
-- Rollback: app first; then DROP FUNCTION the three functions (or keep them).

BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.is_admin()') IS NULL THEN
    RAISE EXCEPTION 'add-product-admin-rpcs: public.is_admin() is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_logs_stamp' AND tgrelid = 'public.audit_logs'::regclass) THEN
    RAISE EXCEPTION 'add-product-admin-rpcs: audit_logs_stamp trigger is missing (run secure-audit-logs.sql)';
  END IF;
END $$;

-- columns the admin form may write, and the ones the journal records
CREATE OR REPLACE FUNCTION public.product_admin_columns()
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
  SELECT ARRAY['name', 'description', 'price', 'original_price', 'category_name', 'image', 'images',
               'stock', 'weight', 'badge', 'material', 'colors', 'sizes', 'tags', 'variants',
               'volume_pricing', 'barcode', 'uzum_url', 'a_plus_content', 'visible']
$$;
REVOKE ALL ON FUNCTION public.product_admin_columns() FROM PUBLIC, anon;

-- the journal's view of a row: the admin columns only
CREATE OR REPLACE FUNCTION public.product_audit_view(p jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
  SELECT COALESCE(jsonb_object_agg(k, p -> k), '{}'::jsonb)
  FROM unnest(public.product_admin_columns()) k WHERE p ? k
$$;
REVOKE ALL ON FUNCTION public.product_audit_view(jsonb) FROM PUBLIC, anon;

CREATE OR REPLACE FUNCTION public.admin_save_product(p_id uuid, p_data jsonb, p_expected_updated_at timestamptz DEFAULT NULL, p_meta jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE
  old_row public.products%ROWTYPE;
  new_row public.products%ROWTYPE;
  v_cols text[];
  v_set text;
  v_old jsonb;
  v_new jsonb;
  v_changed text[];
  v_meta jsonb := CASE WHEN jsonb_typeof(p_meta) = 'object' THEN p_meta ELSE '{}'::jsonb END;
  v_action text;
BEGIN
  IF NOT public.is_admin() THEN
    RETURN jsonb_build_object('result', 'forbidden');
  END IF;
  IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' THEN
    RETURN jsonb_build_object('result', 'invalid', 'errors', jsonb_build_array('data'));
  END IF;
  -- only known admin columns; anything else is refused (never silently dropped)
  SELECT array_agg(k ORDER BY k) INTO v_cols FROM jsonb_object_keys(p_data) k;
  IF v_cols IS NOT NULL AND EXISTS (SELECT 1 FROM unnest(v_cols) k WHERE k <> ALL (public.product_admin_columns())) THEN
    RETURN jsonb_build_object('result', 'invalid', 'errors',
      (SELECT jsonb_agg(k) FROM unnest(v_cols) k WHERE k <> ALL (public.product_admin_columns())));
  END IF;

  IF p_id IS NULL THEN
    IF v_cols IS NULL THEN
      RETURN jsonb_build_object('result', 'invalid', 'errors', jsonb_build_array('data'));
    END IF;
    EXECUTE format('INSERT INTO public.products (%s) SELECT %s FROM jsonb_populate_record(NULL::public.products, $1) r RETURNING *',
      (SELECT string_agg(format('%I', k), ', ') FROM unnest(v_cols) k),
      (SELECT string_agg(format('r.%I', k), ', ') FROM unnest(v_cols) k))
      INTO new_row USING p_data;
    v_action := CASE WHEN v_meta ? 'copied_from_id' THEN 'product.copy' ELSE 'product.create' END;
    INSERT INTO public.audit_logs (action, entity_type, entity_id, old_data, new_data, metadata)
    VALUES (v_action, 'product', new_row.id::text, NULL,
      public.product_audit_view(to_jsonb(new_row))::text,
      (jsonb_build_object('name', new_row.name, 'via', 'admin_save_product')
        || (v_meta - 'name' - 'via' - 'changed_fields'))::text);
    RETURN jsonb_build_object('result', 'ok', 'product', to_jsonb(new_row));
  END IF;

  SELECT * INTO old_row FROM public.products WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;
  IF p_expected_updated_at IS NOT NULL AND old_row.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RETURN jsonb_build_object('result', 'stale', 'updated_at', old_row.updated_at);
  END IF;
  IF v_cols IS NULL THEN
    RETURN jsonb_build_object('result', 'ok', 'unchanged', true, 'product', to_jsonb(old_row));
  END IF;

  SELECT string_agg(format('%I = r.%I', k, k), ', ') INTO v_set FROM unnest(v_cols) k;
  EXECUTE format('UPDATE public.products t SET %s FROM jsonb_populate_record(NULL::public.products, $1) r WHERE t.id = $2 RETURNING t.*', v_set)
    INTO new_row USING p_data, p_id;

  v_old := public.product_audit_view(to_jsonb(old_row));
  v_new := public.product_audit_view(to_jsonb(new_row));
  SELECT array_agg(k ORDER BY k) INTO v_changed
  FROM unnest(public.product_admin_columns()) k
  WHERE (v_old -> k) IS DISTINCT FROM (v_new -> k);
  IF v_changed IS NULL THEN
    RETURN jsonb_build_object('result', 'ok', 'unchanged', true, 'product', to_jsonb(new_row));
  END IF;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, old_data, new_data, metadata)
  VALUES ('product.update', 'product', p_id::text,
    (SELECT jsonb_object_agg(k, v_old -> k) FROM unnest(v_changed) k)::text,
    (SELECT jsonb_object_agg(k, v_new -> k) FROM unnest(v_changed) k)::text,
    (jsonb_build_object('name', new_row.name, 'changed_fields', to_jsonb(v_changed), 'via', 'admin_save_product')
      || (v_meta - 'name' - 'via' - 'changed_fields'))::text);
  RETURN jsonb_build_object('result', 'ok', 'product', to_jsonb(new_row));
END;
$$;
REVOKE ALL ON FUNCTION public.admin_save_product(uuid, jsonb, timestamptz, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_save_product(uuid, jsonb, timestamptz, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_set_product_visible(p_id uuid, p_visible boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE
  old_row public.products%ROWTYPE;
  new_row public.products%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RETURN jsonb_build_object('result', 'forbidden');
  END IF;
  IF p_visible IS NULL THEN
    RETURN jsonb_build_object('result', 'invalid', 'errors', jsonb_build_array('visible'));
  END IF;
  SELECT * INTO old_row FROM public.products WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;
  IF (old_row.visible IS DISTINCT FROM false) = p_visible THEN
    RETURN jsonb_build_object('result', 'ok', 'unchanged', true, 'product', to_jsonb(old_row));
  END IF;
  UPDATE public.products SET visible = p_visible WHERE id = p_id RETURNING * INTO new_row;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, old_data, new_data, metadata)
  VALUES (CASE WHEN p_visible THEN 'product.publish' ELSE 'product.hide' END, 'product', p_id::text,
    jsonb_build_object('visible', old_row.visible IS DISTINCT FROM false)::text,
    jsonb_build_object('visible', p_visible)::text,
    jsonb_build_object('name', new_row.name, 'via', 'admin_set_product_visible')::text);
  RETURN jsonb_build_object('result', 'ok', 'product', to_jsonb(new_row));
END;
$$;
REVOKE ALL ON FUNCTION public.admin_set_product_visible(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_product_visible(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_delete_product(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE
  old_row public.products%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RETURN jsonb_build_object('result', 'forbidden');
  END IF;
  SELECT * INTO old_row FROM public.products WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;
  DELETE FROM public.products WHERE id = p_id;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, old_data, new_data, metadata)
  VALUES ('product.delete', 'product', p_id::text,
    public.product_audit_view(to_jsonb(old_row))::text, NULL,
    jsonb_build_object('name', old_row.name, 'via', 'admin_delete_product')::text);
  RETURN jsonb_build_object('result', 'ok');
END;
$$;
REVOKE ALL ON FUNCTION public.admin_delete_product(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_product(uuid) TO authenticated;

COMMIT;
