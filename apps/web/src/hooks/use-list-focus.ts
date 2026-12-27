'use client';

import { type RefObject, useEffect, useRef } from 'react';

/**
 * Where the focus goes when a list changes and the button that was used is gone or would say something else:
 *
 *  - after a deletion to the next item, else the previous one, else the fallback (the list's heading);
 *  - after "Load more" to the first new item, unless the reader has moved on by then.
 *
 * The target is chosen before the change, and focused once the list has changed.
 */
export function useListFocus(ids: readonly string[], fallback?: RefObject<HTMLElement | null>) {
  const elements = useRef(new Map<string, HTMLElement>());
  const target = useRef<string | null>(null);
  const more = useRef<{ known: ReadonlySet<string>; focused: Element | null } | null>(null);
  const idsKey = ids.join(',');

  useEffect(() => {
    const id = target.current;
    if (id !== null) {
      target.current = null;
      (elements.current.get(id) ?? fallback?.current)?.focus();
      return;
    }
    if (more.current === null) return;
    const { known, focused } = more.current;
    const first = idsKey.split(',').find((one) => one !== '' && !known.has(one));
    if (first === undefined) return;
    more.current = null;
    // A disabled button loses the focus in some browsers: then nothing has it, which is <body>.
    const now = document.activeElement;
    if (now === null || now === document.body || now === focused) {
      elements.current.get(first)?.focus();
    }
  }, [idsKey, fallback]);

  return {
    /** Call when the API has deleted `id`, before the caches drop it. */
    beforeRemoval(id: string) {
      const index = ids.indexOf(id);
      // No neighbour: no element matches '', so the fallback gets focus.
      target.current = ids[index + 1] ?? ids[index - 1] ?? '';
    },
    /** What "Load more" does: loads the next page, and remembers which items were there before. */
    loadMore(fetchNextPage: () => Promise<{ isError: boolean }>) {
      more.current = { known: new Set(ids), focused: document.activeElement };
      void fetchNextPage().then(({ isError }) => {
        // Else the next new item, a comment just written, say, would take the focus.
        if (isError) more.current = null;
      });
    },
    /** A ref callback for the item, which needs tabIndex={-1}. */
    register(id: string) {
      return (element: HTMLElement | null) => {
        if (element) elements.current.set(id, element);
        else elements.current.delete(id);
      };
    },
  };
}
