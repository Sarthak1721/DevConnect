'use client';

import type { AuthUser } from '@devconnect/shared';
import Link from 'next/link';
import { type FormEvent, useLayoutEffect, useRef, useState } from 'react';
import { Avatar } from '@/components/ui/avatar';
import { Button, linkClass } from '@/components/ui/button';
import { LineItem } from '@/components/ui/line-item';
import { useImageDraft } from '@/hooks/use-image-draft';
import { hueOf } from '@/lib/hues';
import { newImage } from '@/lib/image-draft';
import { createPost } from '@/lib/posts-api';
import { PostTextField } from './post-text-field';
import {
  contentProblem,
  imageGoneMessage,
  postErrorMessage,
  usePostCache,
} from './use-post-mutations';

/**
 * Writing a post: the first station of the feed's line. The text and the image are cleared only after the API
 * has stored them, so they survive a failed request. Post waits for an image that is still uploading. "Posted."
 * is announced in a live region, with a link to the post: the author's own posts aren't in their feed, so
 * without it a new post would seem lost.
 */
export function PostComposer({ user }: { user: AuthUser }) {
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
    <LineItem as="div" hue={hueOf(user.username)} size="post" node={<Avatar person={user} />}>
      <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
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
          image={image}
          imageProblem={imageProblem}
        >
          {/* "Post" again as soon as the post is there, but disabled until the cached pages know it. */}
          <Button type="submit" variant="primary" size="small" disabled={busy !== null}>
            {busy === 'uploading'
              ? 'Uploading image…'
              : busy === 'posting' && !postedId
                ? 'Posting…'
                : 'Post'}
          </Button>
        </PostTextField>
        {/* Always there, for screen readers; an empty one takes no gap. */}
        <div className="has-[p:empty]:-mt-3">
          <p role="status" className="font-semibold text-success">
            {postedId && (
              <>
                Posted.{' '}
                <Link href={`/p/${postedId}`} className={linkClass}>
                  View your post
                </Link>
              </>
            )}
          </p>
        </div>
      </form>
    </LineItem>
  );
}
