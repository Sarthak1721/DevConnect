import type { ReactNode } from 'react';
import { pageClass } from '@/components/ui/page';
import type { Hue } from '@/lib/hues';

/** From the outside in, 18 px apart. All turn around the same centre, so each has its own radius. */
const LINES: { hue: Hue; path: string }[] = [
  { hue: 'coral', path: 'M3000 96H892A132 132 0 0 0 760 228V4000' },
  { hue: 'blue', path: 'M3000 114H892A114 114 0 0 0 778 228V4000' },
  { hue: 'amber', path: 'M3000 132H892A96 96 0 0 0 796 228V4000' },
  { hue: 'green', path: 'M3000 150H892A78 78 0 0 0 814 228V4000' },
  { hue: 'violet', path: 'M3000 168H892A60 60 0 0 0 832 228V4000' },
];

/**
 * Shared frame of the sign-in and sign-up pages, with the start page's five lines beside the form where there is
 * room (900 px). "(auth)" is a route group: the parentheses keep it out of the URL (the pages live at /login and
 * /register), it only groups them under this layout.
 */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    // The lines run on to the page's edges, and end there.
    <main className="min-h-svh flex-1 overflow-hidden">
      <div className={`${pageClass} relative pt-5.5 pb-22`}>
        <svg
          aria-hidden="true"
          width="1"
          height="1"
          fill="none"
          strokeWidth="10"
          className="absolute top-0 left-0 hidden overflow-visible min-[56.25rem]:block"
        >
          {LINES.map(({ hue, path }) => (
            <path key={hue} data-hue={hue} d={path} className="stroke-hue" />
          ))}
        </svg>
        <div className="flex max-w-115 flex-col gap-5.5">{children}</div>
      </div>
    </main>
  );
}
