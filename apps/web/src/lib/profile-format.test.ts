import { describe, expect, it } from 'vitest';
import { displayUrl, formatJoined, formatYearMonth, safeHttpUrl } from './profile-format';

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
