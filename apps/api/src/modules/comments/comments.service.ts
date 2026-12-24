import {
  type Comment,
  type CommentPage,
  encodeCursor,
  type KeysetCursor,
} from '@devconnect/shared';
import { isPgError, PG_ERROR_CODES } from '../../lib/pg-errors';
import * as repo from './comments.repository';

/** The comment use cases, free of HTTP (docs/adr/0022). */

/** Builds the Comment JSON from a row, field by field, like toPost. */
export function toComment(row: repo.CommentRow): Comment {
  return {
    id: row.id,
    postId: row.post_id,
    parentId: row.parent_id,
    author: { username: row.username, name: row.name, avatarUrl: row.avatar_url },
    content: row.content,
    createdAt: row.created_at,
    replyCount: row.reply_count,
  };
}

/** `limit + 1` rows → one page; the extra row only says that another page exists. */
export function toCommentPage(rows: repo.CommentRow[], limit: number): CommentPage {
  const shown = rows.slice(0, limit);
  const last = shown.at(-1);
  const nextCursor =
    rows.length > limit && last ? encodeCursor({ createdAt: last.created_at, id: last.id }) : null;
  return { comments: shown.map(toComment), nextCursor };
}

export async function getComment(id: string): Promise<Comment | undefined> {
  const row = await repo.findComment(id);
  return row && toComment(row);
}

/** A post's top-level comments; undefined when the post doesn't exist. */
export async function listForPost(
  postId: string,
  cursor: KeysetCursor | undefined,
  limit: number,
): Promise<CommentPage | undefined> {
  if (!(await repo.postExists(postId))) return undefined;
  return toCommentPage(await repo.listTopLevel(postId, cursor, limit + 1), limit);
}

/** A top-level comment's replies; undefined when there's no top-level comment with this id. */
export async function listReplies(
  commentId: string,
  cursor: KeysetCursor | undefined,
  limit: number,
): Promise<CommentPage | undefined> {
  if (!(await repo.topLevelCommentExists(commentId))) return undefined;
  return toCommentPage(await repo.listReplies(commentId, cursor, limit + 1), limit);
}

export type CreateResult =
  | { outcome: 'created'; comment: Comment }
  | { outcome: 'post_not_found' }
  | { outcome: 'parent_not_found' }
  | { outcome: 'parent_is_reply' }
  | { outcome: 'session_ended' };

/**
 * Writes a comment or a reply. Each refusal is recognized by the name of the rule that refused
 * it (see insertComment). When two foreign keys fail at once (an unknown post AND a parent that
 * isn't on it), Postgres reports whichever it checks first; both mean "not found" here.
 */
export async function createComment(
  postId: string,
  userId: string,
  parentId: string | null,
  content: string,
): Promise<CreateResult> {
  try {
    return {
      outcome: 'created',
      comment: toComment(await repo.insertComment(postId, userId, parentId, content)),
    };
  } catch (error) {
    const { FOREIGN_KEY_VIOLATION, CHECK_VIOLATION } = PG_ERROR_CODES;
    if (isPgError(error, CHECK_VIOLATION, 'comments_one_reply_level'))
      return { outcome: 'parent_is_reply' };
    if (isPgError(error, FOREIGN_KEY_VIOLATION, 'comments_parent_same_post_fk'))
      return { outcome: 'parent_not_found' };
    if (isPgError(error, FOREIGN_KEY_VIOLATION, 'comments_post_id_posts_id_fk'))
      return { outcome: 'post_not_found' };
    if (isPgError(error, FOREIGN_KEY_VIOLATION, 'comments_author_id_users_id_fk'))
      return { outcome: 'session_ended' };
    throw error;
  }
}

export async function deleteComment(id: string, userId: string) {
  return repo.deleteComment(id, userId);
}
