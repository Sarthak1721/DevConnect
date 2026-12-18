import { describe, expect, it } from 'vitest';
import { featuredSelection } from './github-featured';

const repo = (id: number, isFeatured = false) => ({ id, isFeatured });

describe('featuredSelection', () => {
  it('with no draft, shows the saved featured set', () => {
    expect(featuredSelection(null, [repo(1, true), repo(2), repo(3, true)])).toEqual(
      new Set([1, 3]),
    );
  });

  it('keeps unsaved ticks on repositories still in the list, ignoring the saved flags', () => {
    expect(featuredSelection(new Set([2, 3]), [repo(1, true), repo(2), repo(3)])).toEqual(
      new Set([2, 3]),
    );
  });

  it('drops a tick on a repository a refresh removed', () => {
    const draft = new Set([2, 7]);
    expect(featuredSelection(draft, [repo(1), repo(2)])).toEqual(new Set([2]));
  });

  it('an empty draft means everything unticked, not "use the saved set"', () => {
    expect(featuredSelection(new Set(), [repo(1, true)])).toEqual(new Set());
  });
});
