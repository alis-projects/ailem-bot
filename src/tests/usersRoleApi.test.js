// usersAPI.updateRole goes through admin_set_user_role and maps its answers.
import { beforeEach, describe, expect, test, vi } from 'vitest';
const m = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock('../lib/supabase', () => ({ supabase: { rpc: m.rpc, from: m.from } }));
import { usersAPI } from '../services/api';

beforeEach(() => { m.rpc.mockReset(); m.from.mockReset(); });

describe('usersAPI.updateRole', () => {
  test('calls the server function, never a direct table update', async () => {
    m.rpc.mockResolvedValue({ data: { result: 'ok', old: 'customer', new: 'cashier' }, error: null });
    await expect(usersAPI.updateRole('u1', 'cashier')).resolves.toEqual({ role: 'cashier', previous: 'customer', changed: true });
    expect(m.rpc).toHaveBeenCalledWith('admin_set_user_role', { p_user_id: 'u1', p_role: 'cashier' });
    expect(m.from).not.toHaveBeenCalled();
  });
  test('unchanged is not an error', async () => {
    m.rpc.mockResolvedValue({ data: { result: 'unchanged', old: 'customer', new: 'customer' }, error: null });
    await expect(usersAPI.updateRole('u1', 'customer')).resolves.toMatchObject({ changed: false });
  });
  test.each(['forbidden', 'invalid_role', 'not_found'])('refusal %s throws with its code', async (code) => {
    m.rpc.mockResolvedValue({ data: { result: code }, error: null });
    await expect(usersAPI.updateRole('u1', 'admin')).rejects.toMatchObject({ code });
  });
  test('a database error (e.g. the audit entry could not be written) throws server_error', async () => {
    m.rpc.mockResolvedValue({ data: null, error: { message: 'audit insert failed', code: 'P0001' } });
    await expect(usersAPI.updateRole('u1', 'cashier')).rejects.toMatchObject({ code: 'server_error' });
  });
});
