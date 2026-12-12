-- Purchase rewards accrue on goods paid for with money. The order stores
-- bonus_discount in UZS, which can differ from the number of points spent.
-- Keep the referral calculation and previously fulfilled orders intact.
-- To roll back the rule for future orders, restore the function definition
-- captured before applying this migration. Refunds use the recorded award.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $migration$
DECLARE
  target constant regprocedure := 'payment_internal.fulfill_order(text,text,boolean,boolean)'::regprocedure;
  old_calculation constant text := $old$v_earned := payment_internal.js_round(v_base * v_purchase / 100);$old$;
  new_calculation constant text := $new$v_earned := payment_internal.js_round(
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
      );$new$;
  definition text := pg_get_functiondef(target);
BEGIN
  IF position(new_calculation IN definition) > 0 AND position(old_calculation IN definition) = 0 THEN
    RETURN;
  END IF;

  IF length(definition) - length(replace(definition, old_calculation, '')) <> length(old_calculation) THEN
    RAISE EXCEPTION 'fix-purchase-bonus-net-goods: unexpected purchase calculation in %', target;
  END IF;

  EXECUTE replace(definition, old_calculation, new_calculation);
END;
$migration$;

COMMIT;
