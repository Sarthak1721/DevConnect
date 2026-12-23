'use client';

import { type RefObject, useEffect, useRef } from 'react';

/**
 * Where focus goes after a comment is deleted: the next comment, else the previous one, else the
 * fallback (the section heading, or the parent comment for a reply). The target is chosen before
 * the comment leaves the list and focused once the list has changed, like PostList does.
 */
export function useFocusAfterDelete(
  ids: readonly string[],
  fallback: RefObject<HTMLElement | null>,
) {
  const elements = useRef(new Map<string, HTMLElement>());
  const target = useRef<string | null>(null);
  const idsKey = ids.join(',');

  useEffect(() => {
    const id = target.current;
    if (id === null) return;
    target.current = null;
    (elements.current.get(id) ?? fallback.current)?.focus();
  }, [idsKey, fallback]);

  return {
    /** Call when the API has deleted `id`, before the caches drop it. */
    beforeRemoval(id: string) {
      const index = ids.indexOf(id);
      // No neighbour: no element matches '', so the fallback gets focus.
      target.current = ids[index + 1] ?? ids[index - 1] ?? '';
    },
    /** A ref callback for the comment's article. */
    register(id: string) {
      return (element: HTMLElement | null) => {
        if (element) elements.current.set(id, element);
        else elements.current.delete(id);
      };
    },
  };
}
