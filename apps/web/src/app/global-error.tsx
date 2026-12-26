'use client';

import './globals.css';

/**
 * When even the root layout fails, or a page without an error.tsx of its own. It replaces the whole
 * document, so it brings <html>, <body> and the styles. Our own instead of Next.js' for the same reason
 * as not-found.tsx.
 */
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col">
        <title>Something went wrong · DevConnect</title>
        <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-6 py-16">
          <h1 className="text-3xl font-semibold tracking-tight">Something went wrong</h1>
          <p className="text-muted">
            This page couldn’t be shown. It’s our mistake, not yours. Trying again often helps.
          </p>
          <button
            type="button"
            onClick={() => retry()}
            className="self-start rounded-md bg-accent px-4 py-2 font-medium text-on-accent hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
