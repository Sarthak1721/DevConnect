'use client';

import { useLayoutEffect } from 'react';
import { PageFailure } from '@/components/ui/page-failure';
import { applyTheme } from '@/lib/theme';
import { latin, latinExt, mono } from './fonts';
import './globals.css';

/**
 * When even the root layout fails, or a page without an error.tsx of its own. It replaces the whole
 * document, so it brings <html>, <body>, the fonts and the styles. Our own instead of Next.js' for the same
 * reason as not-found.tsx.
 */
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  // The layout's start script is gone with the layout, and a <script> that React adds later doesn't run.
  useLayoutEffect(applyTheme, []);
  return (
    <html
      lang="en"
      className={`${latin.variable} ${latinExt.variable} ${mono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="flex min-h-full flex-col">
        <title>Something went wrong · DevConnect</title>
        <PageFailure title="Something went wrong" retry={() => retry()}>
          This page couldn’t be shown. It’s our mistake, not yours. Trying again often helps.
        </PageFailure>
      </body>
    </html>
  );
}
