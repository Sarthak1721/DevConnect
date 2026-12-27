import { ImageResponse } from 'next/og';
import { CANVAS, HUE_COLORS, INK } from '@/lib/server/share/colors';

export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

/** For an iPhone's home screen, which can't use icon.svg: the same drawing, once, during the build. */
export default function AppleIcon() {
  const branch = HUE_COLORS.coral.hue;
  return new ImageResponse(
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '100%',
        height: '100%',
        background: CANVAS,
      }}
    >
      <svg
        width="120"
        height="120"
        viewBox="0 0 32 32"
        fill="none"
        strokeWidth="5"
        strokeLinecap="round"
      >
        <path d="M8.5 4v24" stroke={INK} />
        <path d="M8.5 23v-1.5a6.5 6.5 0 0 1 6.5-6.5h2a6.5 6.5 0 0 0 6.5-6.5v-1" stroke={branch} />
        <circle cx="23.5" cy="6.5" r="4.5" fill={branch} />
      </svg>
    </div>,
    size,
  );
}
