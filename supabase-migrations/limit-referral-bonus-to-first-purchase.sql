-- Apply after add-customer-referral-attribution.sql, before the invite UI.
-- Previously recorded commissions remain available for refund reconciliation.
BEGIN;
SET LOCAL search_path = pg_catalog, public;

DO $migration$
DECLARE
  target constant regprocedure := 'payment_internal.fulfill_order(text,text,boolean,boolean)'::regprocedure;
  definition text;
  current_hash text;
  old_condition constant text := $old$      IF p_referral AND v_referred_by IS NOT NULL THEN$old$;
  new_condition constant text := $new$      -- The buyer's referral lock is already held. Only the first purchase qualifies.
      IF p_referral AND v_referred_by IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.orders AS prior
        WHERE prior.user_id = o.user_id AND prior.id <> o.id
          AND (
            prior.fulfilled_at IS NOT NULL
            OR prior.payme_state = 2
            OR prior.status IN ('approved', 'shipped', 'delivered', 'completed', 'return_pending', 'refunded')
          )
      ) THEN$new$;
BEGIN
  SELECT md5(prosrc), pg_get_functiondef(oid) INTO current_hash, definition
  FROM pg_proc WHERE oid = target;
  IF strpos(definition, new_condition) > 0 THEN RETURN; END IF;
  IF current_hash IS DISTINCT FROM '3106447babb622020866f1b543faded6'
    OR length(definition) - length(replace(definition, old_condition, '')) <> length(old_condition) THEN
    RAISE EXCEPTION 'Unexpected fulfill_order definition (md5 %)', current_hash;
  END IF;
  EXECUTE replace(definition, old_condition, new_condition);
END;
$migration$;

COMMIT;
