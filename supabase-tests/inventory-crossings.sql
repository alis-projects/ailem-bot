BEGIN;
DO $test$
DECLARE
  product uuid;
  label text := 'TEST secondary inventory ' || gen_random_uuid()::text;
  found jsonb;
BEGIN
  UPDATE public.app_settings SET inventory = '{"low_stock_threshold":3}' WHERE id = 1;
  INSERT INTO public.products(name, price, category_name, image, stock, variants)
  VALUES(label, 1000, (SELECT name FROM public.categories LIMIT 1), 'test', 0,
    '[{"variantId":"a","color":"Ko''k","size":"L","stock":5},{"variantId":"b","color":"Oq","size":"M","stock":99}]')
  RETURNING id INTO product;
  UPDATE public.products SET variants = jsonb_set(variants, '{0,stock}', '3') WHERE id = product;
  UPDATE public.products SET variants = jsonb_set(variants, '{0,stock}', '2') WHERE id = product;
  UPDATE public.products SET variants = jsonb_set(variants, '{0,stock}', '6') WHERE id = product;
  UPDATE public.products SET variants = jsonb_set(variants, '{0,stock}', '3') WHERE id = product;

  UPDATE public.app_settings SET inventory = '{"low_stock_threshold":0}' WHERE id = 1;
  UPDATE public.products SET variants = jsonb_set(variants, '{0,stock}', '5') WHERE id = product;
  UPDATE public.products SET variants = jsonb_set(variants, '{0,stock}', '1') WHERE id = product;
  UPDATE public.products SET variants = jsonb_set(variants, '{0,stock}', '0') WHERE id = product;
  UPDATE public.products SET variants = jsonb_set(variants, '{0,stock}', '0') WHERE id = product;
  SELECT jsonb_agg(jsonb_build_array(kind, stock, variant_label) ORDER BY id) INTO found
  FROM payment_internal.inventory_alerts WHERE product_name = label;
  IF found IS DISTINCT FROM '[["low",3,"Ko''k / L"],["low",3,"Ko''k / L"],["out",0,"Ko''k / L"]]'::jsonb THEN
    RAISE EXCEPTION 'unexpected alerts %', found;
  END IF;
  IF has_function_privilege('anon', 'public.claim_inventory_alerts()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.claim_inventory_alerts()', 'EXECUTE') THEN
    RAISE EXCEPTION 'inventory claim is exposed';
  END IF;
END;
$test$;
ROLLBACK;
