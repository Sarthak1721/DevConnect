import { describe, expect, it } from 'vitest';
import {
  displayUrl,
  formatJoined,
  formatUtcDateTime,
  formatUtcDay,
  formatYearMonth,
  longestWord,
  safeHttpUrl,
} from './profile-format';

describe('longestWord', () => {
  it('counts characters, not code units, between spaces and hyphens', () => {
    expect(longestWord('Venkatasubramanian K')).toBe(18);
    expect(longestWord('Anne-Marie Li')).toBe(5);
    expect(longestWord('👩 Jo')).toBe(2);
  });
});

describe('formatYearMonth', () => {
  it('names the month without going through Date', () => {
    expect(formatYearMonth('2024-03')).toBe('Mar 2024');
    expect(formatYearMonth('1999-12')).toBe('Dec 1999');
    expect(formatYearMonth('2024-01')).toBe('Jan 2024');
  });

  it('shows anything unexpected as it is', () => {
    expect(formatYearMonth('2024-13')).toBe('2024-13');
    expect(formatYearMonth('March')).toBe('March');
  });
});

describe('formatJoined', () => {
  it('turns a date into month and year', () => {
    expect(formatJoined('2023-06-14')).toBe('June 2023');
    expect(formatJoined('oops')).toBe('oops');
  });
});

describe('formatUtcDay', () => {
  it('names the day without going through Date', () => {
    expect(formatUtcDay('2026-12-01')).toBe('Dec 1, 2026');
    expect(formatUtcDay('2026-01-31')).toBe('Jan 31, 2026');
  });

  it('shows anything unexpected as it is', () => {
    expect(formatUtcDay('2026-13-01')).toBe('2026-13-01');
    expect(formatUtcDay('yesterday')).toBe('yesterday');
  });
});

describe('formatUtcDateTime', () => {
  it('says the time in UTC', () => {
    expect(formatUtcDateTime('2026-12-18T09:30:00.000Z')).toBe('Dec 18, 2026, 09:30 UTC');
    expect(formatUtcDateTime('soon')).toBe('soon');
  });
});

describe('safeHttpUrl', () => {
  it('accepts http and https links', () => {
    expect(safeHttpUrl('https://github.com/ada')).toBe('https://github.com/ada');
    expect(safeHttpUrl('http://example.com')).toBe('http://example.com/');
  });

  it('refuses every other scheme, and junk', () => {
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('data:text/html,hi')).toBeNull();
    expect(safeHttpUrl('not a url')).toBeNull();
    expect(safeHttpUrl(null)).toBeNull();
    expect(safeHttpUrl('')).toBeNull();
  });
});

describe('displayUrl', () => {
  it('drops the scheme and a trailing slash', () => {
    expect(displayUrl('https://example.com/')).toBe('example.com');
    expect(displayUrl('https://github.com/ada')).toBe('github.com/ada');
  });
});
