import type { ReactNode } from 'react';

/**
 * The page's width and its free sides (docs/design/README.md, "Page"). 56.25rem is 900 px: in px, Tailwind couldn't
 * put it in order with sm (40rem), and the smaller one would win on a wide page.
 */
export const pageClass =
  'mx-auto w-full max-w-7xl px-4 sm:px-8 min-[56.25rem]:px-14 print:max-w-none print:px-0';

/**
 * A page: its main column, and what stands beside it. Below 1,004 px there is no room beside, and the aside
 * comes after the main column, as wide as that one.
 *
 * At least one window high: while its content loads, the footer waits below the window instead of jumping out of
 * it when the content arrives.
 */
export function Page({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div
      className={`${pageClass} group/page flex min-h-svh flex-1 flex-wrap content-start items-start gap-x-18 gap-y-14 pt-5.5 pb-18 print:min-h-0`}
    >
      <main className="max-w-[820px] min-w-0 flex-[999_1_560px]">{children}</main>
      {aside}
    </div>
  );
}

export function Aside({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <aside
      className={`flex max-w-[820px] flex-[1_1_260px] flex-col gap-9 min-[62.75rem]:max-w-[300px] ${className}`}
    >
      {children}
    </aside>
  );
}

export function AsideSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-3.5 text-sub">{title}</h2>
      {children}
    </section>
  );
}
