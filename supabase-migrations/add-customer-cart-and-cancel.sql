-- Two server-only operations the customer app needs. Nothing existing changes.
--
-- 1. update_customer_cart(user, expected, cart)
--    Saves the account cart only if it is still the cart the app last saw, so
--    the app cannot overwrite lines added on the website or another device.
--    A repeat of a save that already went through is a success, not a conflict.
--
-- 2. cancel_unpaid_customer_order(order id)
--    The buyer gives up an unpaid order. Under the same row lock Payme's
--    CreateTransaction takes, so exactly one of them wins:
--      * no open payment -> 'rejected'. The existing triggers return the held
--        bonus points and stock once, and Payme can no longer start a payment
--        (payme_create_transaction refuses an order that is not pending);
--      * a Payme transaction is open, or Click has started -> refused, the
--        order is left as it is until the provider finishes or cancels it.
--    'rejected' is the status expire_unpaid_orders() uses for the same case.
--
-- WHO may call them is checked by /api/me and /api/orders/cancel.
-- Requires add-stock-reservation.sql and add-order-bonus-reservation.sql.
-- Idempotent. Apply BEFORE the app release that calls them.
-- Rollback: rollback-customer-cart-and-cancel.sql

BEGIN;

CREATE OR REPLACE FUNCTION public.update_customer_cart(p_user_id uuid, p_expected jsonb, p_cart jsonb)
RETURNS boolean
LANGUAGE plpgsql SET search_path = public, pg_temp
AS $$
DECLARE
  v_cart jsonb;
BEGIN
  IF p_cart IS NULL OR jsonb_typeof(p_cart) <> 'array' THEN
    RAISE EXCEPTION 'update_customer_cart: cart must be an array' USING ERRCODE = '22023';
  END IF;
  SELECT COALESCE(cart, '[]'::jsonb) INTO v_cart FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF v_cart = p_cart THEN
    RETURN true;
  END IF;
  -- p_expected NULL: the caller already knows its copy is out of date
  IF p_expected IS NULL OR v_cart <> p_expected THEN
    RETURN false;
  END IF;
  UPDATE public.users SET cart = p_cart WHERE id = p_user_id;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.update_customer_cart(uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_customer_cart(uuid, jsonb, jsonb) TO service_role;

-- result: cancelled | already_closed | payment_in_progress | not_cancellable | not_found
CREATE OR REPLACE FUNCTION public.cancel_unpaid_customer_order(p_order_id text)
RETURNS jsonb
LANGUAGE plpgsql SET search_path = public, pg_temp
AS $$
DECLARE
  o public.orders%ROWTYPE;
BEGIN
  SELECT * INTO o FROM public.orders WHERE id::text = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;
  IF o.status = 'rejected' THEN
    RETURN jsonb_build_object('result', 'already_closed', 'status', o.status);
  END IF;
  IF o.status IS DISTINCT FROM 'pending' OR o.fulfilled_at IS NOT NULL
     OR o.payment_method IS DISTINCT FROM 'payme' OR COALESCE(o.payme_state, 0) >= 2 THEN
    RETURN jsonb_build_object('result', 'not_cancellable', 'status', o.status);
  END IF;
  IF COALESCE(o.payme_state, 0) = 1 OR o.click_trans_id IS NOT NULL THEN
    RETURN jsonb_build_object('result', 'payment_in_progress', 'status', o.status);
  END IF;
  UPDATE public.orders SET status = 'rejected' WHERE id = o.id;
  RETURN jsonb_build_object('result', 'cancelled', 'status', 'rejected');
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_unpaid_customer_order(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_unpaid_customer_order(text) TO service_role;

COMMIT;

-- POST-CHECK (read-only), all false / true:
--   SELECT has_function_privilege('anon', 'public.update_customer_cart(uuid,jsonb,jsonb)', 'EXECUTE'),
--          has_function_privilege('anon', 'public.cancel_unpaid_customer_order(text)', 'EXECUTE');        -- f, f
--   SELECT has_function_privilege('service_role', 'public.update_customer_cart(uuid,jsonb,jsonb)', 'EXECUTE'),
--          has_function_privilege('service_role', 'public.cancel_unpaid_customer_order(text)', 'EXECUTE'); -- t, t
