-- cart_bonus_balance(p_user_id): the bonus balance POST /api/cart/quote shows,
-- read without changing anything.
--
-- It is users.bonus_points plus the points that expire_unpaid_orders() would
-- return to this customer right now (orders older than p_age that are still
-- 'held' / 'pending', not fulfilled, no open Payme transaction, no Click
-- payment). The WHERE clause is the same as in expire_unpaid_orders()
-- (add-order-bonus-reservation.sql); keep the two in step.
--
-- Why a function: the balance and the held reservations must come from ONE
-- snapshot. Read by two separate requests, a reservation released between
-- them is counted in neither (20 on the account + 30 returned showed as 20).
-- One SQL statement sees one snapshot, so a concurrent release is counted
-- exactly once: before it as a held reservation, after it in bonus_points.
-- now() is the database clock, so the 24 h cutoff matches expire_unpaid_orders().
--
-- Read-only: LANGUAGE sql, STABLE, no writes. Server only (service_role).
-- Safe to run more than once. Run BEFORE deploying the app that calls it.

CREATE OR REPLACE FUNCTION public.cart_bonus_balance(p_user_id uuid, p_age interval DEFAULT interval '24 hours')
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT GREATEST(0, COALESCE(u.bonus_points, 0))
       + COALESCE((
           SELECT SUM(GREATEST(0, COALESCE(o.bonus_reserved, 0)))
           FROM public.orders o
           WHERE o.user_id = u.id::text
             AND o.bonus_reservation = 'held'
             AND o.status = 'pending'
             AND o.fulfilled_at IS NULL
             AND o.created_at < now() - p_age
             AND COALESCE(o.payme_state, 0) <> 1
             AND o.click_trans_id IS NULL
         ), 0)::integer
  FROM public.users u
  WHERE u.id = p_user_id;
$$;

REVOKE ALL ON FUNCTION public.cart_bonus_balance(uuid, interval) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cart_bonus_balance(uuid, interval) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cart_bonus_balance(uuid, interval) TO service_role;
