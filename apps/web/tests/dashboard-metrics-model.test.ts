import { describe, expect, it } from 'vitest';
import { buildMetricsQuery, formatMetricsMonth } from '../src/app/app/_lib/dashboard-metrics-model';
import { resolveMetricsRange } from '../src/lib/metrics/date-range';

describe('dashboard metrics period', () => {
  const defaults = {
    scope: 'own' as const,
    period: 'month' as const,
    month: '2024-02',
    startDate: '2024-02-01',
    endDate: '2024-02-29',
  };

  it('uses the entire selected month, including leap days', () => {
    expect(buildMetricsQuery(defaults)).toEqual({
      query: 'scope=own&startDate=2024-02-01&endDate=2024-02-29',
      validationError: '',
    });
    expect(buildMetricsQuery({ ...defaults, scope: 'all', month: '2025-02' }).query).toBe(
      'scope=all&startDate=2025-02-01&endDate=2025-02-28',
    );
  });

  it('rejects invalid months and uses the existing fallback label', () => {
    for (const month of ['', '2024-00', '2024-13', '2024-2']) {
      expect(buildMetricsQuery({ ...defaults, month })).toEqual({
        query: 'scope=own',
        validationError: 'Hãy chọn một tháng hợp lệ.',
      });
      expect(formatMetricsMonth(month)).toBe('tháng đã chọn');
    }
  });

  it('accepts inclusive ranges and rejects missing or reversed dates', () => {
    expect(buildMetricsQuery({ ...defaults, period: 'range', startDate: '2024-02-29' })).toEqual({
      query: 'scope=own&startDate=2024-02-29&endDate=2024-02-29',
      validationError: '',
    });
    for (const [startDate, endDate] of [
      ['', '2024-02-29'],
      ['2024-03-01', '2024-02-29'],
    ]) {
      expect(buildMetricsQuery({ ...defaults, period: 'range', startDate, endDate })).toEqual({
        query: 'scope=own',
        validationError: 'Ngày bắt đầu phải nằm trước hoặc trùng ngày kết thúc.',
      });
    }
  });
});

describe('dashboard metrics timezone range', () => {
  it('uses an exclusive end for an inclusive custom date range', () => {
    const range = resolveMetricsRange('UTC', '2026-03-31', '2026-03-31');

    expect(range.start.toISOString()).toBe('2026-03-31T00:00:00.000Z');
    expect(range.end.toISOString()).toBe('2026-04-01T00:00:00.000Z');
  });

  it('crosses DST boundaries in the account timezone', () => {
    const newYorkRange = resolveMetricsRange('America/New_York', '2026-03-07', '2026-03-09');

    expect(newYorkRange.start.toISOString()).toBe('2026-03-07T05:00:00.000Z');
    expect(newYorkRange.end.toISOString()).toBe('2026-03-10T04:00:00.000Z');
  });

  it('handles DST fall-back without turning the range into a full extra day', () => {
    const newYorkRange = resolveMetricsRange('America/New_York', '2026-10-31', '2026-11-01');

    expect(newYorkRange.start.toISOString()).toBe('2026-10-31T04:00:00.000Z');
    expect(newYorkRange.end.toISOString()).toBe('2026-11-02T05:00:00.000Z');
  });
});
