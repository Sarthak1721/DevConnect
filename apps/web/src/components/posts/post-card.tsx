'use client';

import type { Post } from '@devconnect/shared';
import Link from 'next/link';
import { type Ref, useEffect, useRef, useState } from 'react';
import { Avatar } from '@/components/ui/avatar';
import { actionClass, Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icons';
import { Fork, LineItem } from '@/components/ui/line-item';
import { Time } from '@/components/ui/time';
import { useImageDraft } from '@/hooks/use-image-draft';
import { useSession } from '@/hooks/use-session';
import { ApiRequestError } from '@/lib/api-client';
import { imageChange } from '@/lib/image-draft';
import { overlayPostState, type Viewer } from '@/lib/post-states-api';
import { formatNumber } from '@/lib/format-number';
import { hueOf } from '@/lib/hues';
import { deletePost, fetchPost, updatePost } from '@/lib/posts-api';
import { formatUtcDateTime } from '@/lib/profile-format';
import { Byline } from './byline';
import { PostTextField } from './post-text-field';
import { LikeButton } from './like-button';
import { PostContent } from './post-content';
import { PostImage } from './post-image';
import {
  contentProblem,
  imageGoneMessage,
  postErrorMessage,
  usePostCache,
} from './use-post-mutations';

/**
 * One post: a station on the line. The page around it is the same cached HTML for everyone: Like, Edit and
 * Delete are decided here, in the browser, from the session. On the server (and while the session loads)
 * useSession reports "loading", so the cached HTML never contains them.
 */
export function PostCard({
  as,
  post,
  viewer,
  last,
  onItsPage = false,
  onSaved,
  onDeleted,
  onDeleteFinished,
  articleRef,
}: {
  as: 'li' | 'div';
  post: Post;
  /** The viewer's likes and live counts, laid over the cached ones (hooks/use-post-states.ts). */
  viewer: Viewer;
  /** The last station: its line fades out. */
  last?: boolean;
  /** On /p/<id> the line turns into the comments below, instead of a small branch to their number. */
  onItsPage?: boolean;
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
  const editButton = useRef<HTMLButtonElement>(null);
  // The editor had the focus and is gone: back to the button that opened it.
  const wasEditing = useRef(false);
  useEffect(() => {
    if (wasEditing.current && !editing) editButton.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  return (
    <LineItem
      as={as}
      hue={hueOf(post.author.username)}
      size="post"
      last={last}
      node={<Avatar person={post.author} />}
      className={onItsPage ? 'sm:[--bend:9px]' : ''}
      after={onItsPage && <TurnToComments />}
    >
      <article
        ref={articleRef}
        tabIndex={-1}
        aria-labelledby={`post-${post.id}-author`}
        className="flex min-w-0 flex-col gap-3 rounded-md"
      >
        <Byline author={post.author} authorId={`post-${post.id}-author`}>
          <Link
            href={`/p/${post.id}`}
            className="rounded-md py-[3px] text-small text-muted hover:underline"
          >
            <Time iso={post.createdAt} />
          </Link>
          {post.editedAt && (
            <time
              dateTime={post.editedAt}
              title={formatUtcDateTime(post.editedAt)}
              className="text-small text-muted"
            >
              edited
            </time>
          )}
          {/* Like a commit's number. The same link as the time, so the keyboard and screen readers skip it. */}
          <Link
            href={`/p/${post.id}`}
            tabIndex={-1}
            aria-hidden="true"
            className="ml-auto hidden font-mono text-small text-muted hover:underline sm:inline"
          >
            {post.id.slice(-7)}
          </Link>
        </Byline>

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

        {/* Without the branch to the comments the heart comes first: its picture in line with the text. */}
        <footer
          className={`relative flex min-h-11.5 flex-wrap items-center gap-x-1 ${onItsPage ? '-ml-3' : ''}`}
        >
          {!onItsPage && (
            <>
              <Fork />
              <CommentsLink postId={post.id} count={overlayPostState(post, viewer).commentCount} />
            </>
          )}
          <LikeButton post={post} viewer={viewer} />
          {isOwner && !editing && (
            <OwnerActions
              post={post}
              editRef={editButton}
              onEdit={() => setEditing(true)}
              onDeleted={onDeleted}
              onDeleteFinished={onDeleteFinished}
            />
          )}
        </footer>
      </article>
    </LineItem>
  );
}

/** The comment count (replies included), linking to the post's comments. */
function CommentsLink({ postId, count }: { postId: string; count: number }) {
  return (
    <Link href={`/p/${postId}#comments`} className={`${actionClass} min-h-11`}>
      <Icon name="comment" size={19} />
      {formatNumber(count)} {count === 1 ? 'comment' : 'comments'}
    </Link>
  );
}

/**
 * The post's line bends and leads to the heading of the comments, which stands right below. On a phone there is
 * no room for the bend: the line ends there.
 */
function TurnToComments() {
  return (
    <svg
      aria-hidden="true"
      width="1"
      height="1"
      fill="none"
      strokeLinecap="round"
      className="absolute bottom-0 left-6 hidden overflow-visible stroke-hue [stroke-width:var(--line)] sm:block"
    >
      <path d="M0 -40v30a28 28 0 0 0 28 28h12" />
    </svg>
  );
}

function OwnerActions({
  post,
  editRef,
  onEdit,
  onDeleted,
  onDeleteFinished,
}: {
  post: Post;
  editRef: Ref<HTMLButtonElement>;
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
    <>
      {confirming ? (
        <div
          role="group"
          aria-label="Confirm delete"
          className="flex basis-full flex-wrap items-center gap-2 pt-2"
        >
          <span>Delete permanently? Its likes and comments go too.</span>
          <Button
            variant="danger"
            size="small"
            onClick={() => void confirmDelete()}
            disabled={busy}
            autoFocus
          >
            {busy ? 'Deleting…' : 'Delete permanently'}
          </Button>
          <Button size="small" onClick={() => setConfirming(false)} disabled={busy}>
            Cancel
          </Button>
        </div>
      ) : (
        <div className="ml-auto flex gap-1">
          <button
            ref={editRef}
            type="button"
            onClick={onEdit}
            className={`${actionClass} min-h-11`}
          >
            Edit
          </button>
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className={`${actionClass} min-h-11`}
          >
            Delete
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="basis-full text-danger">
          {error}
        </p>
      )}
    </>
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
    <div className="flex flex-col gap-3">
      <PostTextField
        label="Edit post"
        value={draft}
        onChange={setDraft}
        error={error}
        disabled={busy !== null}
        autoFocus
        rows={8}
        image={image}
        imageDisabled={busy !== null || conflict}
        imageProblem={imageProblem}
      >
        <Button size="small" onClick={cancel} disabled={busy !== null}>
          Cancel
        </Button>
        <Button
          variant="primary"
          size="small"
          onClick={() => void save()}
          disabled={busy !== null || conflict}
        >
          {busy === 'uploading' ? 'Uploading image…' : busy && !conflict ? 'Saving…' : 'Save'}
        </Button>
      </PostTextField>
      {conflict && (
        <div
          role="alert"
          className="flex flex-col items-start gap-3 rounded-2xl border-2 border-danger p-4"
        >
          <p>
            This post was changed in another tab. Reload it to see that version; your text and image
            here will be replaced.
          </p>
          <Button size="small" onClick={() => void reload()} disabled={busy !== null}>
            Reload post
          </Button>
        </div>
      )}
    </div>
  );
}
