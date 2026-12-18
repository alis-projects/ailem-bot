-- Run against the staging schema after limit-referral-bonus-to-first-purchase.sql.
-- The fixtures and bonus configuration changes are rolled back.
\set ON_ERROR_STOP on
BEGIN;

DO $test$
DECLARE
  buyer uuid := gen_random_uuid();
  referrer uuid := gen_random_uuid();
  product uuid := gen_random_uuid();
  first_order text;
  last_order text;
  attempt text;
  purchase_number integer;
  expected integer;
  result jsonb;
BEGIN
  INSERT INTO public.users (id, name, referral_code, referred_by, bonus_points)
  VALUES
    (referrer, 'Test referrer', referrer::text, NULL, 0),
    (buyer, 'Test buyer', buyer::text, referrer::text, 0);

  INSERT INTO public.products (id, name, stock, price, category_name, image, variants)
  SELECT product, 'First purchase test', 5, 100000, category_name, image, '[]'
  FROM public.products WHERE category_name IS NOT NULL AND image <> '' LIMIT 1;

  UPDATE public.app_settings
  SET bonus_config = jsonb_set(COALESCE(bonus_config, '{}'), '{referralCommission}', '3')
  WHERE id = 1;

  INSERT INTO public.orders (user_id, user_name, user_phone, delivery_info,
                             status, items, subtotal, delivery_fee, total)
  VALUES (buyer::text, 'Test buyer', '+998900000000', '{}',
          'rejected', '[]', 100000, 0, 100000);

  FOR purchase_number IN 1..3 LOOP
    attempt := gen_random_uuid()::text;
    INSERT INTO public.orders (
      user_id, user_name, user_phone, delivery_info, items, subtotal,
      delivery_fee, total, bonus_points_used, bonus_discount,
      bonus_reserved, bonus_reservation, payme_order_id
    )
    VALUES (
      buyer::text, 'Test buyer', '+998900000000', '{}',
      jsonb_build_array(jsonb_build_object('id', product, 'quantity', 1)),
      100000, 10000, 95000, 15000, 15000, 15000, 'held', attempt
    )
    RETURNING id INTO last_order;

    result := public.payme_create_transaction(attempt, attempt, 1000, 9500000);
    IF result->>'result' IS DISTINCT FROM 'created' THEN
      RAISE EXCEPTION 'Fixture transaction creation failed: %', result;
    END IF;
    result := public.payme_perform_transaction(attempt, 2000);
    IF result->>'result' IS DISTINCT FROM 'performed' THEN
      RAISE EXCEPTION 'Fixture payment failed: %', result;
    END IF;
    result := public.payme_perform_transaction(attempt, 2001);
    IF result->>'result' IS DISTINCT FROM 'already_performed' THEN
      RAISE EXCEPTION 'Repeated payment was not recognized: %', result;
    END IF;

    expected := CASE WHEN purchase_number = 1 THEN 2550 ELSE 0 END;
    IF (SELECT referral_commission FROM public.orders WHERE id = last_order) IS DISTINCT FROM expected
      OR (SELECT count(*) FROM public.bonus_history
          WHERE user_id = referrer AND order_id = last_order AND kind = 'commission')
        IS DISTINCT FROM (CASE WHEN purchase_number = 1 THEN 1 ELSE 0 END)::bigint
      OR (SELECT bonus_points FROM public.users WHERE id = referrer) IS DISTINCT FROM
        (CASE WHEN purchase_number <= 2 THEN 2550 ELSE 0 END) THEN
      RAISE EXCEPTION 'Incorrect referral bonus or ledger for purchase %', purchase_number;
    END IF;
    RAISE NOTICE 'Purchase %: referral bonus %', purchase_number, expected;

    IF purchase_number = 1 THEN
      first_order := last_order;
    ELSIF purchase_number = 2 THEN
      result := payment_internal.refund_order(first_order, 'referral-test', true);
      IF (result->>'referrer_revoked')::integer IS DISTINCT FROM 2550 THEN
        RAISE EXCEPTION 'First purchase refund did not revoke the stored bonus: %', result;
      END IF;
    END IF;
  END LOOP;
END;
$test$;

ROLLBACK;
