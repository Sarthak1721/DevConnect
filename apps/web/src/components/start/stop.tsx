import type { ReactNode } from 'react';
import { PHASES } from '@/lib/project-facts';
import { ArrivingLine, PassingLines } from './lines';

/** The page's box, in whose pixels the lines are drawn. The text starts behind them. */
export const stopBoxClass =
  'relative mx-auto flex max-w-7xl flex-wrap gap-x-14 pr-4 pl-[86px] sm:pr-8 min-[56.25rem]:pr-14 min-[56.25rem]:pl-[256px]';

/** A section at which line number `line` ends: what the site does, and an example of it. */
export function Stop({
  line,
  title,
  text,
  children,
}: {
  line: number;
  title: string;
  text: string;
  children: ReactNode;
}) {
  return (
    <section data-hue={PHASES[line]?.hue}>
      <div
        className={`${stopBoxClass} gap-y-6.5 pt-3.5 pb-12.5 min-[56.25rem]:pt-7 min-[56.25rem]:pb-18`}
      >
        <PassingLines count={line} />
        <ArrivingLine index={line} />
        <div className="flex max-w-[330px] flex-[1_1_280px] flex-col gap-4">
          <h2 className="text-stop">{title}</h2>
          <p className="text-muted">{text}</p>
        </div>
        {/* At least 540 px beside the text, or below it: the career's names are placed for that width. */}
        <div className="min-w-0 basis-full min-[56.25rem]:flex-[999_1_540px]">
          <p className="mb-3 inline-block rounded-full border-[1.5px] border-edge px-2.5 py-1 text-small leading-none text-muted">
            Example
          </p>
          {children}
        </div>
      </div>
    </section>
  );
}
