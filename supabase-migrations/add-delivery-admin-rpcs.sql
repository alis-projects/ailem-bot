-- add-delivery-admin-rpcs.sql — admin launch review 2026-11-30
--
-- «Yetkazib berish narxlari» / «Olib ketish punktlari» could not be saved:
-- secure-reviews-delivery.sql (PR #31) left the browser only SELECT on
-- shipping_rates / pickup_points, and the panel never reached
-- /api/admin/* (isAdminMode() looks for ?admin=true, which middleware strips).
-- Every create / edit / toggle / delete returned 403.
--
-- Now the admin panel calls these SECURITY DEFINER functions (admin session
-- checked with is_admin()). Each one validates, writes and adds the
-- «Audit tarixi» row in ONE transaction: if the journal row fails, nothing
-- is saved. Direct table writes stay revoked.
--   admin_save_shipping_rate(p_id uuid, p_data jsonb)   create (p_id NULL) / edit
--   admin_delete_shipping_rate(p_id uuid)
--   admin_save_pickup_point(p_id integer, p_data jsonb) create / edit / active on-off
--   admin_delete_pickup_point(p_id integer)
-- Results: {result: ok | forbidden | not_found | invalid | duplicate, ...}
--
-- Also: shipping prices can no longer be negative (CHECK); a negative first_kg
-- lowered a prepaid order's total. An explicit 0 is a valid (free) price.
--
-- Before running (read-only):  select count(*) from shipping_rates where first_kg < 0 or additional_kg < 0;  -- must be 0
-- Safe to run twice. Run in the Supabase SQL Editor.
-- Rollback (app rolled back first): DROP FUNCTION the four functions; the
-- CHECK constraints can stay. Never GRANT INSERT/UPDATE/DELETE on these
-- tables to authenticated again — writes would skip the journal.

BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.is_admin()') IS NULL THEN
    RAISE EXCEPTION 'add-delivery-admin-rpcs: public.is_admin() is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_logs_stamp' AND tgrelid = 'public.audit_logs'::regclass) THEN
    RAISE EXCEPTION 'add-delivery-admin-rpcs: audit_logs_stamp trigger is missing (run secure-audit-logs.sql)';
  END IF;
END $$;

ALTER TABLE public.shipping_rates DROP CONSTRAINT IF EXISTS shipping_rates_prices_non_negative;
ALTER TABLE public.shipping_rates ADD CONSTRAINT shipping_rates_prices_non_negative
  CHECK (first_kg >= 0 AND additional_kg >= 0);

-- integer from JSON (number or digits-only string); NULL otherwise
CREATE OR REPLACE FUNCTION public.delivery_json_int(v jsonb)
RETURNS bigint LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
  SELECT CASE
    WHEN jsonb_typeof(v) = 'number' AND (v::text)::numeric = trunc((v::text)::numeric) AND abs((v::text)::numeric) < 1e12 THEN (v::text)::bigint
    WHEN jsonb_typeof(v) = 'string' AND btrim(v #>> '{}') ~ '^-?[0-9]{1,12}$' THEN btrim(v #>> '{}')::bigint
  END
$$;
REVOKE ALL ON FUNCTION public.delivery_json_int(jsonb) FROM PUBLIC, anon;

-- Same rule as checkout (src/utils/deliveryCharge.js findPickupPointRate):
-- a rate of that courier whose region equals the point's region (trimmed), or
-- the only one that equals it ignoring case.
CREATE OR REPLACE FUNCTION public.delivery_has_rate(p_courier text, p_state text)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'public', 'pg_temp' AS $$
  SELECT btrim(COALESCE(p_state, '')) <> '' AND (
    EXISTS (SELECT 1 FROM public.shipping_rates r WHERE r.courier = p_courier AND btrim(r.state) = btrim(p_state))
    OR (SELECT count(*) FROM public.shipping_rates r WHERE r.courier = p_courier AND lower(btrim(r.state)) = lower(btrim(p_state))) = 1)
$$;
REVOKE ALL ON FUNCTION public.delivery_has_rate(text, text) FROM PUBLIC, anon;

-- ------------------------------------------------------------ shipping rates
CREATE OR REPLACE FUNCTION public.admin_save_shipping_rate(p_id uuid, p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE
  old public.shipping_rates%ROWTYPE;
  new_row public.shipping_rates%ROWTYPE;
  v_courier text;
  v_state text;
  v_first bigint;
  v_add bigint;
  v_type text;
  v_errors text[] := ARRAY[]::text[];
BEGIN
  IF NOT public.is_admin() THEN
    RETURN jsonb_build_object('result', 'forbidden');
  END IF;
  IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' THEN
    RETURN jsonb_build_object('result', 'invalid', 'errors', jsonb_build_array('data'));
  END IF;
  IF p_id IS NOT NULL THEN
    SELECT * INTO old FROM public.shipping_rates WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('result', 'not_found');
    END IF;
  END IF;

  v_courier := btrim(COALESCE(CASE WHEN p_data ? 'courier' THEN p_data ->> 'courier' END, old.courier, ''));
  v_state := btrim(COALESCE(CASE WHEN p_data ? 'state' THEN p_data ->> 'state' END, old.state, ''));
  v_first := CASE WHEN p_data ? 'firstKg' THEN public.delivery_json_int(p_data -> 'firstKg') ELSE old.first_kg END;
  v_add := CASE WHEN p_data ? 'additionalKg' THEN public.delivery_json_int(p_data -> 'additionalKg')
                WHEN p_id IS NULL THEN 0 ELSE old.additional_kg END;
  v_type := COALESCE(CASE WHEN p_data ? 'paymentType' THEN p_data ->> 'paymentType' END, old.payment_type, 'prepaid');

  IF v_courier = '' THEN v_errors := array_append(v_errors, 'courier'); END IF;
  IF v_state = '' THEN v_errors := array_append(v_errors, 'state'); END IF;
  IF v_first IS NULL OR v_first < 0 OR v_first > 100000000 THEN v_errors := array_append(v_errors, 'firstKg'); END IF;
  IF v_add IS NULL OR v_add < 0 OR v_add > 100000000 THEN v_errors := array_append(v_errors, 'additionalKg'); END IF;
  IF v_type NOT IN ('prepaid', 'postpaid') THEN v_errors := array_append(v_errors, 'paymentType'); END IF;
  IF cardinality(v_errors) > 0 THEN
    RETURN jsonb_build_object('result', 'invalid', 'errors', to_jsonb(v_errors));
  END IF;
  IF EXISTS (SELECT 1 FROM public.shipping_rates WHERE courier = v_courier AND state = v_state AND id IS DISTINCT FROM p_id) THEN
    RETURN jsonb_build_object('result', 'duplicate', 'courier', v_courier, 'state', v_state);
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.shipping_rates (courier, state, first_kg, additional_kg, payment_type)
    VALUES (v_courier, v_state, v_first, v_add, v_type) RETURNING * INTO new_row;
  ELSE
    UPDATE public.shipping_rates
    SET courier = v_courier, state = v_state, first_kg = v_first, additional_kg = v_add, payment_type = v_type, updated_at = now()
    WHERE id = p_id RETURNING * INTO new_row;
    IF to_jsonb(new_row) - 'updated_at' = to_jsonb(old) - 'updated_at' THEN
      RETURN jsonb_build_object('result', 'ok', 'unchanged', true, 'rate', to_jsonb(new_row));
    END IF;
  END IF;

  -- admin_id / admin_email / created_at are stamped by audit_logs_stamp
  INSERT INTO public.audit_logs (action, entity_type, entity_id, old_data, new_data, metadata)
  VALUES (CASE WHEN p_id IS NULL THEN 'shipping_rate.create' ELSE 'shipping_rate.update' END,
    'shipping_rate', new_row.id::text,
    CASE WHEN p_id IS NULL THEN NULL ELSE (to_jsonb(old) - 'created_at' - 'updated_at')::text END,
    (to_jsonb(new_row) - 'created_at' - 'updated_at')::text,
    jsonb_build_object('result', 'ok', 'via', 'admin_save_shipping_rate', 'name', v_courier || ' — ' || v_state)::text);
  RETURN jsonb_build_object('result', 'ok', 'rate', to_jsonb(new_row));
END;
$$;
REVOKE ALL ON FUNCTION public.admin_save_shipping_rate(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_save_shipping_rate(uuid, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_delete_shipping_rate(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE
  old public.shipping_rates%ROWTYPE;
  v_points integer;
BEGIN
  IF NOT public.is_admin() THEN
    RETURN jsonb_build_object('result', 'forbidden');
  END IF;
  SELECT * INTO old FROM public.shipping_rates WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;
  DELETE FROM public.shipping_rates WHERE id = p_id;
  -- active pickup points of this courier left without a price (checkout
  -- refuses orders to them until a rate is added)
  SELECT count(*) INTO v_points FROM public.pickup_points
  WHERE COALESCE(active, true) AND courier_service = old.courier
    AND lower(btrim(state)) = lower(btrim(old.state))
    AND NOT public.delivery_has_rate(courier_service, state);
  INSERT INTO public.audit_logs (action, entity_type, entity_id, old_data, new_data, metadata)
  VALUES ('shipping_rate.delete', 'shipping_rate', old.id::text, (to_jsonb(old) - 'created_at' - 'updated_at')::text, NULL,
    jsonb_build_object('result', 'deleted', 'via', 'admin_delete_shipping_rate', 'name', old.courier || ' — ' || old.state,
      'pointsWithoutRate', v_points)::text);
  RETURN jsonb_build_object('result', 'ok', 'pointsWithoutRate', v_points);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_delete_shipping_rate(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_shipping_rate(uuid) TO authenticated;

-- ------------------------------------------------------------- pickup points
-- an earlier draft of this file used uuid ids (local stand only); never in production
DROP FUNCTION IF EXISTS public.admin_save_pickup_point(uuid, jsonb);
DROP FUNCTION IF EXISTS public.admin_delete_pickup_point(uuid);

-- Production table (2026-12-06): id integer, courier_service / city / address /
-- display_order NOT NULL, state / working_hours / phone / active nullable,
-- created_at; no name / is_active / updated_at columns.
CREATE OR REPLACE FUNCTION public.admin_save_pickup_point(p_id integer, p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE
  old public.pickup_points%ROWTYPE;
  new_row public.pickup_points%ROWTYPE;
  v jsonb;
  v_errors text[] := ARRAY[]::text[];
  v_order integer;
  t text := NULL;
  f text;
BEGIN
  IF NOT public.is_admin() THEN
    RETURN jsonb_build_object('result', 'forbidden');
  END IF;
  IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' THEN
    RETURN jsonb_build_object('result', 'invalid', 'errors', jsonb_build_array('data'));
  END IF;
  IF p_id IS NOT NULL THEN
    SELECT * INTO old FROM public.pickup_points WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('result', 'not_found');
    END IF;
  END IF;
  IF p_data ? 'active' AND jsonb_typeof(p_data -> 'active') <> 'boolean' THEN
    v_errors := array_append(v_errors, 'active');
  END IF;
  -- text fields: given value (trimmed) or the stored one
  v := jsonb_build_object(
    'courier_service', btrim(COALESCE(CASE WHEN p_data ? 'courierService' THEN p_data ->> 'courierService' END, old.courier_service, '')),
    'state', btrim(COALESCE(CASE WHEN p_data ? 'state' THEN p_data ->> 'state' END, old.state, '')),
    'city', btrim(COALESCE(CASE WHEN p_data ? 'city' THEN p_data ->> 'city' END, old.city, '')),
    'address', btrim(COALESCE(CASE WHEN p_data ? 'address' THEN p_data ->> 'address' END, old.address, '')),
    'working_hours', NULLIF(btrim(COALESCE(CASE WHEN p_data ? 'workingHours' THEN p_data ->> 'workingHours' END, old.working_hours, '')), ''),
    'phone', NULLIF(btrim(COALESCE(CASE WHEN p_data ? 'phone' THEN p_data ->> 'phone' END, old.phone, '')), ''));
  FOREACH f IN ARRAY ARRAY['courier_service', 'state', 'city', 'address'] LOOP
    IF COALESCE(v ->> f, '') = '' THEN v_errors := array_append(v_errors, f); END IF;
    IF length(COALESCE(v ->> f, '')) > 500 THEN v_errors := array_append(v_errors, f); END IF;
  END LOOP;
  IF cardinality(v_errors) > 0 THEN
    RETURN jsonb_build_object('result', 'invalid', 'errors', to_jsonb(v_errors));
  END IF;

  IF p_id IS NULL THEN
    SELECT COALESCE(max(display_order), 0) + 1 INTO v_order FROM public.pickup_points;
    INSERT INTO public.pickup_points (courier_service, state, city, address, working_hours, phone, active, display_order)
    VALUES (v ->> 'courier_service', v ->> 'state', v ->> 'city', v ->> 'address', v ->> 'working_hours', v ->> 'phone',
            COALESCE((p_data ->> 'active')::boolean, true), v_order)
    RETURNING * INTO new_row;
  ELSE
    UPDATE public.pickup_points
    SET courier_service = v ->> 'courier_service', state = v ->> 'state', city = v ->> 'city',
        address = v ->> 'address', working_hours = v ->> 'working_hours', phone = v ->> 'phone',
        active = CASE WHEN p_data ? 'active' THEN (p_data ->> 'active')::boolean ELSE active END
    WHERE id = p_id RETURNING * INTO new_row;
    IF to_jsonb(new_row) = to_jsonb(old) THEN
      RETURN jsonb_build_object('result', 'ok', 'unchanged', true, 'point', to_jsonb(new_row),
        'hasRate', public.delivery_has_rate(new_row.courier_service, new_row.state));
    END IF;
    IF (to_jsonb(new_row) - 'active') = (to_jsonb(old) - 'active') THEN
      t := CASE WHEN new_row.active IS DISTINCT FROM false THEN 'pickup_point.activate' ELSE 'pickup_point.deactivate' END;
    END IF;
  END IF;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, old_data, new_data, metadata)
  VALUES (COALESCE(t, CASE WHEN p_id IS NULL THEN 'pickup_point.create' ELSE 'pickup_point.update' END),
    'pickup_point', new_row.id::text,
    CASE WHEN p_id IS NULL THEN NULL ELSE (to_jsonb(old) - 'created_at')::text END,
    (to_jsonb(new_row) - 'created_at')::text,
    jsonb_build_object('result', 'ok', 'via', 'admin_save_pickup_point',
      'name', new_row.courier_service || ' — ' || new_row.city || ', ' || new_row.address,
      'hasRate', public.delivery_has_rate(new_row.courier_service, new_row.state))::text);
  RETURN jsonb_build_object('result', 'ok', 'point', to_jsonb(new_row),
    'hasRate', public.delivery_has_rate(new_row.courier_service, new_row.state));
END;
$$;
REVOKE ALL ON FUNCTION public.admin_save_pickup_point(integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_save_pickup_point(integer, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_delete_pickup_point(p_id integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE
  old public.pickup_points%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RETURN jsonb_build_object('result', 'forbidden');
  END IF;
  SELECT * INTO old FROM public.pickup_points WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;
  -- existing orders keep their own copy of the point (delivery_info)
  DELETE FROM public.pickup_points WHERE id = p_id;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, old_data, new_data, metadata)
  VALUES ('pickup_point.delete', 'pickup_point', old.id::text, (to_jsonb(old) - 'created_at')::text, NULL,
    jsonb_build_object('result', 'deleted', 'via', 'admin_delete_pickup_point',
      'name', old.courier_service || ' — ' || old.city || ', ' || old.address)::text);
  RETURN jsonb_build_object('result', 'ok');
END;
$$;
REVOKE ALL ON FUNCTION public.admin_delete_pickup_point(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_pickup_point(integer) TO authenticated;

-- direct writes stay closed (as secure-reviews-delivery.sql left them)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.shipping_rates, public.pickup_points FROM anon, authenticated;

COMMIT;
