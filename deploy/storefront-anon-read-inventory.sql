-- Save every result set privately before applying the storefront ACL migration.
-- This script reads catalog metadata only. It does not query storefront rows.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '20s';

-- 1. Explicit table, column and RPC ACLs, including non-anon grants for the
-- rollback comparison. No column ACL means the role can still inherit SELECT.
WITH tables AS (
  SELECT c.oid, c.relname, c.relacl
  FROM pg_catalog.pg_class c
  WHERE c.relnamespace = 'public'::regnamespace
    AND c.relname IN ('products', 'categories', 'reviews', 'pickup_points', 'shipping_rates', 'app_settings', 'uzum_clicks')
), rpcs(signature) AS (
  VALUES ('public.get_essential_data(boolean)'), ('public.get_catalog_product(uuid)')
), acl(object_name, column_name, grantor, grantee, privilege_type, is_grantable) AS (
  SELECT format('public.%I', t.relname), NULL, a.grantor, a.grantee, a.privilege_type, a.is_grantable
  FROM tables t CROSS JOIN LATERAL pg_catalog.aclexplode(t.relacl) a
  UNION ALL
  SELECT format('public.%I', t.relname), col.attname::text, a.grantor, a.grantee, a.privilege_type, a.is_grantable
  FROM tables t
  JOIN pg_catalog.pg_attribute col ON col.attrelid = t.oid AND col.attnum > 0 AND NOT col.attisdropped
  CROSS JOIN LATERAL pg_catalog.aclexplode(col.attacl) a
  UNION ALL
  SELECT r.signature, NULL, a.grantor, a.grantee, a.privilege_type, a.is_grantable
  FROM rpcs r JOIN pg_catalog.pg_proc f ON f.oid = r.signature::regprocedure
  CROSS JOIN LATERAL pg_catalog.aclexplode(f.proacl) a
)
SELECT object_name, column_name, grantor::regrole AS grantor,
       CASE WHEN grantee = 0 THEN 'PUBLIC' ELSE (grantee::regrole)::text END AS grantee,
       privilege_type, is_grantable
FROM acl
ORDER BY object_name, column_name, grantee, grantor, privilege_type;

-- 2. Effective privileges are separate from both explicit grants and RLS.
SELECT c.relname, c.relrowsecurity, role.name AS database_role,
       has_table_privilege(role.name, c.oid, 'SELECT') AS table_select,
       has_any_column_privilege(role.name, c.oid, 'SELECT') AS any_column_select,
       has_any_column_privilege(role.name, c.oid, 'INSERT') AS any_column_insert
FROM pg_catalog.pg_class c
CROSS JOIN (VALUES ('anon'), ('authenticated'), ('service_role')) AS role(name)
WHERE c.relnamespace = 'public'::regnamespace
  AND c.relname IN ('products', 'categories', 'reviews', 'pickup_points', 'shipping_rates', 'app_settings', 'uzum_clicks')
ORDER BY c.relname, role.name;

SELECT tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_catalog.pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('products', 'categories', 'reviews', 'pickup_points', 'shipping_rates', 'app_settings', 'uzum_clicks')
ORDER BY tablename, policyname;

-- 3. Policies outside the six storefront tables, including Storage. Report
-- parsed relation references and additional matches in USING / WITH CHECK.
WITH storefront_tables AS (
  SELECT c.oid, c.relname
  FROM pg_catalog.pg_class c
  WHERE c.relnamespace = 'public'::regnamespace
    AND c.relname IN ('products', 'categories', 'reviews', 'pickup_points', 'shipping_rates', 'app_settings')
), policies AS (
  SELECT p.oid, n.nspname AS schemaname, c.relname AS tablename, p.polname AS policyname,
         v.roles, v.cmd, v.qual, v.with_check
  FROM pg_catalog.pg_policy p
  JOIN pg_catalog.pg_class c ON c.oid = p.polrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_catalog.pg_policies v ON (v.schemaname, v.tablename, v.policyname) = (n.nspname, c.relname, p.polname)
  WHERE NOT EXISTS (SELECT 1 FROM storefront_tables t WHERE t.oid = p.polrelid)
), matches AS (
  SELECT p.oid, t.relname, 'catalog_dependency' AS evidence
  FROM policies p
  JOIN pg_catalog.pg_depend d ON d.classid = 'pg_policy'::regclass AND d.objid = p.oid
  JOIN storefront_tables t ON d.refclassid = 'pg_class'::regclass AND d.refobjid = t.oid
  UNION
  SELECT p.oid, t.relname, 'predicate_text' AS evidence
  FROM policies p
  JOIN storefront_tables t ON concat_ws(' ', p.qual, p.with_check) ~* ('\m' || t.relname || '\M')
)
SELECT p.schemaname, p.tablename, p.policyname, p.roles, p.cmd, p.qual, p.with_check,
       m.relname AS referenced_table, m.evidence
FROM matches m
JOIN policies p ON p.oid = m.oid
ORDER BY p.schemaname, p.tablename, p.policyname, m.relname, m.evidence;

-- 4. Inventory all callable routines in application schemas. Trace catalog
-- dependencies through recorded references, view rewrites and recognizable
-- names in function bodies. Include unflagged callable routines for manual
-- review because dynamic SQL can construct names with no recorded dependency.
WITH RECURSIVE storefront_tables AS (
  SELECT c.oid, c.relname
  FROM pg_catalog.pg_class c
  WHERE c.relnamespace = 'public'::regnamespace
    AND c.relname IN ('products', 'categories', 'reviews', 'pickup_points', 'shipping_rates', 'app_settings')
), routines AS (
  SELECT p.oid, p.proname, p.prokind, p.prosecdef, p.prorettype, n.oid AS schema_oid, n.nspname,
         pg_catalog.pg_get_functiondef(p.oid) AS definition
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE p.prokind IN ('f', 'p') AND n.nspname NOT IN ('pg_catalog', 'information_schema')
    AND n.nspname !~ '^pg_(toast|temp)'
), edges(source_class, source_oid, target_class, target_oid) AS (
  SELECT d.classid, d.objid, d.refclassid, d.refobjid
  FROM pg_catalog.pg_depend d
  JOIN routines r ON r.oid = d.objid
  WHERE d.classid = 'pg_proc'::regclass AND d.refclassid IN ('pg_class'::regclass, 'pg_proc'::regclass)
  UNION
  SELECT 'pg_class'::regclass::oid, r.ev_class, d.refclassid, d.refobjid
  FROM pg_catalog.pg_rewrite r
  JOIN pg_catalog.pg_depend d ON d.objid = r.oid AND d.classid = 'pg_rewrite'::regclass
  WHERE d.refclassid IN ('pg_class'::regclass, 'pg_proc'::regclass)
  UNION
  SELECT 'pg_proc'::regclass::oid, r.oid, 'pg_class'::regclass::oid, t.oid
  FROM routines r JOIN storefront_tables t ON r.definition ~* ('\m' || t.relname || '\M')
  UNION
  SELECT 'pg_proc'::regclass::oid, caller.oid, 'pg_proc'::regclass::oid, callee.oid
  FROM routines caller
  CROSS JOIN LATERAL regexp_matches(caller.definition, '([[:alpha:]_][[:alnum:]_$]*)"?[[:space:]]*\(', 'g') AS name(parts)
  JOIN routines callee ON lower(callee.proname) = lower(name.parts[1]) AND callee.oid <> caller.oid
), reads_storefront(object_class, object_oid) AS (
  SELECT 'pg_class'::regclass::oid, oid FROM storefront_tables
  UNION
  SELECT e.source_class, e.source_oid
  FROM edges e JOIN reads_storefront r ON (e.target_class, e.target_oid) = (r.object_class, r.object_oid)
)
SELECT r.nspname AS routine_schema, r.oid::regprocedure AS signature, r.prosecdef AS security_definer,
       r.prorettype IN ('trigger'::regtype, 'event_trigger'::regtype) AS trigger_only,
       s.object_oid IS NOT NULL AS catalog_dependency_candidate,
       has_function_privilege('anon', r.oid, 'EXECUTE') AS anon_execute,
       has_function_privilege('authenticated', r.oid, 'EXECUTE') AS authenticated_execute
FROM routines r
LEFT JOIN reads_storefront s ON s.object_class = 'pg_proc'::regclass AND s.object_oid = r.oid
WHERE has_schema_privilege('anon', r.schema_oid, 'USAGE')
  AND (has_function_privilege('anon', r.oid, 'EXECUTE')
       OR r.oid IN ('public.get_essential_data(boolean)'::regprocedure, 'public.get_catalog_product(uuid)'::regprocedure))
ORDER BY catalog_dependency_candidate DESC, routine_schema, r.oid::regprocedure::text;

-- 5. Directly selectable application views. Check whether any listed view
-- projects storefront data under its owner privileges.
SELECT n.nspname AS view_schema, c.relname AS view_name, c.reloptions
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('v', 'm') AND n.nspname NOT IN ('pg_catalog', 'information_schema')
  AND n.nspname !~ '^pg_(toast|temp)'
  AND has_schema_privilege('anon', n.oid, 'USAGE')
  AND has_any_column_privilege('anon', c.oid, 'SELECT')
ORDER BY view_schema, view_name;

ROLLBACK;
