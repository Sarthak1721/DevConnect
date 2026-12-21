import {
  type ApiSuccess,
  isPossiblePostId,
  isPossibleUsername,
  type Post,
  postCreateSchema,
  type PostListMeta,
  postListQuerySchema,
  postUpdateSchema,
} from '@devconnect/shared';
import type { Request, Response } from 'express';
import { AppError } from '../../lib/errors';
import { enforceRateLimits, RATE_LIMITS } from '../../lib/rate-limit';
import { authOf } from '../../middleware/authenticate';
import { sessionEnded } from '../users/users.controller';
import * as postsService from './posts.service';

/**
 * The HTTP side of posts. Events are logged with ids and lengths only: never the content, which
 * is what people wrote.
 *
 * Someone else's post answers 404, exactly like a post that doesn't exist: a 403 would confirm
 * that the id is real.
 */

function postNotFound(): AppError {
  return new AppError(404, 'NOT_FOUND', 'No post with this id.');
}

/** The post id from the path; anything that can't be one gets the same 404, without a query. */
function postIdOf(req: Request): string {
  const id = String(req.params.id);
  if (!isPossiblePostId(id)) throw postNotFound();
  return id;
}

/** Length in code points, as the limit counts it. */
function lengthOf(content: string): number {
  return Array.from(content).length;
}

function sendPost(res: Response, post: Post, status = 200): void {
  const body: ApiSuccess<Post> = { success: true, data: post };
  res.status(status).json(body);
}

function sendList(res: Response, list: postsService.PostList): void {
  const body: ApiSuccess<Post[], PostListMeta> = {
    success: true,
    data: list.posts,
    meta: { nextCursor: list.nextCursor },
  };
  res.json(body);
}

/** POST /api/v1/posts (access token) */
export async function createPost(req: Request, res: Response): Promise<void> {
  // Validation first: a typo in the composer shouldn't use up one of the 10 attempts.
  const { content } = postCreateSchema.parse(req.body);
  const { userId } = authOf(req);
  await enforceRateLimits([{ rule: RATE_LIMITS.postCreatePerUser, key: `user:${userId}` }]);

  const post = await postsService.createPost(userId, content);
  if (!post) throw sessionEnded();

  req.log.info(
    { event: 'post.created', postId: post.id, userId, length: lengthOf(content) },
    'Post created',
  );
  res.location(`/api/v1/posts/${post.id}`);
  sendPost(res, post, 201);
}

/** GET /api/v1/posts/:id (public) */
export async function getPost(req: Request, res: Response): Promise<void> {
  const post = await postsService.getPost(postIdOf(req));
  if (!post) throw postNotFound();
  sendPost(res, post);
}

/** PATCH /api/v1/posts/:id (access token, the author only) */
export async function editPost(req: Request, res: Response): Promise<void> {
  const id = postIdOf(req);
  const { content, expectedEditedAt } = postUpdateSchema.parse(req.body);
  const { userId } = authOf(req);
  await enforceRateLimits([{ rule: RATE_LIMITS.postEditPerUser, key: `user:${userId}` }]);

  const result = await postsService.editPost(id, userId, content, expectedEditedAt);
  switch (result.outcome) {
    case 'not_found':
      throw postNotFound();
    case 'conflict':
      req.log.info({ event: 'post.edit_conflict', postId: id, userId }, 'Post edit refused');
      throw new AppError(
        409,
        'EDIT_CONFLICT',
        'This post was changed somewhere else. Reload it before saving.',
      );
    case 'saved':
      req.log.info(
        {
          event: 'post.edited',
          postId: id,
          userId,
          length: lengthOf(content),
          changed: result.changed,
        },
        'Post edited',
      );
      sendPost(res, result.post);
  }
}

/** DELETE /api/v1/posts/:id (access token, the author only) */
export async function deletePost(req: Request, res: Response): Promise<void> {
  const id = postIdOf(req);
  const { userId } = authOf(req);
  if (!(await postsService.deletePost(id, userId))) throw postNotFound();

  req.log.info({ event: 'post.deleted', postId: id, userId }, 'Post deleted');
  res.status(204).end();
}

/** GET /api/v1/posts?cursor&limit (public): the latest posts from everyone. */
export async function listLatest(req: Request, res: Response): Promise<void> {
  const { cursor, limit } = postListQuerySchema.parse(req.query);
  sendList(res, await postsService.listLatest(cursor, limit));
}

/** GET /api/v1/users/:username/posts?cursor&limit (public): one author's posts. */
export async function listByAuthor(req: Request, res: Response): Promise<void> {
  const username = String(req.params.username).toLowerCase();
  const { cursor, limit } = postListQuerySchema.parse(req.query);
  if (!isPossibleUsername(username)) {
    throw new AppError(404, 'NOT_FOUND', 'No developer with this username.');
  }

  const list = await postsService.listByAuthor(username, cursor, limit);
  if (!list) throw new AppError(404, 'NOT_FOUND', 'No developer with this username.');
  sendList(res, list);
}
