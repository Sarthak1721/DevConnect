import { encodeCursor, type KeysetCursor, type Post, type PostState } from '@devconnect/shared';
import { isPgError, PG_ERROR_CODES } from '../../lib/pg-errors';
import * as repo from './posts.repository';

/**
 * The post use cases, free of HTTP. The controller validates the input (shared Zod schemas) and
 * shapes the response; these functions decide what happens.
 */

/**
 * Builds the Post JSON from a database row, field by field: adding a column to a query can never
 * put it in a response by accident (no updated_at, no image fields yet).
 */
export function toPost(row: repo.PostRow): Post {
  return {
    id: row.id,
    author: { username: row.username, name: row.name, avatarUrl: row.avatar_url },
    content: row.content,
    createdAt: row.created_at,
    editedAt: row.edited_at,
    likeCount: row.like_count,
    commentCount: row.comment_count,
  };
}

export type PostList = { posts: Post[]; nextCursor: string | null };

/**
 * Turns `limit + 1` fetched rows into a page: the extra row only says that another page exists,
 * and the cursor points at the last row shown, where the next page starts.
 */
export function toPage(rows: repo.PostRow[], limit: number): PostList {
  const shown = rows.slice(0, limit);
  const last = shown.at(-1);
  const nextCursor =
    rows.length > limit && last ? encodeCursor({ createdAt: last.created_at, id: last.id }) : null;
  return { posts: shown.map(toPost), nextCursor };
}

export async function getPost(id: string): Promise<Post | undefined> {
  const row = await repo.findPost(id);
  return row && toPost(row);
}

export async function listLatest(
  cursor: KeysetCursor | undefined,
  limit: number,
): Promise<PostList> {
  return toPage(await repo.listLatestPosts(cursor, limit + 1), limit);
}

/** One author's posts; undefined when no user has this (lower-case) username. */
export async function listByAuthor(
  username: string,
  cursor: KeysetCursor | undefined,
  limit: number,
): Promise<PostList | undefined> {
  const author = await repo.findAuthorByUsername(username);
  if (!author) return undefined;
  return toPage(await repo.listAuthorPosts(author, cursor, limit + 1), limit);
}

/** The posts of the people this user follows; empty when they follow nobody. */
export async function listFeed(
  viewerId: string,
  cursor: KeysetCursor | undefined,
  limit: number,
): Promise<PostList> {
  return toPage(await repo.listFeedPosts(viewerId, cursor, limit + 1), limit);
}

/**
 * Creates a post. Undefined when the caller's account no longer exists: a deleted user's access
 * token stays valid for up to 15 minutes, and the foreign key then refuses the insert.
 */
export async function createPost(userId: string, content: string): Promise<Post | undefined> {
  try {
    return toPost(await repo.insertPost(userId, content));
  } catch (error) {
    if (isPgError(error, PG_ERROR_CODES.FOREIGN_KEY_VIOLATION, 'posts_author_id_users_id_fk'))
      return undefined;
    throw error;
  }
}

export type EditResult =
  | { outcome: 'saved'; post: Post; changed: boolean }
  | { outcome: 'conflict' }
  | { outcome: 'not_found' };

/**
 * Saves new content if the post is the caller's and still at the version they loaded. When the
 * update matches no row, one more question tells why: the caller's post exists, so it changed in
 * the meantime (conflict); or it doesn't, because it's someone else's or gone (not found). A
 * delete between the two queries correctly ends as "not found".
 */
export async function editPost(
  id: string,
  userId: string,
  content: string,
  expectedEditedAt: string | null,
): Promise<EditResult> {
  const saved = await repo.updatePostContent(id, userId, content, expectedEditedAt);
  if (saved) return { outcome: 'saved', post: toPost(saved.post), changed: saved.changed };
  return (await repo.postExists(id, userId)) ? { outcome: 'conflict' } : { outcome: 'not_found' };
}

export async function deletePost(id: string, userId: string): Promise<boolean> {
  return repo.deletePost(id, userId);
}

// ---------------------------------------------------------------------------------------------
// Likes and viewer state (docs/adr/0021)
// ---------------------------------------------------------------------------------------------

export type LikeOutcome =
  | { outcome: 'done'; liked: boolean; likeCount: number; changed: boolean }
  | { outcome: 'not_found' }
  | { outcome: 'session_ended' };

/**
 * Sets the caller's like on a post to `liked`, idempotently: a repeated PUT or DELETE changes
 * nothing and answers the same state. See posts.repository.ts for why it's two statements.
 *
 * Not found: the post doesn't exist, either when the like is inserted (its foreign key refuses
 * it) or when the count is read (the post was deleted in between; the cascade took the like with
 * it, so nothing is left behind). Session ended: the caller's account was deleted while their
 * access token is still valid.
 */
export async function setLike(
  userId: string,
  postId: string,
  liked: boolean,
): Promise<LikeOutcome> {
  let changed: boolean;
  try {
    changed = liked ? await repo.insertLike(userId, postId) : await repo.deleteLike(userId, postId);
  } catch (error) {
    if (isPgError(error, PG_ERROR_CODES.FOREIGN_KEY_VIOLATION, 'post_likes_post_id_posts_id_fk'))
      return { outcome: 'not_found' };
    if (isPgError(error, PG_ERROR_CODES.FOREIGN_KEY_VIOLATION, 'post_likes_user_id_users_id_fk'))
      return { outcome: 'session_ended' };
    throw error;
  }
  const likeCount = await repo.readLikeCount(postId);
  if (likeCount === undefined) return { outcome: 'not_found' };
  return { outcome: 'done', liked, likeCount, changed };
}

/** The viewer's state of these posts; unknown ids are left out. */
export async function getPostStates(userId: string, ids: string[]): Promise<PostState[]> {
  const rows = await repo.findPostStates(userId, ids);
  // Field by field, like toPost; in the order asked for, which the SQL doesn't guarantee.
  const byId = new Map(rows.map((row) => [row.post_id, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row
      ? [
          {
            postId: row.post_id,
            liked: row.liked,
            likeCount: row.like_count,
            commentCount: row.comment_count,
          },
        ]
      : [];
  });
}
