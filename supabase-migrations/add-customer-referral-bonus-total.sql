-- Read-only summary for the authenticated customer API.
BEGIN;

CREATE INDEX IF NOT EXISTS orders_referral_awards_idx
  ON public.orders (referrer_user_id)
  INCLUDE (referral_commission)
  WHERE referral_commission > 0 AND fulfilled_at IS NOT NULL
    AND refunded_at IS NULL AND status IS DISTINCT FROM 'refunded';

-- The recorded order award includes commission credited toward bonus debt.
-- A completed refund reverses that entire award even if some becomes debt.
CREATE OR REPLACE FUNCTION public.read_customer_referral_bonus_total(p_user_id uuid)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
  SELECT COALESCE(sum(referral_commission), 0)
  FROM public.orders
  WHERE referrer_user_id = p_user_id AND referral_commission > 0
    AND fulfilled_at IS NOT NULL AND refunded_at IS NULL
    AND status IS DISTINCT FROM 'refunded';
$$;

REVOKE ALL ON FUNCTION public.read_customer_referral_bonus_total(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_customer_referral_bonus_total(uuid) TO service_role;
NOTIFY pgrst, 'reload schema';

COMMIT;
