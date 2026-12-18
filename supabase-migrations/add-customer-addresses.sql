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

COMMIT;
