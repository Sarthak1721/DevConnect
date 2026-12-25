'use client';

import Link from 'next/link';
import { type FormEvent, useLayoutEffect, useRef, useState } from 'react';
import { useImageDraft } from '@/hooks/use-image-draft';
import { newImage } from '@/lib/image-draft';
import { createPost } from '@/lib/posts-api';
import { ImageField } from './image-field';
import { PostTextField } from './post-text-field';
import {
  contentProblem,
  imageGoneMessage,
  postErrorMessage,
  usePostCache,
} from './use-post-mutations';

/**
 * Writing a post. The text and the image are cleared only after the API has stored them, so they
 * survive a failed request. Post waits for an image that is still uploading. "Posted." is announced in a live region, with a link to the post: the author's own posts
 * aren't in their feed, so without it a new post would seem lost.
 */
export function PostComposer() {
  const { afterCreate } = usePostCache();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [content, setContent] = useState('');
  const [error, setError] = useState<string>();
  const [postedId, setPostedId] = useState<string>();
  const [busy, setBusy] = useState<'uploading' | 'posting' | null>(null);
  const image = useImageDraft(null);
  const [imageProblem, setImageProblem] = useState<string>();

  // Next keeps a page's state when you leave it (React's <Activity> hides it and runs effect
  // cleanups). Without this, "Posted." would still be here on the way back, linking to a post that
  // may be deleted by then. The draft is kept on purpose.
  useLayoutEffect(() => () => setPostedId(undefined), []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setPostedId(undefined);
    setImageProblem(undefined);
    const problem = contentProblem(content);
    if (problem) {
      setError(problem);
      textareaRef.current?.focus();
      return;
    }
    setError(undefined);
    setBusy('uploading');
    const ready = await image.whenReady();
    if (!ready.ok) {
      setImageProblem(ready.problem);
      setBusy(null);
      return;
    }
    setBusy('posting');
    try {
      const post = await createPost({ content, image: newImage(ready.draft) });
      setContent('');
      image.reset(null);
      setPostedId(post.id);
      await afterCreate(post);
    } catch (caught) {
      const gone = imageGoneMessage(caught);
      if (gone) {
        image.markGone(gone);
      } else {
        setError(postErrorMessage(caught));
        textareaRef.current?.focus();
      }
    }
    setBusy(null);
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
        disabled={busy !== null}
        textareaRef={textareaRef}
      />
      <ImageField controls={image} disabled={busy !== null} />
      {imageProblem && (
        <p role="alert" className="text-sm text-danger">
          {imageProblem}
        </p>
      )}
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={busy !== null}
          className="rounded-md bg-accent px-4 py-2 font-medium text-on-accent hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
        >
          {busy === 'uploading' ? 'Uploading image…' : busy === 'posting' ? 'Posting…' : 'Post'}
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
