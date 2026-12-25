-- One-time changes of the account cart: adding a guest cart at sign-in, taking
-- the lines of a paid order out, and every other save. Repeating one must
-- change nothing.
--
-- Without this a browser whose answer was lost cannot tell «saved, and the
-- customer has deleted that line since» from «never saved», and would bring
-- the deleted line back.
--
-- apply_customer_cart_operation(user, operation, expected, cart)
--   'already_applied'  this operation is in the account; nothing is changed
--   'conflict'         the cart is no longer the expected one; nothing changed
--   'applied'          cart saved and the operation recorded, in one step
--
-- Ids of other saves ('save:…') are only needed until the browser or the app has
-- its answer; the customer's next change removes those older than 30 days.
--
-- Server only, called by PATCH /api/me with cartOperationId.
-- Requires add-customer-cart-and-cancel.sql. Idempotent.
-- Apply BEFORE the website release that uses it.
-- Rollback: rollback-customer-cart-operations.sql

BEGIN;

CREATE TABLE IF NOT EXISTS public.customer_cart_operations (
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  operation_id text NOT NULL CHECK (length(operation_id) BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, operation_id)
);
ALTER TABLE public.customer_cart_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_cart_operations FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.customer_cart_operations TO service_role;

CREATE OR REPLACE FUNCTION public.apply_customer_cart_operation(
  p_user_id uuid, p_operation_id text, p_expected jsonb, p_cart jsonb
)
RETURNS text
LANGUAGE plpgsql SET search_path = public, pg_temp
AS $$
DECLARE
  v_cart jsonb;
BEGIN
  IF p_cart IS NULL OR jsonb_typeof(p_cart) <> 'array' THEN
    RAISE EXCEPTION 'apply_customer_cart_operation: cart must be an array' USING ERRCODE = '22023';
  END IF;
  -- The row lock makes two copies of one request wait for each other
  SELECT COALESCE(cart, '[]'::jsonb) INTO v_cart FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'conflict';
  END IF;
  IF EXISTS (SELECT 1 FROM public.customer_cart_operations
             WHERE user_id = p_user_id AND operation_id = p_operation_id) THEN
    RETURN 'already_applied';
  END IF;
  IF p_expected IS NULL OR v_cart <> p_expected THEN
    RETURN 'conflict';
  END IF;
  DELETE FROM public.customer_cart_operations
  WHERE user_id = p_user_id AND operation_id LIKE 'save:%' AND created_at < now() - interval '30 days';
  INSERT INTO public.customer_cart_operations (user_id, operation_id) VALUES (p_user_id, p_operation_id);
  UPDATE public.users SET cart = p_cart WHERE id = p_user_id;
  RETURN 'applied';
END;
$$;
REVOKE ALL ON FUNCTION public.apply_customer_cart_operation(uuid, text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_customer_cart_operation(uuid, text, jsonb, jsonb) TO service_role;

COMMIT;

-- POST-CHECK (read-only): f, f, t
--   SELECT has_table_privilege('anon', 'public.customer_cart_operations', 'SELECT'),
--          has_function_privilege('anon', 'public.apply_customer_cart_operation(uuid,text,jsonb,jsonb)', 'EXECUTE'),
--          has_function_privilege('service_role', 'public.apply_customer_cart_operation(uuid,text,jsonb,jsonb)', 'EXECUTE');
