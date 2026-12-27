import { describe, expect, it } from 'vitest';
import { EXAMPLE_CAREER, EXAMPLE_CAREER_LIST } from './start-examples';

describe('the example career of the start page', () => {
  it('has a name on every branch, also at the narrowest width', () => {
    expect(EXAMPLE_CAREER?.branches.map(({ title, name }) => [title, name !== null])).toEqual([
      ['BTech Electronics', true],
      ['Teaching assistant', true],
      ['Backend intern', true],
    ]);
  });

  it('says the same in the list, in the same colours', () => {
    expect(EXAMPLE_CAREER_LIST.map(({ title, hue }) => [title, hue])).toEqual([
      ['Backend intern', 'green'],
      ['Teaching assistant', 'coral'],
      ['BTech Electronics', 'blue'],
    ]);
  });

  it('has the four pushes of the drawing', () => {
    expect(EXAMPLE_CAREER?.pushes).toHaveLength(4);
  });
});
