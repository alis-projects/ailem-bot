-- Disable the referral summary endpoint before running.
BEGIN;

DROP FUNCTION IF EXISTS public.read_customer_referral_bonus_total(uuid);
DROP INDEX IF EXISTS public.orders_referral_awards_idx;

NOTIFY pgrst, 'reload schema';
COMMIT;
