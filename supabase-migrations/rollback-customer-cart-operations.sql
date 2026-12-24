-- Removes what add-customer-cart-operations.sql added. Carts are not changed.
-- Roll back the website first: while it runs, guest cart merges and the
-- cleanup after payment answer 500 without this function (and are retried).
BEGIN;
DROP FUNCTION IF EXISTS public.apply_customer_cart_operation(uuid, text, jsonb, jsonb);
DROP TABLE IF EXISTS public.customer_cart_operations;
COMMIT;
