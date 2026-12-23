'use client';

import { countCharacters, POST_MAX_LENGTH } from '@devconnect/shared';
import { type Ref, useId, useState } from 'react';
import { PostContent } from './post-content';

const FORMAT = new Intl.NumberFormat('en-US');

/**
 * The post text field, shared by the composer, the inline editor and the comment composers: a
 * labelled textarea, a counter in code points (what the limit counts: an emoji is one), and
 * Write / Preview. The limit is a prop: 3,000 for posts (the default), 1,000 for comments.
 * Preview renders with the same component as the published post, so what you see is what you get.
 */
export function PostTextField({
  label,
  value,
  onChange,
  error,
  disabled,
  autoFocus,
  textareaRef,
  maxLength = POST_MAX_LENGTH,
  placeholder = 'What are you building? Wrap code in ``` lines, or `inline` backticks.',
  rows = 6,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  textareaRef?: Ref<HTMLTextAreaElement>;
  /** The most characters (code points) allowed; the counter turns red above it. */
  maxLength?: number;
  placeholder?: string;
  rows?: number;
}) {
  const [mode, setMode] = useState<'write' | 'preview'>('write');
  const id = useId();
  const count = countCharacters(value);
  const over = count > maxLength;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <div className="flex gap-1 text-sm" role="group" aria-label="Editor view">
          {(['write', 'preview'] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={mode === option}
              onClick={() => setMode(option)}
              className={`rounded px-2 py-0.5 capitalize focus-visible:outline-2 focus-visible:outline-accent ${
                mode === option ? 'bg-line font-medium' : 'text-muted hover:text-ink'
              }`}
            >
              {option}
            </button>
          ))}
        </div>
      </div>

      {/* The textarea stays mounted (only hidden) in Preview, so its text and cursor survive. */}
      <textarea
        id={id}
        ref={textareaRef}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        autoFocus={autoFocus}
        rows={rows}
        hidden={mode === 'preview'}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-count${error ? ` ${id}-error` : ''}`}
        placeholder={placeholder}
        className={`block w-full rounded-md border bg-surface px-3 py-2 font-mono text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
          error ? 'border-danger' : 'border-line'
        }`}
      />
      {mode === 'preview' && (
        <div className="min-h-24 rounded-md border border-dashed border-line px-3 py-2">
          {value.trim() ? (
            <PostContent content={value} />
          ) : (
            <p className="text-sm text-muted">Nothing to preview yet.</p>
          )}
        </div>
      )}

      <div className="flex justify-between gap-3 text-sm">
        <p id={`${id}-error`} className="text-danger">
          {error}
        </p>
        <p id={`${id}-count`} className={over ? 'font-medium text-danger' : 'text-muted'}>
          {FORMAT.format(count)} / {FORMAT.format(maxLength)}
        </p>
      </div>
    </div>
  );
}
