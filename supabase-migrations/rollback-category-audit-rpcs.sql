-- Restore the legacy app's category writes before returning to its image.
-- Existing audit entries and the new RPCs remain available. The earlier
-- category RLS policies still make direct writes admin-only.
BEGIN;

GRANT INSERT, UPDATE, DELETE ON public.categories TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_category(uuid, uuid, text, text, text), public.reorder_categories(uuid[]),
  category_internal.category_claim_write(uuid), category_internal.category_finish_write(uuid, uuid)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
