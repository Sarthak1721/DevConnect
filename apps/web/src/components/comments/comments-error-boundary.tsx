'use client';

import { catchError, type ErrorInfo } from 'next/error';
import { Failure } from '@/components/ui/failure';
import { COMMENTS_FRAME } from './comments-frame';

/**
 * The comments section's own error boundary (Next's catchError): if the comments can't be loaded
 * (API down, timeout), only this section shows an error, and the post above stays visible
 * instead of the route's error.tsx replacing the page. The failed fetch was never cached, so
 * "Try again" (retry) really asks again. No error detail is shown: it could reveal internals.
 */
function CommentsError(_props: object, { retry }: ErrorInfo) {
  return (
    <section id="comments" aria-labelledby="comments-error-heading" className={COMMENTS_FRAME}>
      <h2 id="comments-error-heading" className="mb-5 text-heading">
        Comments
      </h2>
      <Failure
        message="Comments couldn't be loaded. DevConnect may be waking up after a quiet spell."
        onRetry={() => retry()}
      />
    </section>
  );
}

export const CommentsErrorBoundary = catchError(CommentsError);
