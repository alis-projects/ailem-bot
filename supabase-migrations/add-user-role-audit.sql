-- ============================================================================
-- Role change in «Foydalanuvchilar»: role and «Audit tarixi» entry together
-- Foydalanuvchilar audit 2026-11-28, item 8
--
-- BEFORE: the admin panel updated users.role directly (authenticated has
-- UPDATE(role), policy users_update_admin) and then wrote audit_logs from the
-- browser in a separate request. If that request failed, the role stayed
-- changed with no entry; any role string was accepted.
--
-- AFTER:
--   * users_role_valid: role is NULL, 'customer' or 'cashier'
--   * every role change — from any role, also service_role / SQL editor —
--     writes its audit_logs row in the SAME transaction (trigger
--     users_role_audit). If the row cannot be written, the update fails and
--     the role stays as it was.
--   * the author of the entry comes from the verified session:
--     audit_logs_stamp sets admin_id / admin_email from auth.uid(); without a
--     session the entry says 'server' (service role) or 'database'
--   * admins change roles only through admin_set_user_role(user, role):
--     is_admin() check, only allowed roles
--   * the direct UPDATE(role) right and the users_update_admin policy are
--     removed: the panel cannot change a role around the function
--   * the cashier interface is NOT enabled by this migration
--
-- Idempotent. Run BEFORE the app release that calls admin_set_user_role (the
-- old panel's direct update is refused afterwards — the role stays, an error
-- is shown — until the new app is live).
-- ============================================================================

BEGIN;

-- 0. Preflight
DO $$
BEGIN
  IF to_regprocedure('public.is_admin()') IS NULL THEN
    RAISE EXCEPTION 'add-user-role-audit: public.is_admin() is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_logs_stamp' AND tgrelid = 'public.audit_logs'::regclass) THEN
    RAISE EXCEPTION 'add-user-role-audit: audit_logs_stamp trigger is missing (author would not be stamped)';
  END IF;
  IF EXISTS (SELECT 1 FROM public.users WHERE role IS NOT NULL AND role NOT IN ('customer', 'cashier')) THEN
    RAISE EXCEPTION 'add-user-role-audit: users with a role other than customer / cashier exist — check them first';
  END IF;
END $$;

-- 1. Allowed roles
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_role_valid;
ALTER TABLE public.users ADD CONSTRAINT users_role_valid CHECK (role IS NULL OR role IN ('customer', 'cashier'));

-- 2. Every role change writes its audit entry in the same transaction
CREATE OR REPLACE FUNCTION public.users_role_audit()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_via text := COALESCE(NULLIF(current_setting('ailem.role_change_via', true), ''), 'direct');
BEGIN
  -- admin_id / admin_email / created_at: audit_logs_stamp from the session
  -- (auth.uid()); without a session the values below stay
  INSERT INTO public.audit_logs (action, entity_type, entity_id, admin_email, old_data, new_data, metadata)
  VALUES ('user.update', 'user', NEW.id::text,
          CASE WHEN COALESCE(auth.role(), '') = 'service_role' THEN 'server' ELSE 'database' END,
          jsonb_build_object('role', COALESCE(OLD.role, 'customer'))::text,
          jsonb_build_object('role', COALESCE(NEW.role, 'customer'))::text,
          jsonb_build_object('userName', NEW.name, 'via', v_via)::text);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.users_role_audit() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS users_role_audit ON public.users;
CREATE TRIGGER users_role_audit
  AFTER UPDATE OF role ON public.users
  FOR EACH ROW
  WHEN (OLD.role IS DISTINCT FROM NEW.role)
  EXECUTE FUNCTION public.users_role_audit();

-- 3. The admin's way to change a role
CREATE OR REPLACE FUNCTION public.admin_set_user_role(p_user_id uuid, p_role text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_old text;
BEGIN
  IF NOT public.is_admin() THEN
    RETURN jsonb_build_object('result', 'forbidden');
  END IF;
  IF p_role IS NULL OR p_role NOT IN ('customer', 'cashier') THEN
    RETURN jsonb_build_object('result', 'invalid_role');
  END IF;
  SELECT COALESCE(role, 'customer') INTO v_old FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;
  IF v_old = p_role THEN
    RETURN jsonb_build_object('result', 'unchanged', 'old', v_old, 'new', p_role);
  END IF;
  PERFORM set_config('ailem.role_change_via', 'admin_set_user_role', true);
  -- the trigger writes the audit entry; if that fails, this whole call fails
  UPDATE public.users SET role = p_role WHERE id = p_user_id;
  PERFORM set_config('ailem.role_change_via', '', true);
  RETURN jsonb_build_object('result', 'ok', 'old', v_old, 'new', p_role);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_set_user_role(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_user_role(uuid, text) TO authenticated;

-- 4. No direct role change from the panel
DROP POLICY IF EXISTS users_update_admin ON public.users;
REVOKE UPDATE ON public.users FROM authenticated;
REVOKE UPDATE (role) ON public.users FROM authenticated;

COMMIT;

-- POST-CHECK (read-only, expected values in comments):
-- select has_column_privilege('authenticated', 'public.users', 'role', 'UPDATE');                  -- false
-- select count(*) from pg_policies where tablename = 'users' and cmd = 'UPDATE';                     -- 0
-- select tgname, tgenabled from pg_trigger where tgname = 'users_role_audit';                         -- O
-- select pg_get_constraintdef(oid) from pg_constraint where conname = 'users_role_valid';             -- CHECK (role IS NULL OR role IN (...))
-- select has_function_privilege('anon', 'public.admin_set_user_role(uuid,text)', 'EXECUTE');          -- false
-- select role, count(*) from public.users group by 1;                                                  -- unchanged
