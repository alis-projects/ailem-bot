-- Run on local staging after the inbox, Google, account deletion and address migrations.
\set ON_ERROR_STOP on
BEGIN;

DO $test$
DECLARE
  buyer uuid := gen_random_uuid();
  cashier uuid := gen_random_uuid();
  tg_buyer uuid := gen_random_uuid();
  first_address uuid := gen_random_uuid();
  new_address uuid := gen_random_uuid();
  test_order text := gen_random_uuid()::text;
  result jsonb;
BEGIN
  INSERT INTO public.users (id, google_subject, referral_code, name)
  VALUES (buyer, buyer::text, buyer::text, 'Staging Google buyer'),
         (cashier, NULL, cashier::text, 'Staging cashier');
  INSERT INTO public.users (id, telegram_id, referral_code, name)
  VALUES (tg_buyer, 9400000000 + floor(random() * 1000000)::bigint, tg_buyer::text, 'Staging Telegram buyer');
  -- A Telegram customer's order without the optional user_telegram_id
  -- (older fixtures and admin paths) is accepted; the lock is by user_id.
  INSERT INTO public.orders (user_id, user_name, user_phone, delivery_info,
                             status, items, subtotal, delivery_fee, total)
  VALUES (tg_buyer::text, 'Staging Telegram buyer', '+998900000000', '{}',
          'completed', '[]', 1000, 0, 1000);
  INSERT INTO public.customer_addresses (user_id, id, label, address)
  VALUES (buyer, first_address, 'Uy', 'Test');
  INSERT INTO public.customer_addresses (user_id, id, label, address)
  SELECT buyer, gen_random_uuid(), 'Uy', 'Test' FROM generate_series(2, 20);
  INSERT INTO public.customer_addresses (user_id, id, label, address)
  VALUES (buyer, first_address, 'Uy', 'Test') ON CONFLICT DO NOTHING;
  BEGIN
    INSERT INTO public.customer_addresses (user_id, id, label, address)
    VALUES (buyer, new_address, 'Ish', 'Test');
    RAISE EXCEPTION 'Accepted a 21st address';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'customer_address_limit' THEN RAISE; END IF;
  END;
  DELETE FROM public.customer_addresses WHERE user_id = buyer AND id = first_address;
  INSERT INTO public.customer_addresses (user_id, id, label, address)
  VALUES (buyer, new_address, 'Ish', 'Test');

  INSERT INTO public.bonus_debts (user_id, order_id, role, amount, remaining)
  VALUES (buyer, 'test-debt-' || buyer, 'buyer', 20, 20);
  IF public.delete_staging_customer_account(buyer)->>'result' IS DISTINCT FROM 'bonus_debt' THEN
    RAISE EXCEPTION 'Deletion did not block open bonus debt';
  END IF;
  UPDATE public.bonus_debts SET remaining = 0 WHERE user_id = buyer;

  INSERT INTO public.orders (id, user_id, user_name, user_phone, delivery_info,
                             status, items, subtotal, delivery_fee, total)
  VALUES (test_order, buyer::text, 'Staging buyer', '+998900000000', '{}',
          'pending', '[]', 1000, 0, 1000);
  IF public.delete_staging_customer_account(buyer)->>'result' IS DISTINCT FROM 'active_orders' THEN
    RAISE EXCEPTION 'A keyless Google order did not block deletion';
  END IF;
  UPDATE public.orders SET status = 'completed', fulfilled_at = now(), bonus_earned = 8 WHERE id = test_order;
  result := public.delete_staging_customer_account(buyer);
  IF result->>'result' IS DISTINCT FROM 'deleted' THEN
    RAISE EXCEPTION 'Account deletion failed: %', result;
  END IF;
  IF EXISTS (SELECT 1 FROM public.customer_addresses WHERE user_id = buyer) THEN
    RAISE EXCEPTION 'Account deletion left addresses behind';
  END IF;
  BEGIN
    INSERT INTO public.orders (user_id, user_name, user_phone, delivery_info,
                               status, items, subtotal, delivery_fee, total)
    VALUES (buyer::text, 'Staging buyer', '+998900000000', '{}', 'pending', '[]', 1000, 0, 1000);
    RAISE EXCEPTION 'A keyless Google order was accepted after deletion';
  EXCEPTION WHEN foreign_key_violation THEN
    IF SQLERRM <> 'order_customer_missing' THEN RAISE; END IF;
  END;
  INSERT INTO public.orders (user_id, cashier_id, user_name, user_phone, delivery_info,
                             status, items, subtotal, delivery_fee, total)
  VALUES ('guest-' || gen_random_uuid(), NULL, 'Staging guest', '+998900000000', '{}',
          'pending', '[]', 1000, 0, 1000),
         (gen_random_uuid()::text, cashier, 'Staging POS customer', '', '{}',
          'completed', '[]', 1000, 0, 1000);

  result := payment_internal.refund_order(test_order, 'deleted-account-test', false);
  IF (result->>'bonus_returned')::int IS DISTINCT FROM 0
     OR (result->>'bonus_shortfall')::int IS DISTINCT FROM 0
     OR EXISTS (SELECT 1 FROM public.bonus_debts WHERE user_id = buyer AND remaining > 0)
     OR NOT EXISTS (SELECT 1 FROM public.orders WHERE id = test_order AND refunded_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Refund failed or recreated deleted account debt';
  END IF;
  RAISE NOTICE 'Passed address limit and replay, debt, Telegram order without user_telegram_id, keyless checkout, and post-deletion refund assertions.';
END;
$test$;

ROLLBACK;
