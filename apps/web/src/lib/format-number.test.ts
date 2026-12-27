import { describe, expect, it } from 'vitest';
import { formatNumber } from './format-number';

describe('formatNumber', () => {
  it('puts a comma from 1,000 on', () => {
    expect([0, 999, 1000, 1234, 1234567].map(formatNumber)).toEqual([
      '0',
      '999',
      '1,000',
      '1,234',
      '1,234,567',
    ]);
  });
});
