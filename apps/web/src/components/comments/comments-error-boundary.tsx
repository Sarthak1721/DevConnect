'use client';

import { catchError, type ErrorInfo } from 'next/error';

/**
 * The comments section's own error boundary (Next's catchError): if the comments can't be loaded
 * (API down, timeout), only this section shows an error, and the post above stays visible
 * instead of the route's error.tsx replacing the page. The failed fetch was never cached, so
 * "Try again" (retry) really asks again. No error detail is shown: it could reveal internals.
 */
function CommentsError(_props: object, { retry }: ErrorInfo) {
  return (
    <section id="comments" aria-labelledby="comments-error-heading" className="space-y-3">
      <h2 id="comments-error-heading" className="text-xl font-semibold tracking-tight">
        Comments
      </h2>
      <p role="alert" className="text-muted">
        Comments couldn&apos;t be loaded. DevConnect may be waking up after a quiet spell.
      </p>
      <button
        type="button"
        onClick={() => retry()}
        className="rounded-md border border-line px-4 py-2 text-sm font-medium hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent"
      >
        Try again
      </button>
    </section>
  );
}

export const CommentsErrorBoundary = catchError(CommentsError);
