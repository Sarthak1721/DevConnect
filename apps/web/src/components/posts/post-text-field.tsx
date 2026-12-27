'use client';

import { countCharacters, POST_MAX_LENGTH } from '@devconnect/shared';
import { type ReactNode, type RefObject, useId, useRef, useState } from 'react';
import { Icon } from '@/components/ui/icons';
import type { ImageDraftControls } from '@/hooks/use-image-draft';
import { usePictureDrop } from '@/hooks/use-picture-drop';
import { formatNumber } from '@/lib/format-number';
import { CodePanel } from './code-panel';
import { ImageField, PictureButton } from './image-field';
import { PostContent } from './post-content';
import { toolClass, toolNameClass } from './tool';

/**
 * Writing a post, an edit or a comment: the text, and under it one row with Code, Picture, Preview, the counter
 * and the form's own buttons (`children`). The counter counts code points, as the limit does: an emoji is one.
 * Preview renders with the same component as the published post, so what you see is what you get.
 */
export function PostTextField({
  label,
  value,
  onChange,
  error,
  disabled = false,
  autoFocus,
  textareaRef,
  maxLength = POST_MAX_LENGTH,
  placeholder = 'What are you building?',
  rows = 2,
  image,
  imageDisabled = disabled,
  imageProblem,
  children,
}: {
  /** The field's name, for screen readers: what it is for can be seen. */
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  /** The most characters allowed; the counter turns red above it. */
  maxLength?: number;
  placeholder?: string;
  rows?: number;
  /** The post's picture. Comments have none. */
  image?: ImageDraftControls;
  imageDisabled?: boolean;
  imageProblem?: string;
  children: ReactNode;
}) {
  const [preview, setPreview] = useState(false);
  const id = useId();
  const ownRef = useRef<HTMLTextAreaElement>(null);
  const fieldRef = textareaRef ?? ownRef;
  const altRef = useRef<HTMLTextAreaElement>(null);
  const pictureRef = useRef<HTMLButtonElement>(null);
  const { hovering, zone, onPaste } = usePictureDrop(imageDisabled ? undefined : image?.choose);
  const count = countCharacters(value);

  return (
    // relative z-10: the panel of "Code" opens over the posts below, which come later on the page.
    <div
      {...zone}
      className={`@container relative z-10 flex flex-col gap-3 rounded-[14px] ${
        hovering ? 'outline-3 outline-offset-4 outline-focus outline-dashed' : ''
      }`}
    >
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      {/* The textarea stays mounted (only hidden) in Preview, so its text and cursor survive. Where the browser
          can, it grows with the text. */}
      <textarea
        id={id}
        ref={fieldRef}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onPaste={onPaste}
        disabled={disabled}
        autoFocus={autoFocus}
        rows={rows}
        hidden={preview}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-count${error ? ` ${id}-error` : ''}`}
        placeholder={placeholder}
        className={`field-sizing-content min-h-24 w-full rounded-[14px] border-2 bg-canvas px-4 py-2.5 not-[[hidden]]:block placeholder:text-muted ${
          error ? 'border-danger' : 'border-edge'
        }`}
      />
      {preview && (
        <div className="min-h-24 rounded-[14px] border-2 border-dashed border-line px-4 py-2.5">
          {value.trim() ? (
            <PostContent content={value} />
          ) : (
            <p className="text-muted">Nothing to preview yet.</p>
          )}
        </div>
      )}
      {error && (
        <p id={`${id}-error`} className="font-medium text-danger">
          {error}
        </p>
      )}

      {image && (
        <ImageField
          controls={image}
          disabled={imageDisabled}
          altRef={altRef}
          onRemoved={() => pictureRef.current?.focus()}
        />
      )}
      {imageProblem && (
        <p role="alert" className="font-medium text-danger">
          {imageProblem}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <CodePanel fieldRef={fieldRef} disabled={disabled || preview} />
        {image && (
          <PictureButton
            ref={pictureRef}
            disabled={imageDisabled}
            onChoose={(file) => {
              image.choose(file);
              // Once it's there: go on with the description.
              requestAnimationFrame(() => altRef.current?.focus());
            }}
          />
        )}
        <button
          type="button"
          aria-pressed={preview}
          onClick={() => setPreview((before) => !before)}
          className={toolClass}
        >
          <Icon name="preview" size={18} />
          <span className={toolNameClass}>Preview</span>
        </button>
        <div className="ml-auto flex items-center gap-2">
          <p
            id={`${id}-count`}
            className={`text-small whitespace-nowrap ${
              count > maxLength ? 'font-semibold text-danger' : 'text-muted'
            }`}
          >
            {formatNumber(count)} / {formatNumber(maxLength)}
          </p>
          {children}
        </div>
      </div>
    </div>
  );
}
