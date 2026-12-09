-- Apply before the app that sends Idempotency-Key. The previous app still
-- uses create_customer_order(jsonb) and can roll back without changing the DB.
-- No backfill: old orders have no checkout attempt.
BEGIN;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS checkout_attempt_key_hash text,
  ADD COLUMN IF NOT EXISTS checkout_request_hash text;

CREATE UNIQUE INDEX IF NOT EXISTS orders_checkout_attempt_key_hash_idx
  ON public.orders (checkout_attempt_key_hash)
  WHERE checkout_attempt_key_hash IS NOT NULL;

-- Serialize only callers with the same attempt (a hash collision can only
-- cause waiting). Check before reserving any points. The unique index also
-- rejects duplicate inserts outside this function.
CREATE OR REPLACE FUNCTION public.create_customer_order_once(p_order jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public, pg_temp
AS $$
DECLARE
  v_key text := p_order ->> 'checkout_attempt_key_hash';
  v_request text := p_order ->> 'checkout_request_hash';
  v_existing text;
BEGIN
  IF v_key IS NULL OR v_key !~ '^[a-f0-9]{64}$'
     OR v_request IS NULL OR v_request !~ '^[a-f0-9]{64}$' THEN
    RETURN jsonb_build_object('result', 'bad_request');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('ailem:checkout:' || v_key, 0));
  SELECT checkout_request_hash INTO v_existing
  FROM public.orders WHERE checkout_attempt_key_hash = v_key;
  IF FOUND THEN
    RETURN jsonb_build_object('result',
      CASE WHEN v_existing = v_request THEN 'replay' ELSE 'attempt_conflict' END);
  END IF;

  RETURN public.create_customer_order(p_order);
END;
$$;

REVOKE ALL ON FUNCTION public.create_customer_order_once(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_customer_order_once(jsonb) TO service_role;

COMMIT;
