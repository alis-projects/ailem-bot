// «Audit tarixi»: date filter by Tashkent calendar day, Tashkent time per row.
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { tashkentDayBounds, formatTashkentDateTime } from '../utils/orderFilters';

const m = vi.hoisted(() => ({ getAll: vi.fn() }));
vi.mock('../services/auditLog', async (orig) => {
  const real = await orig();
  return { ...real, auditLogsAPI: { getAll: m.getAll } };
});
import AuditLogsSection from '../components/admin/sections/AuditLogsSection';

describe('Tashkent day bounds', () => {
  test('one day = Tashkent 00:00 inclusive to next 00:00 exclusive', () => {
    expect(tashkentDayBounds('2026-11-21', '2026-11-21')).toEqual({
      empty: false, startIso: '2026-11-20T19:00:00.000Z', endIsoExclusive: '2026-11-21T19:00:00.000Z'
    });
  });
  test('open ranges, month end, reversed range', () => {
    expect(tashkentDayBounds('2026-11-30', '')).toEqual({ empty: false, startIso: '2026-11-29T19:00:00.000Z', endIsoExclusive: null });
    expect(tashkentDayBounds('', '2026-11-30')).toEqual({ empty: false, startIso: null, endIsoExclusive: '2026-11-30T19:00:00.000Z' });
    expect(tashkentDayBounds('2026-12-31', '2026-12-31').endIsoExclusive).toBe('2026-12-31T19:00:00.000Z');
    expect(tashkentDayBounds('2026-11-22', '2026-11-21').empty).toBe(true);
    expect(tashkentDayBounds('', '')).toEqual({ empty: false, startIso: null, endIsoExclusive: null });
  });
  test('Tashkent date and time of a moment', () => {
    expect(formatTashkentDateTime('2026-11-20T18:59:59Z')).toBe('20.11.2026 23:59:59');
    expect(formatTashkentDateTime('2026-11-20T19:00:00Z')).toBe('21.11.2026 00:00:00');
    expect(formatTashkentDateTime('2026-11-20T19:30:00Z')).toBe('21.11.2026 00:30:00');
  });
});

const row = (id, at, action = 'product.update') => ({ id, created_at: at, action, entity_type: action.split('.')[0], entity_id: `e${id}`, admin_email: 'admin@x', metadata: '{}' });

describe('AuditLogsSection', () => {
  beforeEach(() => { m.getAll.mockReset(); });

  test('rows show Tashkent date and time; date + action filters go to the server as Tashkent bounds', async () => {
    m.getAll.mockResolvedValue({ data: [row(1, '2026-11-20T19:30:00Z'), row(2, '2026-11-20T18:59:59Z')], count: 2 });
    await act(async () => { render(<AuditLogsSection />); });
    expect(screen.getByText('21.11.2026 00:30:00')).toBeTruthy();
    expect(screen.getByText('20.11.2026 23:59:59')).toBeTruthy();
    const dates = document.querySelectorAll('input[type=date]');
    await act(async () => { fireEvent.change(dates[0], { target: { value: '2026-11-21' } }); });
    await act(async () => { fireEvent.change(dates[1], { target: { value: '2026-11-21' } }); });
    await act(async () => { fireEvent.change(screen.getByDisplayValue('Barcha amallar'), { target: { value: 'product.update' } }); });
    expect(m.getAll).toHaveBeenLastCalledWith(expect.objectContaining({
      action: 'product.update', startDate: '2026-11-20T19:00:00.000Z', endBefore: '2026-11-21T19:00:00.000Z'
    }));
    expect(m.getAll.mock.calls.at(-1)[0].endDate).toBeUndefined();
  });

  test('reversed range asks nothing and shows nothing', async () => {
    m.getAll.mockResolvedValue({ data: [row(1, '2026-11-20T19:30:00Z')], count: 1 });
    await act(async () => { render(<AuditLogsSection />); });
    const calls = m.getAll.mock.calls.length;
    const dates = document.querySelectorAll('input[type=date]');
    await act(async () => { fireEvent.change(dates[1], { target: { value: '2026-11-20' } }); });
    const afterTo = m.getAll.mock.calls.length;
    await act(async () => { fireEvent.change(dates[0], { target: { value: '2026-11-22' } }); });
    expect(m.getAll.mock.calls.length).toBe(afterTo);
    expect(afterTo).toBe(calls + 1);
    expect(screen.queryByText('21.11.2026 00:30:00')).toBeNull();
  });

  test('a slow answer to an older filter does not overwrite the newer one', async () => {
    let releaseOld;
    m.getAll
      .mockResolvedValueOnce({ data: [], count: 0 })                                                  // first load
      .mockImplementationOnce(() => new Promise(r => { releaseOld = () => r({ data: [row(9, '2026-11-25T10:00:00Z')], count: 1 }); }))  // old filter, slow
      .mockResolvedValueOnce({ data: [row(7, '2026-11-20T19:30:00Z')], count: 1 });                  // new filter, fast
    await act(async () => { render(<AuditLogsSection />); });
    const dates = document.querySelectorAll('input[type=date]');
    await act(async () => { fireEvent.change(dates[0], { target: { value: '2026-11-25' } }); });
    await act(async () => { fireEvent.change(dates[0], { target: { value: '2026-11-21' } }); });
    await act(async () => { releaseOld(); });
    expect(screen.getByText('21.11.2026 00:30:00')).toBeTruthy();
    expect(screen.queryByText('25.11.2026 15:00:00')).toBeNull();
  });
});
