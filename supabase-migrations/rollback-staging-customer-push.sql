-- Stop the worker and roll back stock alerts before disabling push.
BEGIN;

DROP TRIGGER IF EXISTS customer_push_on_logout ON public.customer_mobile_sessions;
DROP FUNCTION IF EXISTS public.revoke_customer_push_devices();
DROP FUNCTION IF EXISTS public.save_customer_push_device(uuid, uuid, uuid, text, boolean, boolean, boolean);
DROP FUNCTION IF EXISTS public.claim_customer_push_deliveries();

-- Keep registrations and delivery history for a later re-enable.
REVOKE ALL ON public.customer_push_devices, public.customer_push_deliveries FROM service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
