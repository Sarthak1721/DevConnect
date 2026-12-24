'use client';

import { countCharacters, IMAGE_ALT_MAX_LENGTH } from '@devconnect/shared';
import Image from 'next/image';
import { type ChangeEvent, useId, useRef } from 'react';
import type { ImageDraftControls } from '@/hooks/use-image-draft';
import { postImageLoader } from '@/lib/image-loader';
import { IMAGE_ACCEPT } from '@/lib/shrink-image';

const BUTTON =
  'rounded-md border border-line px-3 py-1 text-sm font-medium hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60';

/**
 * A post's image while it's written or edited: choose, preview, describe, remove. Choosing a file
 * starts the upload at once, so writing goes on meanwhile. A missing description gets a reminder
 * and never blocks the post.
 */
export function ImageField({
  controls,
  disabled,
}: {
  controls: ImageDraftControls;
  disabled: boolean;
}) {
  const { draft, choose, retry, describe, remove } = controls;
  const inputRef = useRef<HTMLInputElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const altRef = useRef<HTMLTextAreaElement>(null);
  const altId = useId();

  function onChoose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ''; // so that choosing the same file again counts as a change
    if (!file) return;
    choose(file);
    // The button that was used is gone: go on with the description.
    requestAnimationFrame(() => altRef.current?.focus());
  }

  function onRemove() {
    remove();
    requestAnimationFrame(() => addRef.current?.focus());
  }

  // A file that can't be read or was refused has nothing to show or describe.
  const refused = draft.status === 'failed' && !draft.canRetry;
  const alt = draft.status === 'none' ? '' : draft.alt;
  const altLength = countCharacters(alt.trim());

  return (
    <div role="group" aria-label="Image" className="space-y-3">
      <input ref={inputRef} type="file" accept={IMAGE_ACCEPT} onChange={onChoose} hidden />

      {draft.status !== 'none' && !refused && (
        <>
          <div className="relative h-48 overflow-hidden rounded-md border border-line bg-canvas">
            <Image
              loader={postImageLoader}
              src={draft.status === 'existing' ? draft.image.url : draft.previewUrl}
              alt="The chosen image"
              fill
              sizes="100vw"
              className="object-contain"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={altId} className="text-sm font-medium">
              Image description
            </label>
            <textarea
              id={altId}
              ref={altRef}
              rows={2}
              value={alt}
              onChange={(event) => describe(event.target.value)}
              disabled={disabled}
              placeholder="Describe the image for people who can't see it"
              aria-describedby={`${altId}-hint`}
              className="block w-full rounded-md border border-line bg-surface px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            />
            <p id={`${altId}-hint`} className="text-sm text-muted">
              {altLength === 0 ? (
                'No description yet. People who use a screen reader will only hear that there is an image.'
              ) : (
                <span className={altLength > IMAGE_ALT_MAX_LENGTH ? 'text-danger' : undefined}>
                  {altLength} / {IMAGE_ALT_MAX_LENGTH}
                </span>
              )}
            </p>
          </div>
        </>
      )}

      {draft.status === 'failed' && (
        <p role="alert" className="text-sm text-danger">
          {draft.problem}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {(draft.status === 'none' || refused) && (
          <button
            ref={addRef}
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={disabled}
            className={BUTTON}
          >
            {refused ? 'Choose another image' : 'Add image'}
          </button>
        )}
        {draft.status === 'failed' && draft.canRetry && (
          <button type="button" onClick={retry} disabled={disabled} className={BUTTON}>
            Try again
          </button>
        )}
        {draft.status !== 'none' && (
          <button type="button" onClick={onRemove} disabled={disabled} className={BUTTON}>
            Remove image
          </button>
        )}
        <p role="status" className="text-sm text-muted">
          {draft.status === 'uploading' && 'Uploading image…'}
          {draft.status === 'ready' && 'Image uploaded.'}
        </p>
      </div>
    </div>
  );
}
