// «Sharhlar» audit item 7: moderation goes through the audited server
// functions; the panel reacts to their results.
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const m = vi.hoisted(() => ({
  rpc: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  confirmAnswer: true
}));
vi.mock('../lib/supabase', () => ({ supabase: { rpc: m.rpc, from: vi.fn() } }));
vi.mock('../context/ToastContext', () => ({ useToast: () => m.toast }));
vi.mock('../context/ConfirmContext', () => ({ useConfirm: () => async () => m.confirmAnswer }));
vi.mock('../components/admin/shared/ReviewPhotos', () => ({ default: () => null }));

import { reviewsAPI } from '../services/api';
import { AdminContext } from '../context/AdminContext';
import ReviewsSection from '../components/admin/sections/ReviewsSection';
import { auditEntryView } from '../utils/auditDisplay';
import { formatAuditAction } from '../services/auditLog';

beforeEach(() => {
  m.rpc.mockReset();
  Object.values(m.toast).forEach(f => f.mockClear());
  m.confirmAnswer = true;
});

describe('reviewsAPI', () => {
  test('approve / delete call the audited server functions, never the table', async () => {
    m.rpc.mockResolvedValue({ data: { result: 'ok' }, error: null });
    expect(await reviewsAPI.approve('r1')).toBe('ok');
    expect(m.rpc).toHaveBeenLastCalledWith('admin_approve_review', { p_review_id: 'r1' });
    expect(await reviewsAPI.delete('r1')).toBe('ok');
    expect(m.rpc).toHaveBeenLastCalledWith('admin_delete_review', { p_review_id: 'r1' });
  });
  test('a database error is thrown (e.g. the journal insert failed)', async () => {
    m.rpc.mockResolvedValue({ data: null, error: { message: 'audit insert failed' } });
    await expect(reviewsAPI.approve('r1')).rejects.toEqual({ message: 'audit insert failed' });
  });
});

const review = { id: 'r1', userName: 'Stend', rating: 4, comment: 'Yaxshi', approved: false, productName: 'Choyshab' };

function renderSection({ approve = vi.fn(), del = vi.fn() } = {}) {
  render(<AdminContext.Provider value={{ reviews: [review], orders: [], approveReview: approve, deleteReview: del }}><ReviewsSection /></AdminContext.Provider>);
  return { approve, del };
}

describe('«Sharhlar» buttons', () => {
  test('approve ok → success toast', async () => {
    const { approve } = renderSection({ approve: vi.fn(async () => 'ok') });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /tasdiqlash/i })); });
    expect(approve).toHaveBeenCalledWith('r1');
    expect(m.toast.success).toHaveBeenCalledWith('Sharh muvaffaqiyatli tasdiqlandi');
  });
  test('approved meanwhile → info, not a second success', async () => {
    renderSection({ approve: vi.fn(async () => 'already_approved') });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /tasdiqlash/i })); });
    expect(m.toast.info).toHaveBeenCalledWith('Sharh allaqachon tasdiqlangan');
    expect(m.toast.success).not.toHaveBeenCalled();
  });
  test('server failure → error toast', async () => {
    renderSection({ approve: vi.fn(async () => { throw new Error('x'); }) });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /tasdiqlash/i })); });
    expect(m.toast.error).toHaveBeenCalled();
  });
  test('delete cancelled in the dialog → no server call', async () => {
    m.confirmAnswer = false;
    const { del } = renderSection();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /o'chirish/i })); });
    expect(del).not.toHaveBeenCalled();
  });
  test('delete confirmed → server call; already gone → info', async () => {
    const { del } = renderSection({ del: vi.fn(async () => 'not_found') });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /o'chirish/i })); });
    expect(del).toHaveBeenCalledWith('r1');
    expect(m.toast.info).toHaveBeenCalledWith("Sharh allaqachon o'chirilgan");
  });
});

describe('«Audit tarixi» row', () => {
  test('labels and the result are shown', () => {
    expect(formatAuditAction('review.approve')).toBe('Sharh tasdiqlandi');
    expect(formatAuditAction('review.delete')).toBe("Sharh o'chirildi");
    const v = auditEntryView({
      action: 'review.delete', entity_type: 'review', entity_id: '7e570000-0000-4000-8000-000000000081',
      metadata: JSON.stringify({ result: 'deleted', name: 'Stend Mijoz', productName: 'Choyshab', rating: 5 })
    });
    expect(v.name).toBe('Stend Mijoz');
    expect(v.shortId).toBe('7e570000');
    expect(v.details).toEqual([
      { key: 'result', label: 'Natija', text: "O'chirildi" },
      { key: 'product', label: 'Mahsulot', text: 'Choyshab' },
      { key: 'rating', label: 'Baho', text: '5' }
    ]);
  });
});
