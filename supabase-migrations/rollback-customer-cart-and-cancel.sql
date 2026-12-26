-- Removes the functions from add-customer-cart-and-cancel.sql. No data changes.
-- Roll back the server first: while it runs, app cart saves and order cancels
-- answer 500 without these functions (the website does not use them).
BEGIN;
DROP FUNCTION IF EXISTS public.update_customer_cart(uuid, jsonb, jsonb);
DROP FUNCTION IF EXISTS public.cancel_unpaid_customer_order(text);
COMMIT;
