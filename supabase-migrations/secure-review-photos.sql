-- ============================================================================
-- Review photos: no anonymous writes to product-images; review photos in a
-- private bucket, uploaded only through the server
-- «Sharhlar» audit 2026-11-29, item 1 (P1) and item 4
--
-- BEFORE (production, read-only check 2026-11-29):
--   * bucket product-images is public, no size limit, any file type
--   * policy product_images_insert (PERMISSIVE, role public) checks only
--     bucket_id, anon holds INSERT: anyone with the public key uploads any
--     file (on the stand with production settings: HTML, SVG with a script
--     served as image/svg+xml, 12 MB binary — all 200)
--   * restrict-storage-writes-to-admins.sql closed DELETE / UPDATE only; INSERT
--     stayed open for review photo uploads from the browser
--
-- AFTER:
--   * RESTRICTIVE policy product_images_insert_admins_only: INSERT into
--     product-images requires public.is_admin() (admin uploads of product,
--     category, banner and A+ images keep working; service_role bypasses RLS)
--   * private bucket review-photos (public = false, 5 MB, JPEG / PNG / WebP);
--     no storage policies: only the server (service_role) reads or writes it
--   * table public.review_photos: which customer uploaded which photo for
--     which product, and the review it was attached to. RLS on, no grants to
--     anon / authenticated: only the server reads it
--   * photos are served by /api/review-photos/<id>: everyone after the review
--     is approved, before that only the author (session cookie) and admins
--
-- Existing files in product-images are not touched. Idempotent.
-- Run BEFORE the app release: the old app's browser photo upload is refused
-- from then on (text reviews keep working, the form shows "Rasm yuklanmadi").
-- ============================================================================

BEGIN;

-- 0. Preflight
DO $$
BEGIN
  IF to_regprocedure('public.is_admin()') IS NULL THEN
    RAISE EXCEPTION 'secure-review-photos: public.is_admin() is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'product-images') THEN
    RAISE EXCEPTION 'secure-review-photos: bucket product-images is missing';
  END IF;
  IF to_regclass('public.reviews') IS NULL THEN
    RAISE EXCEPTION 'secure-review-photos: public.reviews is missing';
  END IF;
END $$;

-- 1. product-images: only admins may add objects
DROP POLICY IF EXISTS product_images_insert_admins_only ON storage.objects;
CREATE POLICY product_images_insert_admins_only ON storage.objects
  AS RESTRICTIVE FOR INSERT TO public
  WITH CHECK (bucket_id IS DISTINCT FROM 'product-images' OR public.is_admin());

-- 2. Private bucket for review photos (server only)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('review-photos', 'review-photos', false, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE
  SET public = false, file_size_limit = 5242880, allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];

-- 3. Who uploaded which photo, and where it is attached
CREATE TABLE IF NOT EXISTS public.review_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  product_id uuid NOT NULL,
  review_id uuid REFERENCES public.reviews(id) ON DELETE SET NULL,
  object_path text NOT NULL UNIQUE,
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS review_photos_user_product ON public.review_photos (user_id, product_id) WHERE review_id IS NULL;
CREATE INDEX IF NOT EXISTS review_photos_review ON public.review_photos (review_id);

ALTER TABLE public.review_photos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.review_photos FROM PUBLIC, anon, authenticated;

COMMIT;

-- POST-CHECK (read-only, expected values in comments):
-- select policyname, permissive, cmd from pg_policies where schemaname = 'storage' and tablename = 'objects' and cmd = 'INSERT';
--   -- product_images_insert PERMISSIVE + product_images_insert_admins_only RESTRICTIVE
-- select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'review-photos';
--   -- review-photos | f | 5242880 | {image/jpeg,image/png,image/webp}
-- select has_table_privilege('anon', 'public.review_photos', 'SELECT'), has_table_privilege('authenticated', 'public.review_photos', 'SELECT');  -- f, f
-- select count(*) from storage.objects where bucket_id = 'product-images';   -- unchanged
