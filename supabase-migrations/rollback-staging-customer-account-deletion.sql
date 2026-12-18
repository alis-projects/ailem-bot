-- Disable account deletion before removing the RPC and the checkout trigger.
BEGIN;

DROP TRIGGER IF EXISTS orders_lock_customer ON public.orders;
DROP FUNCTION IF EXISTS public.lock_order_customer();
DROP FUNCTION IF EXISTS public.delete_staging_customer_account(uuid);

NOTIFY pgrst, 'reload schema';
COMMIT;
