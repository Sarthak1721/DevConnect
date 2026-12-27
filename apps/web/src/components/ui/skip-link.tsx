'use client';

import { focusContent } from '@/lib/focus-content';

/** The first thing the Tab key reaches: past the header, to the page. */
export function SkipLink() {
  return (
    <a
      href="#content"
      onClick={(event) => {
        if (focusContent()) event.preventDefault();
      }}
      className="sr-only rounded-full bg-ink px-5 py-2.5 font-semibold text-canvas focus:not-sr-only focus:absolute focus:top-3 focus:left-4 focus:z-40 print:hidden"
    >
      Skip to content
    </a>
  );
}
