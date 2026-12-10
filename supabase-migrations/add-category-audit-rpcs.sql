-- Deploy the app first. It uses the legacy writes only while PostgREST reports
-- PGRST202 for the new RPCs. Apply this file after the deploy is healthy.
-- Before rolling back that app, run rollback-category-audit-rpcs.sql.
BEGIN;

CREATE OR REPLACE FUNCTION category_internal.log_category_change(
  p_action text, p_entity_id text, p_old jsonb, p_new jsonb, p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE sql SET search_path = pg_catalog, pg_temp
AS $$
  INSERT INTO public.audit_logs (action, entity_type, entity_id, old_data, new_data, metadata)
  VALUES (p_action, 'category', p_entity_id, p_old::text, p_new::text, p_metadata::text);
$$;

REVOKE ALL ON FUNCTION category_internal.log_category_change(text, text, jsonb, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_save_category_audited(
  p_op_id uuid, p_id uuid, p_name text, p_image text, p_expected_name text DEFAULT NULL
)
RETURNS public.categories
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_name text := btrim(regexp_replace(COALESCE(p_name, ''), '\s+', ' ', 'g'));
  v_image text := btrim(COALESCE(p_image, ''));
  v_old public.categories;
  v_new public.categories;
  v_claim record;
BEGIN
  IF NOT public.category_writer_allowed() THEN
    RAISE EXCEPTION 'category_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_op_id IS NULL OR char_length(v_name) NOT BETWEEN 1 AND 100 OR v_image = '' THEN
    RAISE EXCEPTION 'category_invalid' USING ERRCODE = '22023';
  END IF;

  -- Reuse the same operation claim as the legacy save and its resolver. A
  -- committed retry returns the saved record without a second write or log.
  SELECT * INTO v_claim FROM category_internal.category_claim_write(p_op_id);
  IF v_claim.replayed THEN
    SELECT * INTO v_new FROM public.categories WHERE id = v_claim.category_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'category_stale: the saved category no longer exists' USING ERRCODE = 'PT409';
    END IF;
    RETURN v_new;
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.categories (name, image) VALUES (v_name, v_image) RETURNING * INTO v_new;
    PERFORM category_internal.log_category_change(
      'category.create', v_new.id::text, NULL, to_jsonb(v_new), jsonb_build_object('opId', p_op_id));
  ELSE
    LOCK TABLE public.categories IN ROW EXCLUSIVE MODE;
    SELECT * INTO v_old FROM public.categories WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'category_not_found' USING ERRCODE = 'P0002';
    END IF;
    IF p_expected_name IS NOT NULL AND v_old.name IS DISTINCT FROM p_expected_name THEN
      RAISE EXCEPTION 'category_stale' USING ERRCODE = 'PT409';
    END IF;

    IF v_old.name IS NOT DISTINCT FROM v_name AND v_old.image IS NOT DISTINCT FROM v_image THEN
      v_new := v_old;
    ELSE
      UPDATE public.categories SET name = v_name, image = v_image WHERE id = p_id RETURNING * INTO v_new;
      PERFORM category_internal.log_category_change(
        'category.update', p_id::text, to_jsonb(v_old), to_jsonb(v_new), jsonb_build_object('opId', p_op_id));
    END IF;
  END IF;

  PERFORM category_internal.category_finish_write(p_op_id, v_new.id);
  RETURN v_new;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_category_visibility_audited(p_id uuid, p_visible boolean)
RETURNS public.categories
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_old public.categories;
  v_new public.categories;
BEGIN
  IF NOT public.category_writer_allowed() THEN
    RAISE EXCEPTION 'category_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_visible IS NULL THEN
    RAISE EXCEPTION 'category_invalid' USING ERRCODE = '22023';
  END IF;
  LOCK TABLE public.categories IN ROW EXCLUSIVE MODE;
  SELECT * INTO v_old FROM public.categories WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'category_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_old.visible IS NOT DISTINCT FROM p_visible THEN
    RETURN v_old;
  END IF;

  UPDATE public.categories SET visible = p_visible WHERE id = p_id RETURNING * INTO v_new;
  PERFORM category_internal.log_category_change(
    'category.visibility', p_id::text,
    jsonb_build_object('visible', COALESCE(v_old.visible, true)), jsonb_build_object('visible', v_new.visible));
  RETURN v_new;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_reorder_categories_audited(p_ids uuid[])
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_old uuid[];
  v_needs_update boolean;
  v_count integer;
BEGIN
  IF NOT public.category_writer_allowed() THEN
    RAISE EXCEPTION 'category_forbidden' USING ERRCODE = '42501';
  END IF;

  -- Take the same table lock as the legacy reorder so the old order is the
  -- one actually replaced. Reuse its validation and update.
  LOCK TABLE public.categories IN SHARE ROW EXCLUSIVE MODE;
  SELECT array_agg(id ORDER BY sort_order, created_at, id),
         bool_or(sort_order IS DISTINCT FROM ord)
  INTO v_old, v_needs_update
  FROM (SELECT id, sort_order, created_at,
               row_number() OVER (ORDER BY sort_order, created_at, id) AS ord
        FROM public.categories) ordered;

  IF v_old IS NOT NULL AND v_old = p_ids AND NOT v_needs_update THEN
    RETURN cardinality(v_old);
  END IF;

  v_count := public.reorder_categories(p_ids);
  PERFORM category_internal.log_category_change(
    'category.reorder', 'order', to_jsonb(v_old), to_jsonb(p_ids));
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_category_audited(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_deleted public.categories;
BEGIN
  IF NOT public.category_writer_allowed() THEN
    RAISE EXCEPTION 'category_forbidden' USING ERRCODE = '42501';
  END IF;

  -- Lock this category before the DELETE's fresh snapshot. The existing
  -- BEFORE DELETE guard checks all products in this same transaction.
  LOCK TABLE public.categories IN ROW EXCLUSIVE MODE;
  PERFORM 1 FROM public.categories WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;

  DELETE FROM public.categories WHERE id = p_id RETURNING * INTO STRICT v_deleted;
  PERFORM category_internal.log_category_change('category.delete', p_id::text, to_jsonb(v_deleted), NULL);
  RETURN jsonb_build_object('result', 'deleted', 'image', v_deleted.image);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_save_category_audited(uuid, uuid, text, text, text),
  public.admin_set_category_visibility_audited(uuid, boolean), public.admin_reorder_categories_audited(uuid[]),
  public.admin_delete_category_audited(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_save_category_audited(uuid, uuid, text, text, text),
  public.admin_set_category_visibility_audited(uuid, boolean), public.admin_reorder_categories_audited(uuid[]),
  public.admin_delete_category_audited(uuid) TO authenticated, service_role;

REVOKE INSERT, UPDATE, DELETE ON public.categories FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.admin_save_category(uuid, uuid, text, text, text), public.reorder_categories(uuid[]),
  category_internal.category_claim_write(uuid), category_internal.category_finish_write(uuid, uuid)
  FROM PUBLIC, anon, authenticated;

-- Detect unexpected column grants or role inheritance instead of leaving a
-- direct write path open. Any error rolls the whole migration back.
DO $$
BEGIN
  IF has_any_column_privilege('authenticated', 'public.categories', 'INSERT, UPDATE')
     OR has_table_privilege('authenticated', 'public.categories', 'DELETE')
     OR has_function_privilege('authenticated', 'public.admin_save_category(uuid,uuid,text,text,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.reorder_categories(uuid[])', 'EXECUTE') THEN
    RAISE EXCEPTION 'category_audit: authenticated retains a legacy category write privilege';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
