'use client';

import { type Comment, COMMENT_MAX_LENGTH } from '@devconnect/shared';
import { type FormEvent, useRef, useState } from 'react';
import { PostTextField } from '@/components/posts/post-text-field';
import { createComment } from '@/lib/comments-api';
import { commentErrorMessage, commentProblem } from './use-comment-actions';

const PRIMARY =
  'rounded-md bg-accent px-3 py-1 text-sm font-medium text-on-accent hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60';
const SECONDARY =
  'rounded-md border border-line px-3 py-1 text-sm font-medium hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60';

/**
 * Writing a comment, or a reply (with parentId). The post format with Write / Preview, limited to
 * 1,000 characters. The text is cleared only after the API stored it, so a failed request loses
 * nothing.
 */
export function CommentComposer({
  postId,
  parentId,
  label,
  submitLabel,
  autoFocus,
  onPosted,
  onCancel,
}: {
  postId: string;
  parentId?: string;
  label: string;
  submitLabel: string;
  autoFocus?: boolean;
  onPosted: (comment: Comment) => void;
  /** Shown as a Cancel button (reply forms). */
  onCancel?: () => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [content, setContent] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problem = commentProblem(content);
    if (problem) {
      setError(problem);
      textareaRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const comment = await createComment(postId, content, parentId);
      setContent('');
      onPosted(comment);
    } catch (caught) {
      setError(commentErrorMessage(caught));
      textareaRef.current?.focus();
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="space-y-2" noValidate>
      <PostTextField
        label={label}
        value={content}
        onChange={setContent}
        error={error}
        disabled={busy}
        autoFocus={autoFocus}
        textareaRef={textareaRef}
        maxLength={COMMENT_MAX_LENGTH}
        placeholder="Add to the discussion. Wrap code in ``` lines, or `inline` backticks."
        rows={parentId ? 3 : 4}
      />
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={PRIMARY}>
          {busy ? 'Posting…' : submitLabel}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} disabled={busy} className={SECONDARY}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
