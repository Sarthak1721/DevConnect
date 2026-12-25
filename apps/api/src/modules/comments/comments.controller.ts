import {
  type ApiSuccess,
  type Comment,
  commentCreateSchema,
  type CommentPage,
  isPossibleCommentId,
  isPossiblePostId,
  type ListMeta,
  listQuerySchema,
} from '@devconnect/shared';
import type { Request, Response } from 'express';
import { AppError } from '../../lib/errors';
import { enforceRateLimits, RATE_LIMITS, userKey } from '../../lib/rate-limit';
import { authOf } from '../../middleware/authenticate';
import { sessionEnded } from '../users/users.controller';
import * as commentsService from './comments.service';

/**
 * The HTTP side of comments (docs/adr/0022). Events are logged with ids and lengths only, never
 * the content. A comment the caller may not delete answers 404, exactly like one that doesn't
 * exist: a 403 would confirm that the id is real.
 */

function postNotFound(): AppError {
  return new AppError(404, 'NOT_FOUND', 'No post with this id.');
}

function commentNotFound(): AppError {
  return new AppError(404, 'NOT_FOUND', 'No comment with this id.');
}

/** The post id from the path; anything that can't be one gets 404 without a query. */
function postIdOf(req: Request): string {
  const id = String(req.params.id);
  if (!isPossiblePostId(id)) throw postNotFound();
  return id;
}

/**
 * The comment id from the path; anything that can't be one gets 404 without a query (Postgres
 * would refuse it as a uuid with 22P02, which would surface as a 500).
 */
function commentIdOf(req: Request): string {
  const id = String(req.params.id);
  if (!isPossibleCommentId(id)) throw commentNotFound();
  return id;
}

function sendComment(res: Response, comment: Comment, status = 200): void {
  const body: ApiSuccess<Comment> = { success: true, data: comment };
  res.status(status).json(body);
}

function sendPage(res: Response, page: CommentPage): void {
  const body: ApiSuccess<Comment[], ListMeta> = {
    success: true,
    data: page.comments,
    meta: { nextCursor: page.nextCursor },
  };
  res.json(body);
}

/** GET /api/v1/posts/:id/comments?cursor&limit (public): top-level comments, newest first. */
export async function listForPost(req: Request, res: Response): Promise<void> {
  const postId = postIdOf(req);
  const { cursor, limit } = listQuerySchema.parse(req.query);
  const page = await commentsService.listForPost(postId, cursor, limit);
  if (!page) throw postNotFound();
  sendPage(res, page);
}

/** GET /api/v1/comments/:id (public): one comment with its reply count. */
export async function getComment(req: Request, res: Response): Promise<void> {
  const comment = await commentsService.getComment(commentIdOf(req));
  if (!comment) throw commentNotFound();
  sendComment(res, comment);
}

/** GET /api/v1/comments/:id/replies?cursor&limit (public): replies, oldest first. */
export async function listReplies(req: Request, res: Response): Promise<void> {
  const id = commentIdOf(req);
  const { cursor, limit } = listQuerySchema.parse(req.query);
  const page = await commentsService.listReplies(id, cursor, limit);
  // An unknown id, or a reply's id: replies have no replies of their own.
  if (!page) throw commentNotFound();
  sendPage(res, page);
}

/** POST /api/v1/posts/:id/comments (access token): a comment, or a reply with parentId. */
export async function createComment(req: Request, res: Response): Promise<void> {
  // Validation first: a typo shouldn't use up one of the 30 attempts.
  const postId = postIdOf(req);
  const { content, parentId } = commentCreateSchema.parse(req.body);
  const { userId } = authOf(req);
  await enforceRateLimits([{ rule: RATE_LIMITS.commentCreatePerUser, key: userKey(userId) }]);

  const result = await commentsService.createComment(postId, userId, parentId ?? null, content);
  switch (result.outcome) {
    case 'post_not_found':
      throw postNotFound();
    case 'parent_not_found':
      throw new AppError(404, 'NOT_FOUND', 'No such comment on this post.');
    case 'parent_is_reply':
      // The trigger refuses a reply to a reply. It runs before the foreign keys, so a reply on
      // another post gets this answer too (decided at plan review; comments are public, so
      // nothing is revealed).
      throw new AppError(400, 'VALIDATION_ERROR', 'Reply to a top-level comment.', {
        details: [{ path: 'parentId', message: 'Reply to a top-level comment, not to a reply.' }],
      });
    case 'session_ended':
      throw sessionEnded();
    case 'created': {
      const { comment } = result;
      req.log.info(
        {
          event: 'comment.created',
          commentId: comment.id,
          postId,
          parentId: comment.parentId,
          userId,
          length: Array.from(content).length,
        },
        'Comment created',
      );
      res.location(`/api/v1/comments/${comment.id}`);
      sendComment(res, comment, 201);
    }
  }
}

/** DELETE /api/v1/comments/:id (access token): its author or the post's author; 204. */
export async function deleteComment(req: Request, res: Response): Promise<void> {
  const id = commentIdOf(req);
  const { userId } = authOf(req);
  await enforceRateLimits([{ rule: RATE_LIMITS.contentDeletePerUser, key: userKey(userId) }]);
  const deleted = await commentsService.deleteComment(id, userId);
  if (!deleted) throw commentNotFound();

  req.log.info(
    {
      event: 'comment.deleted',
      commentId: id,
      postId: deleted.postId,
      userId,
      byPostAuthor: deleted.byPostAuthor,
    },
    'Comment deleted',
  );
  res.status(204).end();
}
