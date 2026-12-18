-- Run against staging after add-staging-customer-stock-alerts.sql.
-- These fixtures, stock changes, and push claims are rolled back.
\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
  buyer uuid := gen_random_uuid();
  other uuid := gen_random_uuid();
  product uuid := gen_random_uuid();
  first_variant uuid;
  second_variant uuid;
  first_alert uuid := gen_random_uuid();
  second_alert uuid := gen_random_uuid();
  cancelled_alert uuid := gen_random_uuid();
  next_alert uuid := gen_random_uuid();
  push_device uuid := gen_random_uuid();
  active_session uuid := gen_random_uuid();
  expired_session uuid := gen_random_uuid();
  expired_device uuid := gen_random_uuid();
  revoked_session uuid := gen_random_uuid();
  revoked_device uuid := gen_random_uuid();
  wrong_owner_session uuid := gen_random_uuid();
  wrong_owner_device uuid := gen_random_uuid();
  missing_session_device uuid := gen_random_uuid();
  tx text := gen_random_uuid()::text;
BEGIN
  INSERT INTO public.users (id, name, referral_code)
  VALUES (buyer, 'Stock alert test buyer', buyer::text), (other, 'Stock alert test other', other::text);
  INSERT INTO public.products (id, name, stock, price, category_name, image, variants)
  SELECT product, 'Stock alert test product', 0, 100000, category_name, image,
         '[{"color":"Oq","size":"160 × 200","stock":0},{"color":"Krem","size":"180 × 200","stock":0}]'
  FROM public.products WHERE category_name IS NOT NULL AND image <> '' LIMIT 1;

  SELECT (variants->0->>'variant_id')::uuid, (variants->1->>'variant_id')::uuid
  INTO STRICT first_variant, second_variant FROM public.products WHERE id = product;
  IF first_variant IS NULL OR second_variant IS NULL THEN RAISE EXCEPTION 'Missing fixture variant IDs'; END IF;

  IF public.subscribe_customer_stock_alert(buyer, first_alert, product, first_variant)->>'state'
     IS DISTINCT FROM 'subscribed' THEN RAISE EXCEPTION 'Registration failed'; END IF;
  IF public.subscribe_customer_stock_alert(buyer, gen_random_uuid(), product, first_variant)->>'id'
     IS DISTINCT FROM first_alert::text THEN RAISE EXCEPTION 'Duplicate subscription'; END IF;
  PERFORM public.subscribe_customer_stock_alert(buyer, second_alert, product, second_variant);
  PERFORM public.subscribe_customer_stock_alert(other, cancelled_alert, product, second_variant);
  UPDATE public.customer_stock_alerts SET cancelled_at = now()
    WHERE user_id = other AND id = cancelled_alert;

  INSERT INTO public.customer_mobile_sessions (id, telegram_proof_hash, user_id, expires_at, revoked_at)
  VALUES
    (active_session, md5(active_session::text) || md5(active_session::text), buyer, now() + interval '1 hour', NULL),
    (expired_session, md5(expired_session::text) || md5(expired_session::text), buyer, now() - interval '1 second', NULL),
    (revoked_session, md5(revoked_session::text) || md5(revoked_session::text), buyer, now() + interval '1 hour', now()),
    (wrong_owner_session, md5(wrong_owner_session::text) || md5(wrong_owner_session::text), other,
     now() + interval '1 hour', NULL);

  INSERT INTO public.customer_push_devices (id, user_id, mobile_session_id, fid, stock_since)
  VALUES
    (push_device, buyer, active_session, left(replace(push_device::text, '-', ''), 22), now()),
    (expired_device, buyer, expired_session, left(replace(expired_device::text, '-', ''), 22), now()),
    (revoked_device, buyer, revoked_session, left(replace(revoked_device::text, '-', ''), 22), now()),
    (wrong_owner_device, buyer, wrong_owner_session, left(replace(wrong_owner_device::text, '-', ''), 22), now()),
    (missing_session_device, buyer, gen_random_uuid(), left(replace(missing_session_device::text, '-', ''), 22), now());

  UPDATE public.products SET variants = jsonb_set(variants, '{0,stock}', '1') WHERE id = product;
  IF (SELECT count(*) FROM public.read_customer_inbox_with_stock_alerts(buyer)
      WHERE kind = 'stock_alert' AND variant_id = first_variant) <> 1
     OR (SELECT count(*) FROM public.customer_stock_alerts
         WHERE id = second_alert AND notified_at IS NULL) <> 1 THEN
    RAISE EXCEPTION 'Restocking one size notified another';
  END IF;
  IF public.subscribe_customer_stock_alert(buyer, gen_random_uuid(), product, first_variant)->>'state'
      IS DISTINCT FROM 'in_stock' THEN RAISE EXCEPTION 'Available variant accepted a subscription'; END IF;
  IF (SELECT count(*) FROM public.claim_customer_push_deliveries()
      WHERE device_id = push_device AND notice_id = 'stock_alert:' || first_alert) <> 1 THEN
    RAISE EXCEPTION 'Subscribed push device missed the alert';
  END IF;
  IF EXISTS (SELECT FROM public.customer_push_deliveries
             WHERE device_id IN (expired_device, revoked_device, wrong_owner_device, missing_session_device)) THEN
    RAISE EXCEPTION 'Claimed a push for an expired, revoked, missing, or mismatched session';
  END IF;
  IF EXISTS (SELECT FROM public.claim_customer_push_deliveries() WHERE device_id = push_device) THEN
    RAISE EXCEPTION 'Worker claimed the same alert twice';
  END IF;

  UPDATE public.products SET variants = jsonb_set(variants, '{1,stock}', '2') WHERE id = product;
  IF EXISTS (SELECT FROM public.read_customer_inbox_with_stock_alerts(other) WHERE kind = 'stock_alert')
     OR (SELECT count(*) FROM public.read_customer_inbox_with_stock_alerts(buyer)
         WHERE kind = 'stock_alert' AND variant_id = second_variant) <> 1 THEN
    RAISE EXCEPTION 'Cancellation or second variant alert failed';
  END IF;

  INSERT INTO public.orders (
    user_id, user_name, user_phone, delivery_info, items, subtotal, delivery_fee, total, payme_order_id
  ) VALUES (
    buyer::text, 'Test buyer', '+998900000000', '{}',
    jsonb_build_array(jsonb_build_object('id', product, 'variantId', first_variant, 'quantity', 1)),
    100000, 0, 100000, tx
  );
  IF public.payme_create_transaction(tx, tx, 1000, 10000000)->>'result' IS DISTINCT FROM 'created' THEN
    RAISE EXCEPTION 'Could not reserve the first variant';
  END IF;
  IF public.subscribe_customer_stock_alert(buyer, next_alert, product, first_variant)->>'state'
     IS DISTINCT FROM 'subscribed' THEN RAISE EXCEPTION 'Could not subscribe again after sell-out'; END IF;
  PERFORM public.payme_cancel_transaction(tx, 2000, 3);
  PERFORM public.payme_cancel_transaction(tx, 2001, 3);
  IF (SELECT count(*) FROM public.read_customer_inbox_with_stock_alerts(buyer)
      WHERE kind = 'stock_alert' AND variant_id = first_variant) <> 2 THEN
    RAISE EXCEPTION 'Cancelled order did not alert once when it released stock';
  END IF;

  IF has_table_privilege('anon', 'public.customer_stock_alerts', 'SELECT')
     OR has_table_privilege('authenticated', 'public.customer_stock_alerts', 'INSERT')
     OR has_function_privilege('authenticated', 'public.subscribe_customer_stock_alert(uuid,uuid,uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Direct subscription access is exposed';
  END IF;
  RAISE NOTICE 'Passed variant isolation, deduplication, cancellation, Payme release, push claims, and access checks.';
END;
$$;

ROLLBACK;
