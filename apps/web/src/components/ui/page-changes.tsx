'use client';

import { usePathname } from 'next/navigation';
import { Suspense, useEffect, useRef } from 'react';
import { startTabbingInContent } from '@/lib/focus-content';

const listeners = new Set<() => void>();

/** Calls back when the page changes, for something in the header, which stays. Returns how to stop. */
export function onPageChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Once, in the layout. In a <Suspense>, because usePathname outside of one would stop the build of /p/[id] and
 * /u/[username].
 *
 * Not in each panel: a <Suspense> that appears later (the account's panel comes with the session) makes React
 * report an old error on a "not found" page. React keeps the 404 it met while hydrating, and brings it up when
 * the next boundary is ready (error 419).
 */
export function PageChanges() {
  return (
    <Suspense fallback={null}>
      <Watcher />
    </Suspense>
  );
}

function Watcher() {
  const path = usePathname();
  const seen = useRef(path);
  useEffect(() => {
    if (seen.current === path) return;
    seen.current = path;
    for (const listener of listeners) listener();
    startTabbingInContent();
  }, [path]);
  return null;
}
