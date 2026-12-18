-- Disable saved addresses before running. Preserve the saved addresses.
BEGIN;

DROP TRIGGER IF EXISTS customer_addresses_limit ON public.customer_addresses;
DROP FUNCTION IF EXISTS public.limit_customer_addresses();
REVOKE ALL ON public.customer_addresses FROM service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
