-- ============================================================================
-- Manual approval of unpaid orders (audit 2026-12-25, finding PAY-01)
--
-- BEFORE: «Tasdiqlash» approved any pending order, also while the customer was
-- paying it through Payme. Payme was then refused, the bonuses were credited,
-- and nothing could undo it.
--
-- AFTER:
--   * admin_approve_order(ref, reason) refuses an order whose Payme transaction
--     is open ('payment_open'). Exception: a transaction marked by
--     reconcile_payment_reservations (payme_review_required_at, 13 h without an
--     answer from Payme), which an admin decides after a check in the cabinet;
--   * every manual approval needs a reason ('reason_required'), written to
--     audit_logs in the same transaction;
--   * admin_undo_approval(ref, reason) undoes a manual approval once, before
--     shipping: stock, spent and earned bonuses and the referral commission go
--     back (payment_internal.refund_order) and the order becomes 'rejected'.
--     Orders paid through Payme / Click are refused ('not_manual');
--   * orders from before the bonus reservation: the points approval takes from
--     the balance (never more than there is) are recorded in
--     orders.approval_bonus_deducted and bonus_history, so an undo returns
--     exactly that. For such orders approved before this file the amount is
--     unknown: nothing is returned and refund.needs_reconciliation is true.
--
-- Apply BEFORE the app release. Until then the old app gets 'reason_required'
-- and shows its general error: nothing is approved, nothing is lost.
-- Apply after add-customer-referral-attribution.sql. Idempotent.
-- Do not run add-admin-approve-order.sql, add-stock-reservation.sql or
-- fix-bonus-zero-percent.sql again afterwards: they would bring the old
-- one-argument function back next to this one.
-- Rollback: rollback-unpaid-order-approval.sql.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_old regprocedure := to_regprocedure('public.admin_approve_order(text)');
  v_hash text;
  v_refund oid := to_regprocedure('payment_internal.refund_order(text,text,boolean)');
BEGIN
  IF v_refund IS NULL THEN
    RAISE EXCEPTION 'guard-unpaid-order-approval: apply add-payme-refund.sql first';
  END IF;
  SELECT md5(prosrc) INTO v_hash FROM pg_proc WHERE oid = v_refund AND prosrc NOT LIKE '%approval_bonus_deducted%';
  IF v_hash <> 'ff99830a1d732de81543f2b04e61a6d4' THEN
    RAISE EXCEPTION 'guard-unpaid-order-approval: refund_order is not the expected version (md5 %)', v_hash;
  END IF;
  IF v_old IS NULL THEN
    IF to_regprocedure('public.admin_approve_order(text,text)') IS NULL THEN
      RAISE EXCEPTION 'guard-unpaid-order-approval: admin_approve_order is missing';
    END IF;
    RETURN;   -- repeated run
  END IF;
  SELECT md5(prosrc) INTO v_hash FROM pg_proc WHERE oid = v_old;
  IF v_hash <> 'fd88aec86d812a1a9b777e9db5111359' THEN
    RAISE EXCEPTION 'guard-unpaid-order-approval: admin_approve_order is not the expected version (md5 %)', v_hash;
  END IF;
END $$;

-- Points an admin approval took from the balance; NULL: none taken, or not recorded
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS approval_bonus_deducted integer;

-- refund_order: unchanged, plus it returns approval_bonus_deducted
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
    -- older order: what admin_approve_order took from the balance
    ELSIF o.approval_bonus_deducted IS NOT NULL THEN
      v_returned := o.approval_bonus_deducted;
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

-- One function only: with both, a call without a reason would be ambiguous
DROP FUNCTION IF EXISTS public.admin_approve_order(text);

CREATE OR REPLACE FUNCTION public.admin_approve_order(p_ref text, p_reason text DEFAULT NULL)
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
  v_reason text := left(NULLIF(btrim(COALESCE(p_reason, '')), ''), 500);
  v_balance integer;
  v_deducted integer;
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
  -- The customer may be paying right now: Payme decides, not the admin. Only a
  -- transaction Payme never finished (marked by reconcile_payment_reservations)
  -- is left to the admin, after a check in the Payme merchant cabinet.
  IF o.payme_state = 1 AND o.payme_review_required_at IS NULL THEN
    RETURN jsonb_build_object('result', 'payment_open', 'status', o.status);
  END IF;
  IF v_reason IS NULL OR length(v_reason) < 3 THEN
    RETURN jsonb_build_object('result', 'reason_required', 'status', o.status);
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
    SELECT GREATEST(0, COALESCE(bonus_points, 0)) INTO v_balance FROM public.users WHERE id = o.user_id::uuid FOR UPDATE;
    v_deducted := LEAST(COALESCE(v_balance, 0), o.bonus_points_used);
    UPDATE public.users SET bonus_points = v_balance - v_deducted WHERE id = o.user_id::uuid;
    UPDATE public.orders SET approval_bonus_deducted = v_deducted WHERE id = o.id;
    IF v_deducted > 0 THEN
      INSERT INTO public.bonus_history (user_id, order_id, kind, amount, balance_after, source)
      VALUES (o.user_id::uuid, o.id, 'bonus_reserved', v_deducted, v_balance - v_deducted, 'admin_approval');
    END IF;
  END IF;

  PERFORM payment_internal.fulfill_order(o.id, 'admin:' || COALESCE(auth.uid()::text, current_user), true, true);

  -- admin_id / admin_email / created_at are stamped by audit_logs_stamp
  INSERT INTO public.audit_logs (action, entity_type, entity_id, old_data, new_data, metadata)
  VALUES ('order.approve', 'order', o.id,
    jsonb_build_object('status', o.status)::text,
    jsonb_build_object('status', 'approved')::text,
    jsonb_build_object('name', o.order_number, 'order_number', o.order_number, 'reason', v_reason,
      'payme_state', o.payme_state, 'via', 'admin_approve_order')::text);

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
REVOKE ALL ON FUNCTION public.admin_approve_order(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_approve_order(text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_undo_approval(p_ref text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  o public.orders%ROWTYPE;
  v_reason text := left(NULLIF(btrim(COALESCE(p_reason, '')), ''), 500);
  v_refund jsonb;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'admin_undo_approval: admin only' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO o FROM public.orders
  WHERE id = p_ref OR order_number = p_ref
  ORDER BY (id = p_ref) DESC
  LIMIT 1
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;
  IF o.refund ->> 'kind' = 'approval_undone' THEN
    RETURN jsonb_build_object('result', 'already_undone', 'status', o.status, 'refund', o.refund);
  END IF;
  IF o.status IS DISTINCT FROM 'approved' THEN
    RETURN jsonb_build_object('result', 'not_approved', 'status', o.status);
  END IF;
  -- Money confirmed by Payme / Click goes back only through them
  IF o.fulfilled_by IS NULL OR o.fulfilled_by NOT LIKE 'admin:%'
     OR o.payme_state = 2 OR o.click_trans_id IS NOT NULL THEN
    RETURN jsonb_build_object('result', 'not_manual', 'status', o.status);
  END IF;
  IF v_reason IS NULL OR length(v_reason) < 3 THEN
    RETURN jsonb_build_object('result', 'reason_required', 'status', o.status);
  END IF;

  v_refund := payment_internal.refund_order(o.id, 'admin_undo', true);

  -- fulfilled_at is cleared so that this order does not count as the customer's
  -- first purchase (referral commission). Who approved it, who undid it and why
  -- goes to the journal only: customers can read orders.refund.
  UPDATE public.orders
  SET status = 'rejected', fulfilled_at = NULL, fulfilled_by = NULL,
      refund = refund || jsonb_build_object('kind', 'approval_undone')
  WHERE id = o.id
  RETURNING refund INTO v_refund;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, old_data, new_data, metadata)
  VALUES ('order.approve_undo', 'order', o.id,
    jsonb_build_object('status', o.status)::text,
    jsonb_build_object('status', 'rejected')::text,
    jsonb_build_object('name', o.order_number, 'order_number', o.order_number, 'reason', v_reason,
      'approved_at', o.fulfilled_at, 'approved_by', o.fulfilled_by, 'via', 'admin_undo_approval')::text);
  RETURN jsonb_build_object('result', 'undone', 'order_number', o.order_number, 'refund', v_refund);
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_undo_approval(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_undo_approval(text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- POST-CHECK (read-only): two rows, anon = false, authenticated = true
--   SELECT oid::regprocedure, has_function_privilege('anon', oid, 'EXECUTE') AS anon,
--          has_function_privilege('authenticated', oid, 'EXECUTE') AS authenticated
--   FROM pg_proc WHERE proname IN ('admin_approve_order', 'admin_undo_approval');
