import { describe, expect, it } from 'vitest';
import { moveItem, uniqueBy } from './list';

describe('moveItem', () => {
  it('moves an item up or down, shifting the others', () => {
    expect(moveItem(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moveItem(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
  });

  it('does not change the original list', () => {
    const items = ['a', 'b'];
    moveItem(items, 0, 1);
    expect(items).toEqual(['a', 'b']);
  });
});

describe('uniqueBy', () => {
  it('keeps the first place and the latest version of a repeated item', () => {
    const items = [
      { id: 'a', n: 1 },
      { id: 'b', n: 1 },
      { id: 'a', n: 2 },
    ];
    expect(uniqueBy(items, (item) => item.id)).toEqual([
      { id: 'a', n: 2 },
      { id: 'b', n: 1 },
    ]);
  });
});
