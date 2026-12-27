import type { CSSProperties } from 'react';
import { PHASES, REPOSITORY } from '@/lib/project-facts';

/**
 * The five lines of the start page (docs/design/drawings/start.html and start-phone.html). They come from the
 * right, turn downwards beside each other, and end one after the other at the section they stand for; the first
 * two at the black band.
 *
 * All numbers are pixels in the page's box (1,280 px at most) and the same at every width: only so do the pieces
 * of a line, which belong to different sections, meet. Every piece reaches 1 px into the next one, or a
 * hairline shows at Windows' 125 and 150 %.
 */

/** Where each line runs down, on a phone and from 900 px. */
const DOWN = PHASES.map((_, index) => ({ phone: 16 + 9 * index, wide: 84 + 18 * index }));

const HERO = { phone: 440, wide: 790 };

/** The stations' distance from the left. */
const STATIONS = [
  { phone: 74, wide: 800 },
  { phone: 92, wide: 874 },
  { phone: 80, wide: 822 },
  { phone: 100, wide: 896 },
  { phone: 84, wide: 840 },
];

/** Where the horizontal part of a line is, from the top. */
const phoneY = (index: number) => 62 * (index + 1);
const wideY = (index: number) => 92 * (index + 1);

/** Quarter circles around the same centre: each line's radius is one distance smaller than its neighbour's. */
function phonePath(index: number): string {
  const y = phoneY(index);
  const radius = 50 - 9 * index;
  return `M1000 ${y}H66A${radius} ${radius} 0 0 0 ${16 + 9 * index} ${y + radius}V${HERO.phone + 1}`;
}

function widePath(index: number): string {
  const y = wideY(index);
  const outer = 112 - 18 * index;
  const inner = 40 + 18 * index;
  return [
    `M3000 ${y}H802A${outer} ${outer} 0 0 0 ${690 + 18 * index} ${y + outer}`,
    `V596A${inner} ${inner} 0 0 1 650 ${636 + 18 * index}`,
    `H196A${outer} ${outer} 0 0 0 ${84 + 18 * index} 748V${HERO.wide + 1}`,
  ].join('');
}

const numbers = (values: Record<string, string>) => values as CSSProperties;

/**
 * The lines of the first section, with their stations. A block below the text on a phone; behind the text from
 * 900 px.
 */
export function HeroLines() {
  return (
    <div className="relative mt-3.5 min-h-[440px] min-[56.25rem]:absolute min-[56.25rem]:inset-0 min-[56.25rem]:mt-0">
      <Fan path={phonePath} strokeWidth={6} className="min-[56.25rem]:hidden" />
      <Fan path={widePath} strokeWidth={10} className="hidden min-[56.25rem]:block" />
      {/* With large text the section gets higher than the drawing: then the lines go on straight. */}
      <PassingLines count={5} className="top-[440px] min-[56.25rem]:top-[790px]" />
      <ul>
        {PHASES.map(({ number, name, built, pullRequest, hue }, index) => (
          <li
            key={number}
            className="absolute top-(--y) left-(--x) min-[56.25rem]:top-(--wide-y) min-[56.25rem]:left-(--wide-x)"
            style={numbers({
              '--x': `${STATIONS[index]?.phone}px`,
              '--y': `${phoneY(index) - 19}px`,
              // Up to about 1,030 px, the station and its name move to the left, so that they stay on the page.
              '--wide-x': `min(${STATIONS[index]?.wide}px, 100% - 138px)`,
              '--wide-y': `${wideY(index) - 25}px`,
            })}
          >
            <a
              href={`${REPOSITORY}/pull/${pullRequest}`}
              rel="noopener noreferrer"
              className="group flex items-start gap-3 rounded-full text-small leading-[1.1] whitespace-nowrap min-[56.25rem]:leading-tight"
            >
              <span
                aria-hidden="true"
                data-hue={hue}
                className="flex size-[38px] items-center justify-center rounded-full bg-hue font-extrabold text-on-hue outline-4 outline-canvas min-[56.25rem]:size-[50px] min-[56.25rem]:text-brand"
              >
                {number}
              </span>
              <span className="-mt-5.25 min-[56.25rem]:-mt-6.75">
                <b className="block group-hover:underline">{name}</b>
                <span className="hidden text-muted min-[75rem]:block">{built}</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
      <p className="pt-[352px] pr-4 pb-6 pl-[86px] text-small text-muted sm:max-w-120 min-[56.25rem]:hidden min-[75rem]:absolute min-[75rem]:top-[556px] min-[75rem]:right-14 min-[75rem]:block min-[75rem]:w-[330px] min-[75rem]:p-0">
        These lines are real: DevConnect’s own branches, by phase. Each one leads to what it built.
      </p>
    </div>
  );
}

function Fan({
  path,
  strokeWidth,
  className,
}: {
  path: (index: number) => string;
  strokeWidth: number;
  className: string;
}) {
  return (
    <svg
      aria-hidden="true"
      width="1"
      height="1"
      fill="none"
      strokeWidth={strokeWidth}
      className={`absolute top-0 left-0 overflow-visible ${className}`}
    >
      {PHASES.map(({ hue }, index) => (
        <path
          key={hue}
          data-hue={hue}
          pathLength="1"
          d={path(index)}
          className="draw-line stroke-hue"
          style={{ animationDelay: `${index * 60}ms` }}
        />
      ))}
    </svg>
  );
}

/**
 * The first `count` lines, straight down through a section. Drawn like the curves, not as boxes: a box snaps to
 * whole pixels of the screen, a drawing doesn't, and at 125 % the joints would show.
 */
export function PassingLines({
  count,
  className = '-top-px',
}: {
  count: number;
  className?: string;
}) {
  const lines = (width: 'phone' | 'wide') =>
    PHASES.slice(0, count).map(({ hue }, index) => {
      const x = DOWN[index]?.[width];
      return <line key={hue} data-hue={hue} x1={x} x2={x} y2="100%" className="stroke-hue" />;
    });
  return (
    <div aria-hidden="true" className={`absolute bottom-0 left-0 w-px ${className}`}>
      <svg
        width="1"
        height="100%"
        strokeWidth="6"
        className="block overflow-visible min-[56.25rem]:hidden"
      >
        {lines('phone')}
      </svg>
      <svg
        width="1"
        height="100%"
        strokeWidth="10"
        className="hidden overflow-visible min-[56.25rem]:block"
      >
        {lines('wide')}
      </svg>
    </div>
  );
}

/** Line number `index` turns to the section's heading and ends there in a ring. */
export function ArrivingLine({ index }: { index: number }) {
  const { phone, wide } = DOWN[index] ?? { phone: 0, wide: 0 };
  return (
    <>
      <Piece strokeWidth={6} className="min-[56.25rem]:hidden">
        <path d={`M${phone} -1V22A8 8 0 0 0 ${phone + 8} 30H64`} />
        <circle cx="69" cy="30" r="6" strokeWidth="4.5" className="fill-canvas" />
      </Piece>
      <Piece strokeWidth={10} className="hidden min-[56.25rem]:block">
        <path d={`M${wide} -1V9A40 40 0 0 0 ${wide + 40} 49H212`} />
        <circle cx="222" cy="49" r="12" strokeWidth="9" className="fill-canvas" />
      </Piece>
    </>
  );
}

/** The first two lines end together, at the black band: one ring around both. */
export function LastLines() {
  return (
    <>
      <Piece strokeWidth={6} className="min-[56.25rem]:hidden">
        <path data-hue="coral" d="M16 -2V34A24 24 0 0 0 40 58H69" className="stroke-hue" />
        <path data-hue="blue" d="M25 -2V34A15 15 0 0 0 40 49H69" className="stroke-hue" />
        <rect
          x="62"
          y="42"
          width="14"
          height="23"
          rx="7"
          strokeWidth="4"
          className="fill-ink stroke-canvas"
        />
      </Piece>
      <Piece strokeWidth={10} className="hidden min-[56.25rem]:block">
        <path data-hue="coral" d="M84 -2V44A40 40 0 0 0 124 84H222" className="stroke-hue" />
        <path data-hue="blue" d="M102 -2V44A22 22 0 0 0 124 66H222" className="stroke-hue" />
        <rect
          x="210"
          y="54"
          width="24"
          height="42"
          rx="12"
          strokeWidth="6"
          className="fill-ink stroke-canvas"
        />
      </Piece>
    </>
  );
}

function Piece({
  strokeWidth,
  className,
  children,
}: {
  strokeWidth: number;
  className: string;
  children: React.ReactNode;
}) {
  return (
    <svg
      aria-hidden="true"
      width="1"
      height="1"
      fill="none"
      strokeWidth={strokeWidth}
      className={`absolute top-0 left-0 overflow-visible stroke-hue ${className}`}
    >
      {children}
    </svg>
  );
}
