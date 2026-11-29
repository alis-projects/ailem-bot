-- «Sharhlar» audit 2026-11-29, item 7: approving and deleting a review is
-- written to «Audit tarixi» in the SAME transaction as the change itself.
--
--   admin_approve_review(p_review_id uuid) → jsonb { result }
--   admin_delete_review(p_review_id uuid)  → jsonb { result }
--     result: 'ok' | 'already_approved' (approve only) | 'not_found' | 'forbidden'
--
-- * Admin check: public.is_admin() (JWT session + admin_users). Who and when
--   are stamped by the audit_logs_stamp trigger from auth.uid() / now() —
--   never from the client.
-- * Exactly one audit row per real change: approving an approved review or
--   deleting a review that is gone returns a result and writes nothing.
-- * If the audit insert fails, the function raises and the review change is
--   rolled back with it.
-- * Admins can no longer UPDATE / DELETE reviews directly through the API, so
--   moderation cannot skip the journal. Customers never could (reviews are
--   created by the server, /api/reviews, with the service role).
--
-- Idempotent. Release order: run this migration, then deploy the app that
-- calls the functions (the old app's direct update / delete is refused after
-- step 3 — moderation errors until the new app is live).
-- Rollback of the APP only (old image): moderation buttons show an error;
-- if moderation is needed before re-release, run the ROLLBACK block at the end.

BEGIN;

-- 0. preflight
DO $$
BEGIN
  IF to_regprocedure('public.is_admin()') IS NULL THEN
    RAISE EXCEPTION 'add-review-moderation-audit: public.is_admin() is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_logs_stamp' AND tgrelid = 'public.audit_logs'::regclass) THEN
    RAISE EXCEPTION 'add-review-moderation-audit: audit_logs_stamp trigger is missing (run secure-audit-logs.sql)';
  END IF;
END $$;

-- 1. approve
CREATE OR REPLACE FUNCTION public.admin_approve_review(p_review_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  r public.reviews%ROWTYPE;
  v_product text;
BEGIN
  IF NOT public.is_admin() THEN
    RETURN jsonb_build_object('result', 'forbidden');
  END IF;
  SELECT * INTO r FROM public.reviews WHERE id = p_review_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;
  IF r.approved IS TRUE THEN
    RETURN jsonb_build_object('result', 'already_approved');
  END IF;
  UPDATE public.reviews SET approved = true WHERE id = p_review_id;
  SELECT p.name INTO v_product FROM public.products p WHERE p.id = r.product_id;
  -- admin_id / admin_email / created_at are stamped by audit_logs_stamp
  INSERT INTO public.audit_logs (action, entity_type, entity_id, old_data, new_data, metadata)
  VALUES ('review.approve', 'review', r.id::text,
    jsonb_build_object('approved', COALESCE(r.approved, false))::text,
    jsonb_build_object('approved', true)::text,
    jsonb_build_object('result', 'approved', 'via', 'admin_approve_review',
      'name', r.user_name, 'productId', r.product_id, 'productName', v_product, 'rating', r.rating)::text);
  RETURN jsonb_build_object('result', 'ok');
END;
$$;
REVOKE ALL ON FUNCTION public.admin_approve_review(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_approve_review(uuid) TO authenticated;

-- 2. delete (the deleted review is kept in old_data)
CREATE OR REPLACE FUNCTION public.admin_delete_review(p_review_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  r public.reviews%ROWTYPE;
  v_product text;
BEGIN
  IF NOT public.is_admin() THEN
    RETURN jsonb_build_object('result', 'forbidden');
  END IF;
  SELECT * INTO r FROM public.reviews WHERE id = p_review_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;
  DELETE FROM public.reviews WHERE id = p_review_id;
  SELECT p.name INTO v_product FROM public.products p WHERE p.id = r.product_id;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, old_data, new_data, metadata)
  VALUES ('review.delete', 'review', r.id::text,
    to_jsonb(r)::text,
    NULL,
    jsonb_build_object('result', 'deleted', 'via', 'admin_delete_review',
      'name', r.user_name, 'productId', r.product_id, 'productName', v_product, 'rating', r.rating,
      'wasApproved', COALESCE(r.approved, false))::text);
  RETURN jsonb_build_object('result', 'ok');
END;
$$;
REVOKE ALL ON FUNCTION public.admin_delete_review(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_review(uuid) TO authenticated;

-- 3. no direct moderation through the API any more
REVOKE UPDATE, DELETE ON public.reviews FROM authenticated;
DROP POLICY IF EXISTS reviews_admin_moderate ON public.reviews;
DROP POLICY IF EXISTS reviews_admin_delete ON public.reviews;

COMMIT;

-- POST-CHECK (read-only):
--   SELECT has_function_privilege('authenticated', 'public.admin_approve_review(uuid)', 'EXECUTE'),
--          has_function_privilege('anon', 'public.admin_approve_review(uuid)', 'EXECUTE'),
--          has_function_privilege('authenticated', 'public.admin_delete_review(uuid)', 'EXECUTE'),
--          has_function_privilege('anon', 'public.admin_delete_review(uuid)', 'EXECUTE');      -- t f t f
--   SELECT has_table_privilege('authenticated', 'public.reviews', 'DELETE'),
--          has_any_column_privilege('authenticated', 'public.reviews', 'UPDATE');                -- f f
--   SELECT policyname, cmd FROM pg_policies WHERE tablename = 'reviews';                       -- reviews_read_approved SELECT
--
-- ROLLBACK (only if the old app must moderate again; admins only, not public):
--   BEGIN;
--   GRANT UPDATE (approved), DELETE ON public.reviews TO authenticated;
--   CREATE POLICY reviews_admin_moderate ON public.reviews FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
--   CREATE POLICY reviews_admin_delete ON public.reviews FOR DELETE TO authenticated USING (public.is_admin());
--   COMMIT;
--   (the two functions can stay)
