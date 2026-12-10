-- Run after category-integrity.test.sql in the disposable DB harness.
\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null
\set admin '00000000-0000-0000-0000-00000000a001'
\set customer '00000000-0000-0000-0000-00000000b002'
\set op '00000000-0000-0000-0000-00000000ab71'
\set image 'https://example.test/category-audit.svg'

\echo '== Category audit RPCs: forward migration and idempotence =='
\i :migration_dir/add-category-audit-rpcs.sql
\i :migration_dir/add-category-audit-rpcs.sql

SET ROLE anon;
SELECT t.fails('SELECT public.admin_delete_category_audited(NULL)', '42501', 'anon cannot call the delete RPC');
RESET ROLE;
SELECT set_config('request.jwt.claims', json_build_object('sub', :'customer', 'role', 'authenticated')::text, false);
SET ROLE authenticated;
SELECT t.fails('SELECT public.admin_save_category_audited(NULL,NULL,NULL,NULL)', '42501', 'customer cannot save');
SELECT t.fails('SELECT public.admin_set_category_visibility_audited(NULL,true)', '42501', 'customer cannot set visibility');
SELECT t.fails('SELECT public.admin_reorder_categories_audited(NULL)', '42501', 'customer cannot reorder');
SELECT t.fails('SELECT public.admin_delete_category_audited(NULL)', '42501', 'customer cannot delete');
RESET ROLE;
SELECT set_config('request.jwt.claims', json_build_object('sub', :'admin', 'role', 'authenticated')::text, false);
SET ROLE authenticated;
SELECT t.fails('INSERT INTO public.categories (name,image) VALUES (''Bypass'',''x'')', '42501', 'admin cannot insert directly');
SELECT t.fails('UPDATE public.categories SET visible = false', '42501', 'admin cannot update directly');
SELECT t.fails('DELETE FROM public.categories', '42501', 'admin cannot delete directly');
SELECT t.fails('SELECT public.admin_save_category(NULL,NULL,NULL,NULL)', '42501', 'legacy save is closed to admin JWT');
SELECT t.fails('SELECT public.reorder_categories(NULL)', '42501', 'legacy reorder is closed to admin JWT');

SELECT (public.admin_save_category_audited(:'op', NULL, '  B7   audit  ', :'image')).id AS category_id \gset
SELECT t.ok(
  (public.admin_save_category_audited(:'op', NULL, 'B7 audit', :'image')).id = :'category_id',
  'replay returns the original category'
);
SELECT t.ok(public.resolve_category_write(:'op') = 'committed', 'existing resolver reports audited save committed');
SELECT t.ok(
  (SELECT count(*) = 1 AND bool_and(admin_id::text = :'admin' AND new_data::jsonb ->> 'name' = 'B7 audit')
   FROM public.audit_logs WHERE entity_id = :'category_id' AND action = 'category.create'),
  'save and replay produce one audit entry stamped with the real admin'
);
RESET ROLE;

INSERT INTO public.products (name, category_name) VALUES ('B7 fixture product', 'B7 audit') RETURNING id AS product_id \gset
SET ROLE authenticated;
SELECT (public.admin_save_category_audited(gen_random_uuid(), :'category_id', 'B7 renamed', :'image', 'B7 audit')).id;
SELECT t.ok(
  (SELECT category_id = :'category_id' AND category_name = 'B7 renamed' FROM public.products WHERE id = :'product_id'),
  'audited rename still moves products atomically'
);
SELECT t.ok(
  (SELECT count(*) = 1 AND bool_and(old_data::jsonb ->> 'name' = 'B7 audit' AND new_data::jsonb ->> 'name' = 'B7 renamed')
   FROM public.audit_logs WHERE entity_id = :'category_id' AND action = 'category.update'),
  'rename journals the old and new category names'
);
SELECT t.fails(format('SELECT public.admin_delete_category_audited(%L)', :'category_id'), '23503', 'occupied category cannot be deleted');
SELECT t.ok(
  (SELECT count(*) = 0 FROM public.audit_logs WHERE entity_id = :'category_id' AND action = 'category.delete'),
  'refused delete leaves no audit entry'
);

SELECT (public.admin_set_category_visibility_audited(:'category_id', false)).visible;
SELECT (public.admin_set_category_visibility_audited(:'category_id', false)).visible;
SELECT t.ok(
  (SELECT count(*) = 1 AND bool_and(old_data::jsonb ->> 'visible' = 'true' AND new_data::jsonb ->> 'visible' = 'false')
   FROM public.audit_logs WHERE entity_id = :'category_id' AND action = 'category.visibility'),
  'visibility journals before and after once'
);
SELECT array_agg(id ORDER BY sort_order DESC, created_at DESC, id DESC) AS new_order FROM public.categories \gset
SELECT count(*) AS before_reorder FROM public.audit_logs WHERE action = 'category.reorder' \gset
SELECT public.admin_reorder_categories_audited(:'new_order');
SELECT public.admin_reorder_categories_audited(:'new_order');
SELECT t.ok(
  (SELECT count(*) = :'before_reorder'::integer + 1 FROM public.audit_logs WHERE action = 'category.reorder'),
  'reordering writes one entry and an exact repeat does not write a second'
);
SELECT t.ok(
  (SELECT array_agg(id ORDER BY sort_order) = :'new_order'::uuid[] FROM public.categories),
  'reordered positions persist'
);

RESET ROLE;
DELETE FROM public.products WHERE id = :'product_id';
CREATE FUNCTION t.fail_category_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'test audit insert failure' USING ERRCODE = 'PT503';
END
$$;
CREATE TRIGGER test_fail_category_audit BEFORE INSERT ON public.audit_logs
  FOR EACH ROW WHEN (NEW.entity_type = 'category') EXECUTE FUNCTION t.fail_category_audit();
SET ROLE authenticated;
SELECT t.fails(
  format('SELECT public.admin_save_category_audited(gen_random_uuid(), NULL, %L, %L)', 'B7 failed', :'image'),
  'PT503', 'audit failure aborts create'
);
SELECT t.fails(format('SELECT public.admin_delete_category_audited(%L)', :'category_id'), 'PT503', 'audit failure aborts delete');
SELECT t.ok(
  (SELECT count(*) = 1 AND bool_and(name = 'B7 renamed') FROM public.categories WHERE name IN ('B7 renamed', 'B7 failed')),
  'both changes rolled back when audit insert failed'
);
RESET ROLE;
DROP TRIGGER test_fail_category_audit ON public.audit_logs;

SET ROLE authenticated;
SELECT t.ok(
  public.admin_delete_category_audited(:'category_id') = jsonb_build_object('result', 'deleted', 'image', :'image'),
  'delete returns the actual image for reference-checked cleanup'
);
SELECT t.ok(
  public.admin_delete_category_audited(:'category_id') ->> 'result' = 'not_found',
  'repeat delete reports that the row is already absent'
);
SELECT t.ok(
  (SELECT count(*) = 1 AND bool_and(old_data::jsonb ->> 'name' = 'B7 renamed')
   FROM public.audit_logs WHERE entity_id = :'category_id' AND action = 'category.delete'),
  'delete and retry produce exactly one audit entry'
);
RESET ROLE;

\echo '== Category audit RPCs: rollback restores the old app =='
\i :migration_dir/rollback-category-audit-rpcs.sql
SET ROLE authenticated;
SELECT (public.admin_save_category(gen_random_uuid(), NULL, 'B7 legacy after rollback', :'image')).id AS legacy_id \gset
SELECT t.rows(format('UPDATE public.categories SET visible = false WHERE id = %L', :'legacy_id'), 1,
  'legacy app can save, toggle, reorder and delete again: toggle');
SELECT t.ok(
  public.reorder_categories(ARRAY(SELECT id FROM public.categories ORDER BY sort_order)) =
    (SELECT count(*) FROM public.categories),
  'legacy app can reorder after rollback'
);
SELECT t.rows(format('DELETE FROM public.categories WHERE id = %L', :'legacy_id'), 1, 'legacy app can delete after rollback');
RESET ROLE;
SELECT t.ok(
  (SELECT count(*) = 1 FROM public.audit_logs WHERE entity_id = :'category_id' AND action = 'category.delete'),
  'rollback preserves the new audit entries'
);
