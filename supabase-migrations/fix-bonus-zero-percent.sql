-- ============================================================================
-- «Bonus sozlamalari»: an explicitly saved 0 % switches the bonus off
--
-- BEFORE: the payment functions read the percentages as
--   COALESCE(NULLIF(json_num(bonus_config -> 'purchaseBonus'), 0), 1)
--   COALESCE(NULLIF(json_num(bonus_config -> 'referralCommission'), 0), 3)
-- so a saved 0 % was silently replaced by 1 % / 3 % — Payme, Click and the
-- admin approval kept crediting bonuses.
--
-- AFTER: the saved value is used as it is; the default (1 % / 3 %) applies
-- only when the key is missing or not a number. 0 % → 0 points:
-- payment_internal.credit_bonus does nothing for an amount ≤ 0, so no
-- history row and no balance change. Everything else in the functions is
-- unchanged.
--
-- Functions changed (3 places), definitions as in production 2026-11-29:
--   payment_internal.fulfill_order(text,text,boolean,boolean)  prosrc md5 a6b5989beea7a3680f41dd0b51d4fdb9
--   public.admin_approve_order(text)                            prosrc md5 7562b51d933cfa130a4d0cffd65122b0
-- The definition is taken from the database and only the two expressions
-- are replaced (CREATE OR REPLACE keeps owner, grants, SECURITY / SET).
-- A function whose body differs from the expected one stops the migration.
--
-- Settings (app_settings.bonus_config) are NOT changed by this migration.
-- Idempotent: a second run finds nothing to replace.
-- Older migrations (add-payment-fulfillment, add-stock-reservation,
-- add-admin-approve-order, add-payme-refund) still contain the old expression:
-- if one of them is ever re-run, run this file again after it.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  r record;
  v_def text;
  v_new text;
  v_done int := 0;
  c_old_p constant text := $q$COALESCE(NULLIF(payment_internal.json_num(v_cfg -> 'purchaseBonus'), 0), 1)$q$;
  c_new_p constant text := $q$COALESCE(payment_internal.json_num(v_cfg -> 'purchaseBonus'), 1)$q$;
  c_old_c constant text := $q$COALESCE(NULLIF(payment_internal.json_num(v_cfg -> 'referralCommission'), 0), 3)$q$;
  c_new_c constant text := $q$COALESCE(payment_internal.json_num(v_cfg -> 'referralCommission'), 3)$q$;
BEGIN
  FOR r IN
    SELECT p.oid, p.oid::regprocedure AS fn, md5(p.prosrc) AS src_md5
    FROM pg_proc p
    WHERE p.prosrc LIKE '%NULLIF(payment_internal.json_num(v_cfg%'
    ORDER BY p.oid::regprocedure::text
  LOOP
    IF (r.fn::text, r.src_md5) NOT IN (
         ('payment_internal.fulfill_order(text,text,boolean,boolean)', 'a6b5989beea7a3680f41dd0b51d4fdb9'),
         ('admin_approve_order(text)', '7562b51d933cfa130a4d0cffd65122b0'),
         ('public.admin_approve_order(text)', '7562b51d933cfa130a4d0cffd65122b0')) THEN
      RAISE EXCEPTION 'fix-bonus-zero-percent: % (md5 %) is not the expected definition — check it first', r.fn, r.src_md5;
    END IF;
    v_def := pg_get_functiondef(r.oid);
    v_new := replace(replace(v_def, c_old_p, c_new_p), c_old_c, c_new_c);
    IF v_new = v_def THEN
      RAISE EXCEPTION 'fix-bonus-zero-percent: nothing replaced in %', r.fn;
    END IF;
    EXECUTE v_new;
    v_done := v_done + 1;
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_proc WHERE prosrc LIKE '%NULLIF(payment_internal.json_num(v_cfg%') THEN
    RAISE EXCEPTION 'fix-bonus-zero-percent: a 0 → default replacement is still left';
  END IF;
  RAISE NOTICE 'fix-bonus-zero-percent: % function(s) changed', v_done;
END $$;

COMMIT;

-- POST-CHECK (read-only, expected values in comments):
-- select count(*) from pg_proc where prosrc like '%NULLIF(payment_internal.json_num(v_cfg%';          -- 0
-- select p.oid::regprocedure, md5(p.prosrc) from pg_proc p where p.prosrc like '%json_num(v_cfg%' order by 1;
--   -- fulfill_order and admin_approve_order, new md5 (see the PR)
-- select has_function_privilege('anon', 'public.admin_approve_order(text)', 'EXECUTE');            -- false (unchanged)
-- select bonus_config from public.app_settings where id = 1;                                         -- unchanged
