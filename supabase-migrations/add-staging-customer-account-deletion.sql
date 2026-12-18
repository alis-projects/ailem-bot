-- Local staging only. Depends on the mobile sessions and notification inbox.
BEGIN;

-- Serialize signed-in online checkout with deletion, including keyless requests.
-- Guest IDs are prefixed. POS orders have a cashier.
CREATE OR REPLACE FUNCTION public.lock_order_customer()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
BEGIN
  IF NEW.cashier_id IS NULL AND
     NEW.user_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    -- Lock by the customer row only: deletion needs the row to exist, and the
    -- order's optional user_telegram_id is a notification hint, not an identity.
    PERFORM 1 FROM public.users
    WHERE id = NEW.user_id::uuid
    FOR KEY SHARE;
    IF NOT FOUND THEN
      RAISE foreign_key_violation USING MESSAGE = 'order_customer_missing';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.lock_order_customer() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lock_order_customer() TO service_role;
DROP TRIGGER IF EXISTS orders_lock_customer ON public.orders;
CREATE TRIGGER orders_lock_customer BEFORE INSERT ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.lock_order_customer();

CREATE OR REPLACE FUNCTION public.delete_staging_customer_account(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
DECLARE
  customer public.users%ROWTYPE;
  photo_paths text[];
BEGIN
  SELECT * INTO customer FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;
  IF (customer.telegram_id IS NULL AND to_jsonb(customer)->>'google_subject' IS NULL)
     OR COALESCE(customer.role, 'customer') <> 'customer'
     OR EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = p_user_id)
     OR EXISTS (SELECT 1 FROM public.orders WHERE cashier_id = p_user_id) THEN
    RETURN jsonb_build_object('result', 'unavailable');
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.orders
    WHERE user_id = p_user_id::text
      AND (status NOT IN ('delivered', 'completed', 'refunded', 'rejected', 'cancelled', 'failed')
           OR bonus_reservation = 'held' OR stock_reservation = 'held')
  ) THEN
    RETURN jsonb_build_object('result', 'active_orders');
  END IF;
  IF EXISTS (SELECT 1 FROM public.bonus_debts WHERE user_id = p_user_id AND remaining > 0) THEN
    RETURN jsonb_build_object('result', 'bonus_debt');
  END IF;

  -- Keep order and financial identifiers for accounting and refunds. Erase
  -- customer contact, the address, and old guest-access and retry tokens.
  UPDATE public.orders
  SET user_telegram_id = NULL,
      user_name = 'O‘chirilgan hisob',
      user_phone = '',
      delivery_info = jsonb_strip_nulls(jsonb_build_object(
        'type', delivery_info->'type',
        'courier', delivery_info->'courier',
        'payme_order_id', delivery_info->'payme_order_id'
      )),
      payment_screenshot = NULL,
      status_token_hash = NULL,
      checkout_attempt_key_hash = NULL,
      checkout_request_hash = NULL
  WHERE user_id = p_user_id::text;

  -- Legacy referral rows are cascaded with the user. Keep the order and the
  -- recorded commission, including on orders made by another customer.
  UPDATE public.orders SET referral_id = NULL
  WHERE referral_id IN (
    SELECT id FROM public.referrals WHERE referrer_id = p_user_id OR referred_id = p_user_id
  );
  UPDATE public.users SET referred_by = NULL WHERE referred_by = customer.referral_code;

  DELETE FROM public.support_messages AS message
  USING public.customer_support_threads AS thread
  WHERE thread.user_id = p_user_id AND thread.session_id::text = message.session_id;

  DELETE FROM public.reviews WHERE user_id = p_user_id;
  WITH removed AS (
    DELETE FROM public.review_photos WHERE user_id = p_user_id RETURNING object_path
  )
  SELECT array_agg(object_path) INTO photo_paths FROM removed;

  UPDATE public.customer_mobile_sessions SET revoked_at = COALESCE(revoked_at, now())
  WHERE user_id = p_user_id;
  -- Cascades remove addresses (if installed), subscriptions, push registrations,
  -- preferences and support-thread links. Mobile proof hashes expire normally.
  DELETE FROM public.users WHERE id = p_user_id;

  RETURN jsonb_build_object('result', 'deleted', 'photo_paths', COALESCE(photo_paths, '{}'::text[]));
END;
$$;

REVOKE ALL ON FUNCTION public.delete_staging_customer_account(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_staging_customer_account(uuid) TO service_role;
NOTIFY pgrst, 'reload schema';

COMMIT;
