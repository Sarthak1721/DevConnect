import { encodePostCursor, type Post, type PostCursor } from '@devconnect/shared';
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
    author: { username: row.username, name: row.name },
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
    rows.length > limit && last
      ? encodePostCursor({ createdAt: last.created_at, id: last.id })
      : null;
  return { posts: shown.map(toPost), nextCursor };
}

export async function getPost(id: string): Promise<Post | undefined> {
  const row = await repo.findPost(id);
  return row && toPost(row);
}

export async function listLatest(cursor: PostCursor | undefined, limit: number): Promise<PostList> {
  return toPage(await repo.listLatestPosts(cursor, limit + 1), limit);
}

/** One author's posts; undefined when no user has this (lower-case) username. */
export async function listByAuthor(
  username: string,
  cursor: PostCursor | undefined,
  limit: number,
): Promise<PostList | undefined> {
  const author = await repo.findAuthorByUsername(username);
  if (!author) return undefined;
  return toPage(await repo.listAuthorPosts(author, cursor, limit + 1), limit);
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
