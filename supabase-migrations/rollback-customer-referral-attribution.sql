-- Roll back the referral app before reverting these SQL changes.
BEGIN;
SET LOCAL search_path = pg_catalog, public;

CREATE FUNCTION pg_temp.replace_referral_fragment(definition text, old_fragment text, new_fragment text)
RETURNS text LANGUAGE plpgsql AS $patch$
BEGIN
  IF length(definition) - length(replace(definition, old_fragment, '')) <> length(old_fragment) THEN
    RAISE EXCEPTION 'Expected referral SQL fragment exactly once';
  END IF;
  RETURN replace(definition, old_fragment, new_fragment);
END;
$patch$;

DO $migration$
DECLARE
  target regprocedure := 'payment_internal.fulfill_order(text,text,boolean,boolean)'::regprocedure;
  current_hash text;
  definition text;
BEGIN
  SELECT md5(prosrc), pg_get_functiondef(oid) INTO current_hash, definition FROM pg_proc WHERE oid = target;
  IF current_hash = '909c70085ada3d23c336085d945b5cf0' THEN RETURN; END IF;
  IF current_hash IS DISTINCT FROM '3106447babb622020866f1b543faded6' THEN
    RAISE EXCEPTION 'Unexpected function body for % (md5 %)', target, current_hash;
  END IF;
  definition := pg_temp.replace_referral_fragment(definition, $before$        PERFORM payment_internal.credit_bonus(v_referrer, v_comm, o.id, 'commission', p_source);$before$, $after$        PERFORM payment_internal.credit_bonus(v_referrer, v_comm, o.id, 'commission', p_source);
        UPDATE public.users SET referrals = COALESCE(referrals, 0) + 1 WHERE id = v_referrer;$after$);
  definition := pg_temp.replace_referral_fragment(definition, $before$    v_buyer := o.user_id::uuid;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('customer-referral:' || v_buyer::text, 0));$before$, $after$    v_buyer := o.user_id::uuid;$after$);
  definition := pg_temp.replace_referral_fragment(definition, $before$  v_base :=
    GREATEST(
      CASE
        WHEN o.subtotal > 0 AND (
          COALESCE(o.bonus_discount, 0) > 0 OR COALESCE(o.bonus_points_used, 0) = 0
        ) THEN o.subtotal - GREATEST(COALESCE(o.bonus_discount, 0), 0)
        -- Legacy orders can lack the item subtotal or the discount amount.
        ELSE COALESCE(o.total, 0) - GREATEST(COALESCE(o.delivery_fee, 0), 0)
      END,
      0
    );$before$, $after$  v_base := CASE WHEN p_base_subtotal THEN COALESCE(NULLIF(o.subtotal, 0), o.total, 0) ELSE COALESCE(o.total, 0) END;$after$);
  definition := pg_temp.replace_referral_fragment(definition, $before$      v_earned := payment_internal.js_round(v_base * v_purchase / 100);$before$, $after$      v_earned := payment_internal.js_round(
        GREATEST(
          CASE
            WHEN o.subtotal > 0 AND (
              COALESCE(o.bonus_discount, 0) > 0 OR COALESCE(o.bonus_points_used, 0) = 0
            ) THEN o.subtotal - GREATEST(COALESCE(o.bonus_discount, 0), 0)
            -- Legacy orders can lack the item subtotal or the discount amount.
            ELSE COALESCE(o.total, 0) - GREATEST(COALESCE(o.delivery_fee, 0), 0)
          END,
          0
        ) * v_purchase / 100
      );$after$);
  EXECUTE definition;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = target) IS DISTINCT FROM '909c70085ada3d23c336085d945b5cf0' THEN
    RAISE EXCEPTION 'Unexpected patched function body for %', target;
  END IF;
END;
$migration$;

DO $migration$
DECLARE
  target regprocedure := 'public.admin_approve_order(text)'::regprocedure;
  current_hash text;
  definition text;
BEGIN
  SELECT md5(prosrc), pg_get_functiondef(oid) INTO current_hash, definition FROM pg_proc WHERE oid = target;
  IF current_hash = '5dc3b5b02bb3f11c6fab075bdbd43356' THEN RETURN; END IF;
  IF current_hash IS DISTINCT FROM 'fd88aec86d812a1a9b777e9db5111359' THEN
    RAISE EXCEPTION 'Unexpected function body for % (md5 %)', target, current_hash;
  END IF;
  definition := pg_temp.replace_referral_fragment(definition, $before$  -- Use the stored award for the Telegram notification.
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
$before$, $after$  -- Referrer credited by fulfill_order (for the Telegram notification)
  IF o.user_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    SELECT referred_by INTO v_referred_by FROM public.users WHERE id = o.user_id::uuid;
    IF v_referred_by IS NOT NULL AND (SELECT count(*) FROM public.users WHERE referral_code = v_referred_by) = 1 THEN
      SELECT * INTO v_referrer FROM public.users WHERE referral_code = v_referred_by;
      SELECT bonus_config INTO v_cfg FROM public.app_settings WHERE id = 1;
      v_commission := COALESCE(payment_internal.json_num(v_cfg -> 'referralCommission'), 3);
      v_base := COALESCE(NULLIF(o.subtotal, 0), o.total, 0);
      RETURN jsonb_build_object('result', 'approved', 'order_id', o.id, 'order_number', o.order_number,
        'referrer', jsonb_build_object('id', v_referrer.id, 'telegram_id', v_referrer.telegram_id,
                                       'name', v_referrer.name, 'referrals', v_referrer.referrals,
                                       'commission', payment_internal.js_round(v_base * v_commission / 100)));
    END IF;
  END IF;
$after$);
  definition := pg_temp.replace_referral_fragment(definition, $before$    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('customer-referral:' || o.user_id::uuid::text, 0));
    UPDATE public.users SET bonus_points = GREATEST(0, COALESCE(bonus_points, 0) - o.bonus_points_used)$before$, $after$    UPDATE public.users SET bonus_points = GREATEST(0, COALESCE(bonus_points, 0) - o.bonus_points_used)$after$);
  definition := pg_temp.replace_referral_fragment(definition, $before$  v_referrer_id uuid;
  v_commission integer;$before$, $after$  v_cfg jsonb;
  v_base numeric;
  v_commission numeric;
  v_referred_by text;$after$);
  EXECUTE definition;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = target) IS DISTINCT FROM '5dc3b5b02bb3f11c6fab075bdbd43356' THEN
    RAISE EXCEPTION 'Unexpected patched function body for %', target;
  END IF;
END;
$migration$;

DO $migration$
DECLARE
  target regprocedure := 'payment_internal.refund_order(text,text,boolean)'::regprocedure;
  current_hash text;
  definition text;
BEGIN
  SELECT md5(prosrc), pg_get_functiondef(oid) INTO current_hash, definition FROM pg_proc WHERE oid = target;
  IF current_hash = 'f4f8cc054c3b926d1f423321ebd04e3a' THEN RETURN; END IF;
  IF current_hash IS DISTINCT FROM 'ff99830a1d732de81543f2b04e61a6d4' THEN
    RAISE EXCEPTION 'Unexpected function body for % (md5 %)', target, current_hash;
  END IF;
  definition := pg_temp.replace_referral_fragment(definition, $before$      r := payment_internal.revoke_bonus(v_referrer, o.id, 'referrer', v_comm, 0, p_source);$before$, $after$      r := payment_internal.revoke_bonus(v_referrer, o.id, 'referrer', v_comm, 0, p_source);
      UPDATE public.users SET referrals = GREATEST(COALESCE(referrals, 0) - 1, 0) WHERE id = v_referrer;$after$);
  EXECUTE definition;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = target) IS DISTINCT FROM 'f4f8cc054c3b926d1f423321ebd04e3a' THEN
    RAISE EXCEPTION 'Unexpected patched function body for %', target;
  END IF;
END;
$migration$;

DROP FUNCTION pg_temp.replace_referral_fragment(text, text, text);

DROP FUNCTION IF EXISTS public.attach_customer_referral(uuid, text);
DROP INDEX IF EXISTS public.idx_users_referred_by;

COMMIT;
