-- ============================================================================
-- URGENT: support chat — no direct access to support_messages
-- Foydalanuvchilar audit 2026-11-28 (audit-reports/2026-11-28-users), item 2
--
-- BEFORE (production, read-only check 2026-11-28):
--   * policies "Anyone can read messages" (SELECT true) and "Anyone can insert
--     messages" (INSERT true) for every role; anon and authenticated had every
--     table privilege → anyone with the public anon key read all 51 messages
--     of all 11 dialogs and could insert a message with sender = 'admin' into
--     any dialog
--
-- AFTER:
--   * RLS ON, no policies, no rights for anon / authenticated
--   * only the app server (service_role) reads and writes:
--       /api/support/message   visitor's message; the server sets the dialog
--                              (httpOnly cookie) and sender = 'user'
--       /api/support/messages  visitor: own dialog only; admin: any dialog
--       /api/support/sessions  admin only
--       /api/support/admin-reply, /api/support/webhook  sender = 'admin',
--                              admin session / Telegram secret
--
-- Idempotent. Run AFTER the app release whose support routes use the service
-- role (the old routes use the anon key and would stop working).
-- ============================================================================

BEGIN;

ALTER TABLE public.support_messages ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE p record;
BEGIN
  FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'support_messages' LOOP
    EXECUTE format('DROP POLICY %I ON public.support_messages', p.policyname);
  END LOOP;
END $$;

REVOKE ALL ON public.support_messages FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.support_messages TO service_role;

COMMIT;

-- POST-CHECK (read-only, expected values in comments):
-- select relrowsecurity from pg_class where oid = 'public.support_messages'::regclass;          -- true
-- select count(*) from pg_policies where tablename = 'support_messages';                         -- 0
-- select has_table_privilege('anon', 'public.support_messages', 'SELECT'),
--        has_table_privilege('anon', 'public.support_messages', 'INSERT'),
--        has_table_privilege('authenticated', 'public.support_messages', 'SELECT'),
--        has_table_privilege('authenticated', 'public.support_messages', 'INSERT');              -- all false
-- select count(*), count(distinct session_id) from public.support_messages;                       -- unchanged (51 / 11 on 2026-11-28)
