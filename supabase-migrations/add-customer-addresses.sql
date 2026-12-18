-- Apply before enabling the saved-address API. Customers access this table
-- through their verified Ailem session, with ownership scoped by the API.
BEGIN;

CREATE TABLE IF NOT EXISTS public.customer_addresses (
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  label text NOT NULL CHECK (label = btrim(label) AND char_length(label) BETWEEN 1 AND 60),
  address text NOT NULL CHECK (address = btrim(address) AND char_length(address) BETWEEN 1 AND 500),
  district text CHECK (district = btrim(district) AND char_length(district) BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id)
);

ALTER TABLE public.customer_addresses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.customer_addresses FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.customer_addresses TO service_role;

CREATE OR REPLACE FUNCTION public.limit_customer_addresses()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
BEGIN
  -- Serialize attempts for one customer, including attempts using different IDs.
  PERFORM 1 FROM public.users WHERE id = NEW.user_id FOR NO KEY UPDATE;
  IF EXISTS (
    SELECT 1 FROM public.customer_addresses WHERE user_id = NEW.user_id AND id = NEW.id
  ) THEN
    RETURN NEW; -- Allow the API's ON CONFLICT replay even at the limit.
  END IF;
  IF (SELECT count(*) FROM public.customer_addresses WHERE user_id = NEW.user_id) >= 20 THEN
    RAISE check_violation USING MESSAGE = 'customer_address_limit';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.limit_customer_addresses() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.limit_customer_addresses() TO service_role;
DROP TRIGGER IF EXISTS customer_addresses_limit ON public.customer_addresses;
CREATE TRIGGER customer_addresses_limit BEFORE INSERT ON public.customer_addresses
  FOR EACH ROW EXECUTE FUNCTION public.limit_customer_addresses();

NOTIFY pgrst, 'reload schema';
COMMIT;
