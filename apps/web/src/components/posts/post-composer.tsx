'use client';

import Link from 'next/link';
import { type FormEvent, useLayoutEffect, useRef, useState } from 'react';
import { createPost } from '@/lib/posts-api';
import { PostTextField } from './post-text-field';
import { contentProblem, postErrorMessage, usePostCache } from './use-post-mutations';

/**
 * Writing a post. The text is cleared only after the API has stored it, so it survives a failed
 * request. "Posted." is announced in a live region, with a link to the post: the author's own posts
 * aren't in their feed, so without it a new post would seem lost.
 */
export function PostComposer() {
  const { afterCreate } = usePostCache();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [content, setContent] = useState('');
  const [error, setError] = useState<string>();
  const [postedId, setPostedId] = useState<string>();
  const [busy, setBusy] = useState(false);

  // Next keeps a page's state when you leave it (React's <Activity> hides it and runs effect
  // cleanups). Without this, "Posted." would still be here on the way back, linking to a post that
  // may be deleted by then. The draft is kept on purpose.
  useLayoutEffect(() => () => setPostedId(undefined), []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setPostedId(undefined);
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
      setPostedId(post.id);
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
          if (postedId) setPostedId(undefined);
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
          {postedId && (
            <>
              Posted.{' '}
              <Link href={`/p/${postedId}`} className="font-medium underline underline-offset-4">
                View your post
              </Link>
            </>
          )}
        </p>
      </div>
    </form>
  );
}
