'use client';

import { type FormEvent, useRef, useState } from 'react';
import { createPost } from '@/lib/posts-api';
import { PostTextField } from './post-text-field';
import { contentProblem, postErrorMessage, usePostCache } from './use-post-mutations';

/**
 * Writing a post. The text is cleared only after the API has stored it, so it survives a failed
 * request; "Posted." is announced in a live region, and the post appears at the top of the list
 * below at once (usePostCache).
 */
export function PostComposer() {
  const { afterCreate } = usePostCache();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [content, setContent] = useState('');
  const [error, setError] = useState<string>();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setStatus('');
    const problem = contentProblem(content);
    if (problem) {
      setError(problem);
      textareaRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const post = await createPost(content);
      setContent('');
      setStatus('Posted.');
      await afterCreate(post);
    } catch (caught) {
      setError(postErrorMessage(caught));
      textareaRef.current?.focus();
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      <PostTextField
        label="New post"
        value={content}
        onChange={(value) => {
          setContent(value);
          if (status) setStatus('');
        }}
        error={error}
        disabled={busy}
        textareaRef={textareaRef}
      />
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={busy}
          className="rounded-md bg-accent px-4 py-2 font-medium text-white hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
        >
          {busy ? 'Posting…' : 'Post'}
        </button>
        <p role="status" className="text-sm text-success">
          {status}
        </p>
      </div>
    </form>
  );
}
