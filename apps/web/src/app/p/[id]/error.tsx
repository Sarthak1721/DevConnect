'use client';

import { PageFailure } from '@/components/ui/page-failure';

/**
 * Shown when the post couldn't be loaded (API down, timeout). The error isn't cached, so
 * "Try again" (retry) really fetches again. No error detail is shown: it could reveal internals.
 */
export default function PostError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <PageFailure title="This post couldn't be loaded" retry={() => retry()}>
      DevConnect may be waking up after a quiet spell. Please try again in a moment.
    </PageFailure>
  );
}
