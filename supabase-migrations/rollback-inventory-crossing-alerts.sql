-- Roll back the app before removing its outbox.
BEGIN;
DROP TRIGGER IF EXISTS products_inventory_crossings ON public.products;
DROP FUNCTION IF EXISTS public.claim_inventory_alerts();
DROP FUNCTION IF EXISTS payment_internal.record_inventory_crossings();
DROP TABLE IF EXISTS payment_internal.inventory_alerts;
COMMIT;
