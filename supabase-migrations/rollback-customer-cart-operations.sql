-- Removes what add-customer-cart-operations.sql added. Carts are not changed.
-- Roll back the website first: without this function its cart saves (and the
-- app's) answer 500 and are retried.
BEGIN;
DROP FUNCTION IF EXISTS public.apply_customer_cart_operation(uuid, text, jsonb, jsonb);
DROP TABLE IF EXISTS public.customer_cart_operations;
COMMIT;
