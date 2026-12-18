-- Disable the inbox first and roll back push and account deletion before running.
BEGIN;

DROP FUNCTION IF EXISTS public.publish_customer_announcement(uuid, text, uuid, text, text, uuid, text);
DROP FUNCTION IF EXISTS public.read_customer_notification_inbox(uuid);

-- Keep read marks, preferences, support-thread links, announcements and audit history.
REVOKE ALL ON public.customer_inbox_reads, public.customer_inbox_preferences,
  public.customer_support_threads, public.customer_announcements FROM service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
