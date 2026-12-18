-- Restore the prior award rule without changing recorded order awards.
BEGIN;

DO $rollback$
DECLARE
  target constant regprocedure := 'payment_internal.fulfill_order(text,text,boolean,boolean)'::regprocedure;
  original_hash constant text := '3106447babb622020866f1b543faded6';
  body text;
  definition text;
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
  SELECT prosrc, pg_get_functiondef(oid) INTO body, definition FROM pg_proc WHERE oid = target;
  IF md5(body) = original_hash THEN RETURN; END IF;
  IF length(definition) - length(replace(definition, new_condition, '')) <> length(new_condition)
     OR md5(replace(body, new_condition, old_condition)) IS DISTINCT FROM original_hash THEN
    RAISE EXCEPTION 'Unexpected fulfill_order definition (md5 %)', md5(body);
  END IF;
  EXECUTE replace(definition, new_condition, old_condition);
  SELECT prosrc INTO body FROM pg_proc WHERE oid = target;
  IF md5(body) IS DISTINCT FROM original_hash THEN
    RAISE EXCEPTION 'Could not restore the prior fulfill_order definition';
  END IF;
END;
$rollback$;

NOTIFY pgrst, 'reload schema';
COMMIT;
