import 'server-only';

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import type { ReactNode } from 'react';
import type { Hue } from '@/lib/hues';
import { CANVAS, HUE_COLORS, INK, MUTED, SURFACE } from './colors';

/** What every link preview asks for. */
export const SHARE_SIZE = { width: 1200, height: 630 };

/**
 * Next's file tracing sees this call and packs the folder into the function. Synchronous, because Next only
 * draws a picture during the build (the site's own) when nothing in it has to wait. It is 96 kB, once.
 */
const font = (file: string) => readFileSync(join(process.cwd(), 'src/fonts', file));

function loadFonts() {
  return [
    { name: 'Next', data: font('share-latin-400.ttf'), weight: 400 as const },
    { name: 'Next', data: font('share-latin-800.ttf'), weight: 800 as const },
    { name: 'Next Ext', data: font('share-latin-ext-400.ttf'), weight: 400 as const },
    { name: 'Next Ext', data: font('share-latin-ext-800.ttf'), weight: 800 as const },
  ];
}
let fonts: ReturnType<typeof loadFonts> | undefined;

export function sharePicture(content: ReactNode): ImageResponse {
  fonts ??= loadFonts();
  return new ImageResponse(
    <div
      style={{
        position: 'relative',
        display: 'flex',
        width: '100%',
        height: '100%',
        background: CANVAS,
        color: INK,
        fontFamily: 'Next, Next Ext',
      }}
    >
      {content}
    </div>,
    {
      ...SHARE_SIZE,
      fonts,
      // A minute, like other people's pages: a deleted account's picture mustn't live longer.
      headers: { 'cache-control': 'public, max-age=0, s-maxage=60, must-revalidate' },
    },
  );
}

/** The person's line with their initials on it, the content beside it, and the name of the site. */
export function PersonFrame({
  hue,
  initials,
  username,
  faceSize,
  faceTop,
  fork = false,
  children,
}: {
  hue: Hue;
  initials: string | null;
  username: string;
  faceSize: number;
  faceTop: number;
  /** The branch that stands for the comments under a post. */
  fork?: boolean;
  children: ReactNode;
}) {
  const colors = HUE_COLORS[hue];
  return (
    <>
      <svg
        width="1200"
        height="630"
        viewBox="0 0 1200 630"
        fill="none"
        stroke={colors.hue}
        strokeWidth={16}
        style={{ position: 'absolute', left: 0, top: 0 }}
      >
        <path d="M136 0V630" />
        {fork && <path d="M136 470v20a40 40 0 0 0 40 40h50" strokeLinecap="round" />}
      </svg>
      <div
        style={{
          position: 'absolute',
          left: 136 - faceSize / 2 - 12,
          top: faceTop - 12,
          width: faceSize + 24,
          height: faceSize + 24,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: 999,
          border: `12px solid ${CANVAS}`,
          background: colors.hue,
          color: colors.on,
          fontSize: faceSize * 0.4,
          fontWeight: 800,
        }}
      >
        {initials}
      </div>
      <div
        style={{
          position: 'absolute',
          left: 250,
          top: 0,
          width: 878,
          height: 530,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {children}
      </div>
      <div
        style={{
          position: 'absolute',
          left: 250,
          bottom: 54,
          width: 878,
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: 30,
        }}
      >
        <span style={{ fontWeight: 800 }}>DevConnect</span>
        <span style={{ color: MUTED }}>@{username}</span>
      </div>
    </>
  );
}

export function ShareChips({ labels }: { labels: string[] }) {
  return (
    // One row: what doesn't fit wraps into a second one, which nobody sees.
    <div
      style={{ display: 'flex', flexWrap: 'wrap', height: 56, overflow: 'hidden', marginTop: 34 }}
    >
      {labels.map((label) => (
        <span
          key={label}
          style={{
            display: 'flex',
            alignItems: 'center',
            height: 56,
            marginRight: 14,
            padding: '0 26px',
            borderRadius: 999,
            background: SURFACE,
            fontSize: 28,
          }}
        >
          {label}
        </span>
      ))}
    </div>
  );
}
