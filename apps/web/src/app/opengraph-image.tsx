import type { Hue } from '@/lib/hues';
import { HUE_COLORS } from '@/lib/server/share/colors';
import { SHARE_SIZE, sharePicture } from '@/lib/server/share/picture';

export const alt = 'DevConnect, a home for developers to show their work';
export const size = SHARE_SIZE;
export const contentType = 'image/png';

/** The start page's lines, from the outside. */
const LINES: Hue[] = ['coral', 'blue', 'amber', 'green', 'violet'];

/** For the start page, and for every page without a picture of its own. Drawn once, during the build. */
export default function SitePicture() {
  return sharePicture(
    <>
      <svg
        width="1200"
        height="630"
        viewBox="0 0 1200 630"
        fill="none"
        strokeWidth={14}
        style={{ position: 'absolute', left: 0, top: 0 }}
      >
        {LINES.map((hue, index) => {
          const radius = 60 + (LINES.length - 1 - index) * 26;
          const x = 820 + index * 26;
          const y = 90 + index * 26;
          return (
            <path
              key={hue}
              stroke={HUE_COLORS[hue].hue}
              d={`M1200 ${y}H${x + radius}A${radius} ${radius} 0 0 0 ${x} ${y + radius}V630`}
            />
          );
        })}
      </svg>
      <div style={{ position: 'absolute', left: 72, top: 64, fontSize: 38, fontWeight: 800 }}>
        DevConnect
      </div>
      <div
        style={{
          position: 'absolute',
          left: 72,
          bottom: 64,
          width: 720,
          fontSize: 96,
          fontWeight: 800,
          letterSpacing: '-0.045em',
          lineHeight: 0.98,
        }}
      >
        A home for developers to show their work
      </div>
    </>,
  );
}
