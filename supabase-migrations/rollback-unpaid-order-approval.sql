-- Rollback of guard-unpaid-order-approval.sql: the previous admin_approve_order,
-- without the payment check, the reason and the undo.
-- Roll the app back FIRST: the new app cannot approve orders without this
-- migration. Orders already approved or undone keep their state and records.
-- orders.approval_bonus_deducted stays: it is the only record of those amounts.
-- The restored refund_order does not read it, so undo or refund such orders first.
BEGIN;

DROP FUNCTION IF EXISTS public.admin_undo_approval(text, text);
DROP FUNCTION IF EXISTS public.admin_approve_order(text, text);

CREATE OR REPLACE FUNCTION payment_internal.refund_order(p_order_id text, p_source text, p_restock boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  o public.orders%ROWTYPE;
  v_items jsonb;
  v_buyer uuid;
  v_returned integer := 0;
  v_earned integer := 0;
  v_comm integer := 0;
  v_referrer uuid;
  v_reconcile text[] := ARRAY[]::text[];
  b jsonb := '{"returned":0,"revoked":0,"shortfall":0,"restored":0}'::jsonb;
  r jsonb := '{"returned":0,"revoked":0,"shortfall":0,"restored":0}'::jsonb;
  v_rec jsonb;
BEGIN
  SELECT * INTO o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'refund_order: order % not found', p_order_id;
  END IF;
  IF o.refunded_at IS NOT NULL THEN
    RETURN o.refund;
  END IF;
  v_items := CASE WHEN jsonb_typeof(o.items) = 'array' THEN o.items ELSE '[]'::jsonb END;

  IF o.fulfilled_at IS NULL THEN
    -- Paid before stock/bonus bookkeeping existed (or never fulfilled): nothing
    -- is known to undo; the admin checks it by hand.
    v_rec := jsonb_build_object('source', p_source, 'at', now(), 'fulfilled', false,
      'stock', 'not_changed', 'bonus_returned', 0, 'bonus_revoked', 0, 'bonus_shortfall', 0,
      'referrer_revoked', 0, 'referrer_shortfall', 0,
      'needs_reconciliation', true, 'reconcile', jsonb_build_array('not_fulfilled'));
    UPDATE public.orders SET refunded_at = now(), refund = v_rec WHERE id = o.id;
    RETURN v_rec;
  END IF;

  -- Stock
  IF p_restock THEN
    PERFORM payment_internal.lock_order_products(v_items);
    PERFORM payment_internal.change_stock(v_items, 1);
  END IF;

  -- Bonuses
  IF o.user_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_buyer := o.user_id::uuid;
    -- spent on this order: only what the checkout reservation confirms
    IF o.bonus_reservation = 'spent' THEN
      v_returned := COALESCE(o.bonus_reserved, 0);
    ELSIF COALESCE(o.bonus_points_used, 0) > 0 AND o.bonus_reservation IS DISTINCT FROM 'released' THEN
      v_reconcile := array_append(v_reconcile, 'bonus_used_unconfirmed');   -- legacy deduction, not recorded
    END IF;
    -- credited for this order: only what fulfill_order recorded
    IF o.bonus_earned IS NOT NULL THEN
      v_earned := o.bonus_earned;
      v_comm := COALESCE(o.referral_commission, 0);
      v_referrer := o.referrer_user_id;
    ELSE
      v_reconcile := array_append(v_reconcile, 'bonus_earned_unrecorded');  -- fulfilled before this file
    END IF;

    PERFORM 1 FROM public.users WHERE id IN (v_buyer, v_referrer) ORDER BY id FOR UPDATE;
    b := payment_internal.revoke_bonus(v_buyer, o.id, 'buyer', v_earned, v_returned, p_source);
    UPDATE public.users SET total_orders = GREATEST(COALESCE(total_orders, 0) - 1, 0) WHERE id = v_buyer;
    IF v_referrer IS NOT NULL AND v_comm > 0 THEN
      r := payment_internal.revoke_bonus(v_referrer, o.id, 'referrer', v_comm, 0, p_source);
    END IF;
  END IF;

  v_rec := jsonb_build_object(
    'source', p_source, 'at', now(), 'fulfilled', true,
    'stock', CASE WHEN p_restock THEN 'returned' ELSE 'awaiting_return' END,
    'bonus_returned', (b->>'returned')::int, 'bonus_revoked', (b->>'revoked')::int,
    'bonus_shortfall', (b->>'shortfall')::int, 'bonus_debt_restored', (b->>'restored')::int, 'bonus_debt_id', b->'debt_id',
    'referrer', v_referrer, 'referrer_revoked', (r->>'revoked')::int,
    'referrer_shortfall', (r->>'shortfall')::int, 'referrer_debt_restored', (r->>'restored')::int, 'referrer_debt_id', r->'debt_id',
    'needs_reconciliation', cardinality(v_reconcile) > 0, 'reconcile', to_jsonb(v_reconcile));
  UPDATE public.orders SET refunded_at = now(), refund = v_rec WHERE id = o.id;
  RETURN v_rec;
END;
$function$;
REVOKE ALL ON FUNCTION payment_internal.refund_order(text, text, boolean) FROM PUBLIC, anon, authenticated;
-- like fulfill_order: only the trusted server path (Payme/Click webhooks run as service_role)
GRANT EXECUTE ON FUNCTION payment_internal.refund_order(text, text, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.admin_approve_order(p_ref text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  o public.orders%ROWTYPE;
  v_items jsonb;
  v_bad jsonb;
  v_referrer_id uuid;
  v_commission integer;
  v_referrer public.users%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'admin_approve_order: admin only' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO o FROM public.orders
  WHERE id = p_ref OR order_number = p_ref
  ORDER BY (id = p_ref) DESC
  LIMIT 1
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;
  IF o.fulfilled_at IS NOT NULL THEN
    RETURN jsonb_build_object('result', 'already_fulfilled', 'status', o.status);
  END IF;
  IF o.status IS DISTINCT FROM 'pending' THEN
    RETURN jsonb_build_object('result', 'not_pending', 'status', o.status);
  END IF;

  v_items := CASE WHEN jsonb_typeof(o.items) = 'array' THEN o.items ELSE '[]'::jsonb END;
  IF jsonb_array_length(v_items) = 0 THEN
    RETURN jsonb_build_object('result', 'insufficient_stock', 'items', '[]'::jsonb, 'reason', 'order has no items');
  END IF;

  IF o.stock_reservation IS DISTINCT FROM 'held' THEN
    -- Same lock order as fulfill_order (products by id) to avoid deadlocks
    PERFORM payment_internal.lock_order_products(v_items);
    v_bad := payment_internal.stock_shortages(v_items);
    IF v_bad IS NOT NULL THEN
      RETURN jsonb_build_object('result', 'insufficient_stock', 'items', v_bad);
    END IF;
  END IF;

  UPDATE public.orders SET status = 'approved' WHERE id = o.id;

  -- Orders created before the bonus reservation: deduct used points here, once
  IF o.bonus_reservation IS NULL AND COALESCE(o.bonus_points_used, 0) > 0
     AND o.user_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('customer-referral:' || o.user_id::uuid::text, 0));
    UPDATE public.users SET bonus_points = GREATEST(0, COALESCE(bonus_points, 0) - o.bonus_points_used)
    WHERE id = o.user_id::uuid;
  END IF;

  PERFORM payment_internal.fulfill_order(o.id, 'admin:' || COALESCE(auth.uid()::text, current_user), true, true);

  -- Use the stored award for the Telegram notification.
  SELECT referrer_user_id, referral_commission INTO v_referrer_id, v_commission
  FROM public.orders WHERE id = o.id;
  IF v_referrer_id IS NOT NULL THEN
    SELECT * INTO v_referrer FROM public.users WHERE id = v_referrer_id;
    IF FOUND THEN
      RETURN jsonb_build_object('result', 'approved', 'order_id', o.id, 'order_number', o.order_number,
        'referrer', jsonb_build_object('id', v_referrer.id, 'telegram_id', v_referrer.telegram_id,
                                       'name', v_referrer.name, 'referrals',
                                       (SELECT count(*) FROM public.users WHERE referred_by = v_referrer.referral_code),
                                       'commission', v_commission));
    END IF;
  END IF;
  RETURN jsonb_build_object('result', 'approved', 'order_id', o.id, 'order_number', o.order_number);
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_approve_order(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_approve_order(text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
