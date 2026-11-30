-- fix-refund-stock-report.sql — admin launch review 2026-11-30
--
-- Problem: a Payme refund (refund_order, restock) and «Qabul qilindi»
-- (admin_confirm_return) record refund.stock = 'returned' («Ombor: mahsulot
-- qaytarildi») even when nothing was added to stock:
--   * the item's variant (variantId) no longer exists — removed after the
--     order was approved (only HELD reservations protect a variant);
--   * old-format item (colour + size): no variant has that colour/size any
--     more — the variant UPDATE still matched the product row, so neither the
--     variant nor products.stock changed;
--   * the product was deleted after approval.
--
-- Fix:
--   1. payment_internal.change_stock changes exactly what it did before when
--      the variant / product exists, and lists the items it could NOT put
--      back (or take) in the transaction-local setting ailem.stock_missed.
--      Old-format item of a product WITH variants and no matching variant:
--      nothing changes (before: nothing changed either, by accident — now on
--      purpose, never the meaningless products.stock of a variant product).
--   2. BEFORE UPDATE trigger on orders: when refund.stock becomes 'returned'
--      and the change_stock call right before it missed items, the record
--      says 'partly_returned' / 'not_returned', needs_reconciliation = true,
--      reconcile += 'stock_not_returned' and lists the items (stock_missed).
--      The order status, money and bonus handling are unchanged.
--
-- Safe to run twice. Run in the Supabase SQL Editor. Does not touch any row.
-- Rollback: re-run the change_stock definition from add-variant-ids.sql and
--   DROP TRIGGER IF EXISTS orders_refund_stock_report ON public.orders;
--   DROP FUNCTION IF EXISTS payment_internal.orders_refund_stock_report();

BEGIN;

CREATE OR REPLACE FUNCTION payment_internal.change_stock(p_items jsonb, p_sign integer)
RETURNS void LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_item jsonb;
  v_pid uuid;
  v_vref text;
  v_qty integer;
  v_color text;
  v_size text;
  v_has_variants boolean;
  v_missed jsonb := '[]'::jsonb;
BEGIN
  IF p_sign NOT IN (-1, 1) THEN
    RAISE EXCEPTION 'change_stock: sign must be -1 or 1';
  END IF;
  FOR v_item IN SELECT e FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_items) = 'array' THEN p_items ELSE '[]'::jsonb END) e LOOP
    v_pid := payment_internal.item_product_id(v_item);
    v_qty := payment_internal.json_int(v_item -> 'quantity');
    CONTINUE WHEN v_qty IS NULL OR v_qty <= 0;
    IF v_pid IS NULL THEN
      v_missed := v_missed || jsonb_build_array(jsonb_build_object('item', v_item, 'reason', 'no product id'));
      CONTINUE;
    END IF;
    v_vref := payment_internal.item_variant_ref(v_item);

    IF v_vref IS NOT NULL THEN
      UPDATE public.products p
      SET variants = (
        SELECT jsonb_agg(
                 CASE WHEN jsonb_typeof(v) = 'object' AND lower(v ->> 'variant_id') = lower(v_vref)
                      THEN jsonb_set(v, '{stock}', to_jsonb(GREATEST(0, COALESCE(payment_internal.json_int(v -> 'stock'), 0) + p_sign * v_qty)))
                      ELSE v END
                 ORDER BY ord)
        FROM jsonb_array_elements(p.variants) WITH ORDINALITY AS t(v, ord))
      WHERE p.id = v_pid
        AND jsonb_typeof(p.variants) = 'array'
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(p.variants) x
                    WHERE jsonb_typeof(x) = 'object' AND lower(x ->> 'variant_id') = lower(v_vref));
      IF NOT FOUND THEN   -- no fallback, as before; now reported
        v_missed := v_missed || jsonb_build_array(jsonb_build_object(
          'productId', v_pid, 'variantId', v_vref,
          'name', COALESCE(v_item ->> 'productName', v_item ->> 'name'), 'quantity', v_qty,
          'reason', CASE WHEN EXISTS (SELECT 1 FROM public.products WHERE id = v_pid) THEN 'variant not found' ELSE 'product not found' END));
      END IF;
      CONTINUE;
    END IF;

    v_color := lower(COALESCE(NULLIF(v_item ->> 'color', ''), NULLIF(v_item ->> 'selectedColor', '')));
    v_size := lower(COALESCE(NULLIF(v_item ->> 'size', ''), NULLIF(v_item ->> 'selectedSize', '')));
    SELECT jsonb_typeof(variants) = 'array' AND jsonb_array_length(variants) > 0
      INTO v_has_variants FROM public.products WHERE id = v_pid;

    IF NOT FOUND THEN
      v_missed := v_missed || jsonb_build_array(jsonb_build_object(
        'productId', v_pid, 'name', COALESCE(v_item ->> 'productName', v_item ->> 'name'), 'quantity', v_qty, 'reason', 'product not found'));
      CONTINUE;
    END IF;

    IF COALESCE(v_has_variants, false) THEN
      UPDATE public.products p
      SET variants = (
        SELECT jsonb_agg(
                 CASE WHEN jsonb_typeof(v) = 'object'
                           AND (lower(v ->> 'color') = v_color OR lower(v ->> 'color_ru') = v_color)
                           AND (lower(v ->> 'size') = v_size OR lower(v ->> 'size_ru') = v_size)
                      THEN jsonb_set(v, '{stock}', to_jsonb(GREATEST(0, COALESCE(payment_internal.json_int(v -> 'stock'), 0) + p_sign * v_qty)))
                      ELSE v END
                 ORDER BY ord)
        FROM jsonb_array_elements(p.variants) WITH ORDINALITY AS t(v, ord))
      WHERE p.id = v_pid AND v_color IS NOT NULL AND v_size IS NOT NULL
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(p.variants) x
                    WHERE jsonb_typeof(x) = 'object'
                      AND (lower(x ->> 'color') = v_color OR lower(x ->> 'color_ru') = v_color)
                      AND (lower(x ->> 'size') = v_size OR lower(x ->> 'size_ru') = v_size));
      IF NOT FOUND THEN
        v_missed := v_missed || jsonb_build_array(jsonb_build_object(
          'productId', v_pid, 'color', v_item ->> 'color', 'size', v_item ->> 'size',
          'selectedColor', v_item ->> 'selectedColor', 'selectedSize', v_item ->> 'selectedSize',
          'name', COALESCE(v_item ->> 'productName', v_item ->> 'name'), 'quantity', v_qty, 'reason', 'variant not found'));
      END IF;
    ELSE
      UPDATE public.products SET stock = GREATEST(0, COALESCE(stock, 0) + p_sign * v_qty) WHERE id = v_pid;
    END IF;
  END LOOP;
  -- read by orders_refund_stock_report (same transaction, the next UPDATE of the order)
  PERFORM set_config('ailem.stock_missed', v_missed::text, true);
END;
$$;
REVOKE ALL ON FUNCTION payment_internal.change_stock(jsonb, integer) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION payment_internal.orders_refund_stock_report()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_missed jsonb;
  v_raw text := current_setting('ailem.stock_missed', true);
  v_count integer;
BEGIN
  IF NEW.refund IS NULL OR NEW.refund IS NOT DISTINCT FROM OLD.refund
     OR NEW.refund ->> 'stock' IS DISTINCT FROM 'returned'
     OR OLD.refund ->> 'stock' IS NOT DISTINCT FROM 'returned' THEN
    RETURN NEW;
  END IF;
  BEGIN
    v_missed := NULLIF(v_raw, '')::jsonb;
  EXCEPTION WHEN others THEN
    v_missed := NULL;
  END;
  IF v_missed IS NULL OR jsonb_typeof(v_missed) <> 'array' OR jsonb_array_length(v_missed) = 0 THEN
    RETURN NEW;
  END IF;
  SELECT count(*) INTO v_count
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(NEW.items) = 'array' THEN NEW.items ELSE '[]'::jsonb END) e
  WHERE COALESCE(payment_internal.json_int(e -> 'quantity'), 0) > 0;
  NEW.refund := NEW.refund || jsonb_build_object(
    'stock', CASE WHEN jsonb_array_length(v_missed) >= v_count THEN 'not_returned' ELSE 'partly_returned' END,
    'stock_missed', v_missed,
    'needs_reconciliation', true,
    'reconcile', (SELECT to_jsonb(array_agg(DISTINCT x)) FROM (
                    SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(NEW.refund -> 'reconcile') = 'array' THEN NEW.refund -> 'reconcile' ELSE '[]'::jsonb END) x
                    UNION SELECT 'stock_not_returned') s));
  PERFORM set_config('ailem.stock_missed', '[]', true);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION payment_internal.orders_refund_stock_report() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS orders_refund_stock_report ON public.orders;
CREATE TRIGGER orders_refund_stock_report
  BEFORE UPDATE OF refund ON public.orders
  FOR EACH ROW EXECUTE FUNCTION payment_internal.orders_refund_stock_report();

COMMIT;
