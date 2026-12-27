import type { CSSProperties, ReactNode } from 'react';
import { type Career, type CareerBranch, CORNER } from '@/lib/career';

const LINE = 8;
const STEP = 56;
const FIRST_LANE = 44;
/** The radius along the middle of the line. */
const RADIUS = CORNER - LINE / 2;

const percent = (share: number) => `${(share * 100).toFixed(3)}%`;
const heightOf = (lane: number) => FIRST_LANE + lane * STEP;

/**
 * A career as branches of one line (docs/design/README.md); lib/career.ts decides what goes where.
 *
 * Boxes with borders instead of one SVG: CSS stretches them to any width, while lines and corners keep
 * their size. Screen readers skip the picture: the lists of experience and education below it say the
 * same in words.
 *
 * Its texts are 15 and 16 px instead of a size from app/tokens.css: lib/career.ts has worked out in pixels
 * which name fits where.
 */
export function CareerGraph({ career }: { career: Career }) {
  const main = heightOf(career.lanes);
  // Lane by lane from the outside: a name covers the legs behind it, never a line in front.
  const branches = [...career.branches].sort((a, b) => a.lane - b.lane || a.start - b.start);
  return (
    <div aria-hidden="true" className="relative" style={{ height: main + 42 }}>
      <Box
        className="w-0.5 bg-line"
        style={{ left: `calc(${percent(career.today)} - 1px)`, top: 18, height: main - 18 }}
      />
      <Box
        className="top-0 -translate-x-1/2 text-[15px] leading-4 text-muted"
        style={{ left: percent(career.today) }}
      >
        today
      </Box>
      {branches.map((branch) => (
        <Branch key={branch.id} branch={branch} main={main} today={career.today} />
      ))}
      <Box
        className="left-0 rounded-full bg-ink"
        style={{ width: percent(career.today), top: main - LINE / 2, height: LINE }}
      />
      {career.pushes.map((at) => (
        <Station key={at} at={at} y={main} size="small" className="border-ink" />
      ))}
      {career.years.map(({ year, at }) => (
        <Box
          key={year}
          className="-translate-x-1/2 text-[15px] leading-5 text-muted"
          style={{ left: percent(at), top: main + 18 }}
        >
          {year}
        </Box>
      ))}
    </div>
  );
}

function Branch({ branch, main, today }: { branch: CareerBranch; main: number; today: number }) {
  const { start, end, running, joined, continues, name } = branch;
  const y = heightOf(branch.lane);
  const solidEnd = running ? today : end;
  const leftLeg = !joined;
  const rightLeg = !continues && !running;
  const wider = (leftLeg ? LINE / 2 : 0) + (rightLeg ? LINE / 2 : 0);
  return (
    <div data-hue={branch.hue}>
      <Box
        className="border-0 border-hue"
        style={{
          left: `calc(${percent(start)} - ${leftLeg ? LINE / 2 : 0}px)`,
          width: `calc(${percent(solidEnd - start)} + ${wider}px)`,
          top: y - LINE / 2,
          // One pixel into the foot: pieces that only touch show a hairline on paper and at 125 %. And one more,
          // which clipPath cuts off again: along the open end of a rounded border Chrome draws a pale line.
          height: main - y - RADIUS + LINE / 2 + 2,
          clipPath: 'inset(-1px -1px 1px)',
          borderTopWidth: LINE,
          borderLeftWidth: leftLeg ? LINE : 0,
          borderRightWidth: rightLeg ? LINE : 0,
          borderTopLeftRadius: leftLeg ? CORNER : 0,
          borderTopRightRadius: rightLeg ? CORNER : 0,
        }}
      />
      {leftLeg && <Foot at={start} main={main} side="left" />}
      {rightLeg && <Foot at={end} main={main} side="right" />}
      {running && end > today + 0.03 && (
        // The expected end: dashes without a length, with round ends. A line, because a gradient is printed as a
        // coarse picture.
        <svg
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray="0 16"
          className="absolute h-1.5 overflow-visible stroke-hue"
          style={{
            left: `calc(${percent(today)} + 18px)`,
            width: `calc(${percent(end - today)} - 18px)`,
            top: y - 3,
          }}
        >
          <line x1="3" y1="3" x2="100%" y2="3" />
        </svg>
      )}
      {running && <Station at={today} y={y} size="large" className="border-hue" />}
      {joined && <Station at={start} y={y} size="small" className="border-ink" />}
      {name && (
        <Box
          className="bg-canvas text-[16px] leading-5 whitespace-nowrap"
          style={
            name.level === 'above'
              ? { left: `calc(${percent(name.at)} + ${name.offset}px)`, top: y - 34 }
              : { right: `calc(${percent(1 - name.at)} + ${name.offset}px)`, top: y - 10 }
          }
        >
          <b>{branch.title}</b>
          {name.withPlace && <span className="text-muted"> {branch.place}</span>}
        </Box>
      )}
    </div>
  );
}

/** Where a branch leaves the main line, or comes back to it. */
function Foot({ at, main, side }: { at: number; main: number; side: 'left' | 'right' }) {
  const left = side === 'left';
  return (
    <svg
      width={CORNER}
      height={CORNER}
      fill="none"
      strokeWidth={LINE}
      className="absolute stroke-hue"
      style={{
        top: main - RADIUS,
        left: `calc(${percent(at)} - ${left ? RADIUS : LINE / 2}px)`,
      }}
    >
      <path
        d={
          left
            ? `M0 ${RADIUS}A${RADIUS} ${RADIUS} 0 0 0 ${RADIUS} 0`
            : `M${LINE / 2} 0A${RADIUS} ${RADIUS} 0 0 0 ${CORNER} ${RADIUS}`
        }
      />
    </svg>
  );
}

/** Large: where someone is today. Small: a change of job, or the last push to a project. */
function Station({
  at,
  y,
  size,
  className,
}: {
  at: number;
  y: number;
  size: 'large' | 'small';
  className: string;
}) {
  const width = size === 'large' ? 24 : 20;
  return (
    <Box
      className={`rounded-full bg-canvas ${className}`}
      style={{
        left: `calc(${percent(at)} - ${width / 2}px)`,
        top: y - width / 2,
        width,
        height: width,
        borderWidth: size === 'large' ? 6 : 5,
      }}
    />
  );
}

function Box({
  className,
  style,
  children,
}: {
  className: string;
  style: CSSProperties;
  children?: ReactNode;
}) {
  return (
    <div className={`absolute ${className}`} style={style}>
      {children}
    </div>
  );
}
