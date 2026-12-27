import type { ElementType, ReactNode } from 'react';
import type { Hue } from '@/lib/hues';

/** Circle, thickness and where the text starts (docs/design/README.md, "The line"). */
const SIZES = {
  post: '[--gut:50px] [--line:6px] [--node:36px] sm:[--gut:80px] sm:[--line:8px] sm:[--node:48px] pb-7.5',
  comment: '[--gut:54px] [--line:6px] [--node:36px] pb-4.5',
  reply: '[--gut:46px] [--line:4px] [--node:30px] pb-4',
  section:
    '[--gut:44px] [--line:6px] [--node:28px] sm:[--gut:64px] sm:[--line:8px] sm:[--node:28px] pb-13.5',
};

/**
 * A station on the line: a circle, and the piece of line from there to the next station, in this one's colour.
 * Stations follow each other without a gap. The last piece fades out.
 */
export function LineItem({
  as: Element = 'li',
  hue,
  size,
  last = false,
  node,
  className = '',
  after,
  children,
}: {
  as?: ElementType;
  /** null: a line without an owner, for a skeleton. */
  hue: Hue | 'danger' | null;
  size: keyof typeof SIZES;
  last?: boolean;
  /** What stands in the circle: an Avatar without a size. */
  node: ReactNode;
  className?: string;
  /** Where the line goes from here, when not straight on: positioned in the station. */
  after?: ReactNode;
  children: ReactNode;
}) {
  const color = hue === null ? 'bg-line' : 'bg-hue';
  // A gradient instead of a mask: Chrome 111 knows masks only with a prefix.
  const fading = `bg-linear-to-b ${hue === null ? 'from-line' : 'from-hue'} from-[length:calc(100%-3.5rem)] to-transparent`;
  return (
    <Element
      data-hue={hue ?? undefined}
      className={`relative grid grid-cols-[var(--gut)_minmax(0,1fr)] ${SIZES[size]} ${className}`}
    >
      <span
        aria-hidden="true"
        // --bend: how far above the station's end a curve takes over; the straight piece stops there. On a phone a
        // post's line has no room for the curve and fades out.
        className={`absolute top-0 bottom-[var(--bend,0px)] left-[calc((var(--node)-var(--line))/2)] w-(--line) ${
          last ? fading : after ? `${fading} sm:bg-hue sm:bg-none` : color
        }`}
      />
      {/* The ring in the page's colour cuts the line. */}
      <div className="relative size-(--node) rounded-full bg-canvas shadow-[0_0_0_5px_var(--color-canvas)]">
        {node}
      </div>
      <div className="flex min-w-0 flex-col gap-3 pt-[3px]">{children}</div>
      {after}
    </Element>
  );
}

/**
 * The small branch from a post's line to the number of its comments. It stands in a `relative` element at the
 * start of the station's text.
 */
export function Fork() {
  return (
    <svg
      aria-hidden="true"
      width="60"
      height="46"
      fill="none"
      strokeLinecap="round"
      className="pointer-events-none absolute -top-[23px] left-[calc(var(--node)/2-var(--gut))] overflow-visible stroke-hue [stroke-width:var(--line)]"
    >
      <path d="M0 0v22a24 24 0 0 0 24 24h2" className="sm:hidden" />
      <path d="M0 0v22a24 24 0 0 0 24 24h16" className="hidden sm:block" />
    </svg>
  );
}
