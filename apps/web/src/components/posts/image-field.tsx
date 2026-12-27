'use client';

import { countCharacters, IMAGE_ALT_MAX_LENGTH } from '@devconnect/shared';
import Image from 'next/image';
import { type Ref, useId, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icons';
import type { ImageDraftControls } from '@/hooks/use-image-draft';
import { postImageLoader } from '@/lib/image-loader';
import { IMAGE_ACCEPT } from '@/lib/shrink-image';
import { toolClass, toolNameClass } from './tool';

/** "Picture", in the row under the text: asks for a file. Another file takes the place of the first one. */
export function PictureButton({
  ref,
  disabled,
  onChoose,
}: {
  ref: Ref<HTMLButtonElement>;
  disabled: boolean;
  onChoose: (file: Blob) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept={IMAGE_ACCEPT}
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = ''; // so that choosing the same file again counts as a change
          if (file) onChoose(file);
        }}
      />
      <button
        ref={ref}
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={disabled}
        className={toolClass}
      >
        <Icon name="picture" size={18} />
        <span className={toolNameClass}>Picture</span>
      </button>
    </>
  );
}

/**
 * A post's picture while it's written or edited: seen, described, removed. Choosing a file starts the upload at
 * once, so writing goes on meanwhile. A missing description gets a reminder and never blocks the post.
 */
export function ImageField({
  controls,
  disabled,
  altRef,
  onRemoved,
}: {
  controls: ImageDraftControls;
  disabled: boolean;
  altRef: Ref<HTMLTextAreaElement>;
  /** The button that was used is gone: the focus needs another place. */
  onRemoved: () => void;
}) {
  const { draft, retry, describe, remove } = controls;
  const altId = useId();

  // A file that can't be read or was refused has nothing to show or describe.
  const refused = draft.status === 'failed' && !draft.canRetry;
  const alt = draft.status === 'none' ? '' : draft.alt;
  const altLength = countCharacters(alt.trim());

  return (
    // Without a picture only the status is here, out of the layout: a screen reader has to know it before it speaks.
    <div
      role="group"
      aria-label="Image"
      className={draft.status === 'none' ? 'sr-only' : 'flex flex-col gap-3'}
    >
      {draft.status !== 'none' && !refused && (
        <>
          <div className="relative h-48 overflow-hidden rounded-2xl bg-surface">
            <Image
              loader={postImageLoader}
              src={draft.status === 'existing' ? draft.image.url : draft.previewUrl}
              alt="The chosen image"
              fill
              sizes="100vw"
              className="object-contain"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={altId} className="font-semibold">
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
              className="block w-full rounded-[14px] border-2 border-edge bg-canvas px-4 py-2.5 placeholder:text-muted"
            />
            <p id={`${altId}-hint`} className="text-small text-muted">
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
        <p role="alert" className="font-medium text-danger">
          {draft.problem}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {draft.status === 'failed' && draft.canRetry && (
          <Button size="small" onClick={retry} disabled={disabled}>
            Try again
          </Button>
        )}
        {draft.status !== 'none' && (
          <Button
            size="small"
            disabled={disabled}
            onClick={() => {
              remove();
              requestAnimationFrame(onRemoved);
            }}
          >
            Remove image
          </Button>
        )}
        <p role="status" className="text-small text-muted">
          {draft.status === 'uploading' && 'Uploading image…'}
          {draft.status === 'ready' && 'Image uploaded.'}
        </p>
      </div>
    </div>
  );
}
