-- Rollback of guard-unpaid-order-approval.sql: the previous admin_approve_order,
-- without the payment check, the reason and the undo.
-- Roll the app back FIRST: the new app cannot approve orders without this
-- migration. Orders already approved or undone keep their state and records.
BEGIN;

DROP FUNCTION IF EXISTS public.admin_undo_approval(text, text);
DROP FUNCTION IF EXISTS public.admin_approve_order(text, text);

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
