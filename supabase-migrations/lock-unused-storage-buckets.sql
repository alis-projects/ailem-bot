-- lock-unused-storage-buckets.sql — admin launch review 2026-11-30
--
-- Production snapshot (2026-11-30, read-only) had three PUBLIC buckets the
-- code never uses: `banners`, `payment-screenshots`, `products` — all with
-- 0 files and no size / type limit. The app stores every admin image in
-- `product-images` (folders products / banners / categories / a-plus) and
-- review photos in the private `review-photos` (server only).
-- A public bucket is readable by anyone; if a future feature (e.g. manual
-- payment receipts) started writing there, the files would be public.
--
-- This makes the three buckets private and limits them to small images.
-- No policy allows browser writes to them (only product-images has policies),
-- so after this nothing but the service role can read or write them.
-- STOPS (changes nothing) if any of them contains a file, so no existing
-- public link can break. Buckets and objects are never deleted.
-- Safe to run twice. Run in the Supabase SQL Editor.
--
-- Run together with restrict-product-images-bucket.sql (already in the repo,
-- not yet applied in production): server-side limit for product-images
-- = the app's own upload check (10 MB, jpeg/png/gif/webp/avif/svg/heic).
--
-- Before (read-only):
--   select id, public, file_size_limit, allowed_mime_types from storage.buckets order by id;
--   select bucket_id, count(*) from storage.objects where bucket_id in ('banners','payment-screenshots','products') group by 1;  -- expect no rows
-- Rollback: UPDATE storage.buckets SET public = true WHERE id IN (...) — only
-- if a real feature needs it (prefer a private bucket + signed URLs).

BEGIN;

DO $$
DECLARE n bigint;
BEGIN
  SELECT count(*) INTO n FROM storage.objects WHERE bucket_id IN ('banners', 'payment-screenshots', 'products');
  IF n > 0 THEN
    RAISE EXCEPTION 'lock-unused-storage-buckets: % file(s) in banners / payment-screenshots / products — check their use before making them private', n;
  END IF;
END $$;

UPDATE storage.buckets
SET public = false,
    file_size_limit = 5242880,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']
WHERE id IN ('banners', 'payment-screenshots', 'products');

COMMIT;

-- After (read-only):
--   select id, public, file_size_limit from storage.buckets where id in ('banners','payment-screenshots','products');  -- public = false
