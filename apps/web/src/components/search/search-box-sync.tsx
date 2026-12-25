'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { readSearchAddress } from '@/lib/search-address';

/**
 * Keeps the box in step with the address, on Back and Forward too, and carries the chosen type and
 * order into the next search as hidden fields. Its own component, because useSearchParams() keeps
 * whatever calls it out of the static HTML.
 */
export function SearchBoxSync({ boxId }: { boxId: string }) {
  const { q, type, sort } = readSearchAddress(useSearchParams());
  const started = useRef(false);

  useEffect(() => {
    const input = document.getElementById(boxId);
    if (!(input instanceof HTMLInputElement)) return;
    // The first time, text may already be there, typed before React was ready: it wins.
    if (started.current || input.value === '') input.value = q;
    started.current = true;
  }, [boxId, q]);

  return (
    <>
      {type === 'people' && <input type="hidden" name="type" value="people" />}
      {type === 'posts' && sort === 'newest' && <input type="hidden" name="sort" value="newest" />}
    </>
  );
}
