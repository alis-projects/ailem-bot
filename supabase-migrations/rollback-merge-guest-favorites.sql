-- Roll back the app first. Favorites already merged remain saved.
BEGIN;
DROP FUNCTION IF EXISTS public.merge_customer_guest_favorites(uuid, text[]);
COMMIT;
