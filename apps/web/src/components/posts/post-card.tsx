'use client';

import type { Post } from '@devconnect/shared';
import Link from 'next/link';
import { type Ref, useState } from 'react';
import { Avatar } from '@/components/ui/avatar';
import { useImageDraft } from '@/hooks/use-image-draft';
import { useSession } from '@/hooks/use-session';
import { ApiRequestError } from '@/lib/api-client';
import { imageChange } from '@/lib/image-draft';
import { overlayPostState, type Viewer } from '@/lib/post-states-api';
import { deletePost, fetchPost, updatePost } from '@/lib/posts-api';
import { formatUtcDateTime } from '@/lib/profile-format';
import { ImageField } from './image-field';
import { LikeButton } from './like-button';
import { PostContent } from './post-content';
import { PostImage } from './post-image';
import { PostTextField } from './post-text-field';
import {
  contentProblem,
  imageGoneMessage,
  postErrorMessage,
  usePostCache,
} from './use-post-mutations';

const BUTTON =
  'rounded-md border border-line px-3 py-1 text-sm font-medium hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60';

/**
 * One post. The page around it is the same cached HTML for everyone: Like, Edit and Delete are
 * decided here, in the browser, from the session. On the server (and while the session loads) useSession
 * reports "loading", so the cached HTML never contains them.
 *
 * Times are shown in UTC (formatUtcDateTime): the same text on the server and in every browser,
 * and nothing relative ("2 hours ago") that a cached page would get wrong.
 */
export function PostCard({
  post,
  viewer,
  onSaved,
  onDeleted,
  onDeleteFinished,
  articleRef,
}: {
  post: Post;
  /** The viewer's likes and live counts, laid over the cached ones (hooks/use-post-states.ts). */
  viewer: Viewer;
  /** Called with the saved post after an edit (or a reload after a conflict). */
  onSaved?: (post: Post) => void;
  /** Called as soon as the API has deleted the post: a list chooses where focus goes next. */
  onDeleted?: (id: string) => void;
  /**
   * Called after the caches have caught up too (the tab's lists, then the server's pages through
   * refreshPostPages): /p/<id> leaves for the author's profile only then, so the profile can't
   * show the deleted post.
   */
  onDeleteFinished?: (id: string) => void;
  articleRef?: Ref<HTMLElement>;
}) {
  const session = useSession();
  const isOwner =
    session.status === 'authenticated' && session.user.username === post.author.username;
  const [editing, setEditing] = useState(false);

  return (
    <article
      ref={articleRef}
      tabIndex={-1}
      aria-labelledby={`post-${post.id}-author`}
      className="space-y-3 rounded-lg border border-line bg-surface p-4 focus-visible:outline-2 focus-visible:outline-accent"
    >
      <header className="flex items-center gap-3 text-sm">
        <Avatar person={post.author} size={40} />
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
          <Link
            id={`post-${post.id}-author`}
            href={`/u/${post.author.username}`}
            className="min-w-0 font-medium break-words hover:underline"
          >
            {post.author.name} <span className="font-mono text-muted">@{post.author.username}</span>
          </Link>
          <Link href={`/p/${post.id}`} className="text-muted hover:underline">
            <time dateTime={post.createdAt}>{formatUtcDateTime(post.createdAt)}</time>
          </Link>
          {post.editedAt && (
            <span className="text-muted">
              · edited <time dateTime={post.editedAt}>{formatUtcDateTime(post.editedAt)}</time>
            </span>
          )}
        </div>
      </header>

      {editing ? (
        <PostEditor
          post={post}
          onDone={(saved) => {
            setEditing(false);
            if (saved) onSaved?.(saved);
          }}
          onReloaded={(latest) => onSaved?.(latest)}
        />
      ) : (
        <>
          <PostContent content={post.content} />
          {post.image && <PostImage image={post.image} />}
        </>
      )}

      <footer className="flex flex-wrap items-center gap-3">
        <LikeButton post={post} viewer={viewer} />
        <CommentsLink postId={post.id} count={overlayPostState(post, viewer).commentCount} />
      </footer>

      {isOwner && !editing && (
        <OwnerActions
          post={post}
          onEdit={() => setEditing(true)}
          onDeleted={onDeleted}
          onDeleteFinished={onDeleteFinished}
        />
      )}
    </article>
  );
}

/** The comment count (replies included), linking to the post's comments. */
function CommentsLink({ postId, count }: { postId: string; count: number }) {
  return (
    <Link
      href={`/p/${postId}#comments`}
      className="text-sm text-muted hover:text-ink hover:underline"
    >
      {count} {count === 1 ? 'comment' : 'comments'}
    </Link>
  );
}

function OwnerActions({
  post,
  onEdit,
  onDeleted,
  onDeleteFinished,
}: {
  post: Post;
  onEdit: () => void;
  onDeleted?: (id: string) => void;
  onDeleteFinished?: (id: string) => void;
}) {
  const { afterDelete } = usePostCache();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function confirmDelete() {
    setBusy(true);
    setError(undefined);
    try {
      await deletePost(post.id);
    } catch (caught) {
      // Already gone (deleted in another tab): the outcome the author wanted.
      if (!(caught instanceof ApiRequestError && caught.status === 404)) {
        setError(postErrorMessage(caught));
        setBusy(false);
        return;
      }
    }
    onDeleted?.(post.id);
    await afterDelete(post.id); // the tab's lists, then (awaited) the server's cached pages
    onDeleteFinished?.(post.id);
  }

  return (
    <div className="space-y-2">
      {confirming ? (
        <div role="group" aria-label="Confirm delete" className="flex flex-wrap items-center gap-2">
          <span className="text-sm">Delete permanently? Its likes and comments go too.</span>
          <button
            type="button"
            onClick={confirmDelete}
            disabled={busy}
            autoFocus
            className={`${BUTTON} border-danger text-danger`}
          >
            {busy ? 'Deleting…' : 'Delete permanently'}
          </button>
          <button
            type="button"
            onClick={() => setConfirming(false)}
            disabled={busy}
            className={BUTTON}
          >
            Cancel
          </button>
        </div>
      ) : (
        <div className="flex gap-2">
          <button type="button" onClick={onEdit} className={BUTTON}>
            Edit
          </button>
          <button type="button" onClick={() => setConfirming(true)} className={BUTTON}>
            Delete
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Inline editing. The save sends back the editedAt this editor loaded: if the post changed in
 * another tab since, the API answers 409 EDIT_CONFLICT instead of overwriting that newer edit
 * (docs/adr/0020). The draft is kept until the author chooses to reload.
 */
function PostEditor({
  post,
  onDone,
  onReloaded,
}: {
  post: Post;
  onDone: (saved?: Post) => void;
  /** The newer version fetched after a conflict: the card shows it too, even if editing is cancelled. */
  onReloaded: (latest: Post) => void;
}) {
  const { afterEdit } = usePostCache();
  const [base, setBase] = useState(post);
  const [draft, setDraft] = useState(post.content);
  const [error, setError] = useState<string>();
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState<'uploading' | 'saving' | null>(null);
  const image = useImageDraft(post.image);
  const [imageProblem, setImageProblem] = useState<string>();

  async function save() {
    setImageProblem(undefined);
    const problem = contentProblem(draft);
    if (problem) {
      setError(problem);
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
    setBusy('saving');
    try {
      const saved = await updatePost(base.id, {
        content: draft,
        expectedEditedAt: base.editedAt,
        image: imageChange(base.image, ready.draft),
      });
      image.reset(saved.image); // frees the preview: the editor closes
      onDone(saved);
      await afterEdit(saved);
    } catch (caught) {
      const gone = imageGoneMessage(caught);
      if (caught instanceof ApiRequestError && caught.code === 'EDIT_CONFLICT') {
        setConflict(true);
      } else if (gone) {
        image.markGone(gone);
      } else {
        setError(postErrorMessage(caught));
      }
      setBusy(null);
    }
  }

  async function reload() {
    setBusy('saving');
    try {
      const latest = await fetchPost(base.id);
      setBase(latest);
      setDraft(latest.content);
      image.reset(latest.image);
      setConflict(false);
      setError(undefined);
      onReloaded(latest); // this page's own copy (/p/<id>)
      await afterEdit(latest); // and every cached list
    } catch (caught) {
      setError(postErrorMessage(caught));
    }
    setBusy(null);
  }

  function cancel() {
    image.reset(null); // stops a running upload and frees the preview
    onDone();
  }

  return (
    <div className="space-y-3">
      <PostTextField
        label="Edit post"
        value={draft}
        onChange={setDraft}
        error={error}
        disabled={busy !== null}
        autoFocus
      />
      <ImageField controls={image} disabled={busy !== null || conflict} />
      {imageProblem && (
        <p role="alert" className="text-sm text-danger">
          {imageProblem}
        </p>
      )}
      {conflict && (
        <div role="alert" className="space-y-2 rounded-md border border-danger p-3 text-sm">
          <p>
            This post was changed in another tab. Reload it to see that version; your text and image
            here will be replaced.
          </p>
          <button type="button" onClick={reload} disabled={busy !== null} className={BUTTON}>
            Reload post
          </button>
        </div>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={save}
          disabled={busy !== null || conflict}
          className="rounded-md bg-accent px-3 py-1 text-sm font-medium text-on-accent hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
        >
          {busy === 'uploading' ? 'Uploading image…' : busy && !conflict ? 'Saving…' : 'Save'}
        </button>
        <button type="button" onClick={cancel} disabled={busy !== null} className={BUTTON}>
          Cancel
        </button>
      </div>
    </div>
  );
}
