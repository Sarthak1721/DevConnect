import { describe, expect, it } from 'vitest';
import { latestMonth, latestYear, yearOf } from './dates';

describe('latestMonth', () => {
  it('is the current UTC month in the middle of a month', () => {
    expect(latestMonth(new Date('2026-03-15T12:00:00Z'))).toBe('2026-03');
  });

  it('moves to the next month as soon as it has started in UTC+14', () => {
    // 10:00 UTC on 31 March is already 1 April, 00:00, in UTC+14.
    expect(latestMonth(new Date('2026-03-31T09:59:59Z'))).toBe('2026-03');
    expect(latestMonth(new Date('2026-03-31T10:00:00Z'))).toBe('2026-04');
  });

  it('crosses into the next year the same way', () => {
    expect(latestMonth(new Date('2026-12-31T10:00:00Z'))).toBe('2027-01');
    expect(latestYear(new Date('2026-12-31T10:00:00Z'))).toBe(2027);
    expect(latestYear(new Date('2026-12-31T09:00:00Z'))).toBe(2026);
  });
});

describe('yearOf', () => {
  it('reads the year of a YYYY-MM string', () => {
    expect(yearOf('2024-03')).toBe(2024);
  });
});
