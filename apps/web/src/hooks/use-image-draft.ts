'use client';

import type { PostImage } from '@devconnect/shared';
import { useCallback, useRef, useState } from 'react';
import { ApiRequestError } from '@/lib/api-client';
import {
  type ImageDraft,
  type ImageDraftAction,
  checkImageDraft,
  imageDraftOf,
  reduceImageDraft,
} from '@/lib/image-draft';
import { uploadPostImage } from '@/lib/images-api';
import { ImageFileError, shrinkImage } from '@/lib/shrink-image';

export type ImageDraftControls = {
  draft: ImageDraft;
  choose: (file: Blob) => void;
  retry: () => void;
  describe: (alt: string) => void;
  remove: () => void;
  /** Starts over with this image, or none: after posting, or when the post was reloaded. */
  reset: (image: PostImage | null) => void;
  /** The API says the upload is gone; "Try again" then uploads the same file once more. */
  markGone: (problem: string) => void;
  /** Waits for a running upload, then says whether the post can be sent with this image. */
  whenReady: () => Promise<ReturnType<typeof checkImageDraft>>;
};

/** Another try can't help when the file itself was refused. */
function failureOf(error: unknown): { problem: string; canRetry: boolean } {
  if (error instanceof ImageFileError) return { problem: error.message, canRetry: false };
  if (error instanceof ApiRequestError) {
    return { problem: error.message, canRetry: ![400, 413, 415].includes(error.status) };
  }
  return { problem: 'The upload failed.', canRetry: true };
}

/**
 * The image of the composer and the post editor: the upload starts when a file is chosen.
 *
 * The preview's blob: address holds the file in memory until it's released. That happens when the
 * image is removed or reset, not in an effect cleanup: Next only hides a page that is left
 * (<Activity>) and runs the cleanups, and the draft must still have its preview on the way back.
 */
export function useImageDraft(initial: PostImage | null): ImageDraftControls {
  const [draft, setDraft] = useState(() => imageDraftOf(initial));
  // The same state, readable at once by the async code below (a render's `draft` is a snapshot).
  const latest = useRef(draft);
  const running = useRef<{ promise: Promise<void>; abort: AbortController } | null>(null);
  const attempts = useRef(0);

  const apply = useCallback((action: ImageDraftAction) => {
    latest.current = reduceImageDraft(latest.current, action);
    setDraft(latest.current);
  }, []);

  const upload = useCallback(
    (file: Blob, attempt: number) => {
      const abort = new AbortController();
      const promise = shrinkImage(file)
        .then((small) => uploadPostImage(small, abort.signal))
        .then(({ id }) => apply({ type: 'uploaded', attempt, uploadId: id }))
        // After an abort this changes nothing: the draft has moved on (see `attempt`).
        .catch((error: unknown) => apply({ type: 'failed', attempt, ...failureOf(error) }));
      running.current = { promise, abort };
    },
    [apply],
  );

  /** Stops a running upload and frees the preview. */
  const release = useCallback(() => {
    running.current?.abort.abort();
    running.current = null;
    if ('previewUrl' in latest.current) URL.revokeObjectURL(latest.current.previewUrl);
  }, []);

  const choose = useCallback(
    (file: Blob) => {
      release();
      attempts.current += 1;
      const attempt = attempts.current;
      apply({ type: 'choose', file, previewUrl: URL.createObjectURL(file), attempt });
      upload(file, attempt);
    },
    [apply, release, upload],
  );

  const retry = useCallback(() => {
    if (latest.current.status !== 'failed') return;
    attempts.current += 1;
    apply({ type: 'retry', attempt: attempts.current });
    upload(latest.current.file, attempts.current);
  }, [apply, upload]);

  const describe = useCallback((alt: string) => apply({ type: 'describe', alt }), [apply]);

  const remove = useCallback(() => {
    release();
    apply({ type: 'remove' });
  }, [apply, release]);

  const reset = useCallback(
    (image: PostImage | null) => {
      release();
      apply({ type: 'reset', image });
    },
    [apply, release],
  );

  const markGone = useCallback((problem: string) => apply({ type: 'gone', problem }), [apply]);

  const whenReady = useCallback(async () => {
    await running.current?.promise;
    return checkImageDraft(latest.current);
  }, []);

  return { draft, choose, retry, describe, remove, reset, markGone, whenReady };
}
