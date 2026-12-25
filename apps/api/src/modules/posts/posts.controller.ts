import {
  type ApiSuccess,
  IMAGE_GONE_MESSAGE,
  isPossiblePostId,
  type LikeResult,
  isPossibleUsername,
  type Post,
  type PostState,
  postStatesQuerySchema,
  postCreateSchema,
  type ListMeta,
  listQuerySchema,
  postUpdateSchema,
} from '@devconnect/shared';
import type { Request, Response } from 'express';
import { AppError } from '../../lib/errors';
import { enforceRateLimits, RATE_LIMITS, userKey } from '../../lib/rate-limit';
import { authOf } from '../../middleware/authenticate';
import { sessionEnded } from '../users/users.controller';
import * as postsService from './posts.service';

/**
 * The HTTP side of posts. Events are logged with ids and lengths only: never the content or an
 * image's description, which are what people wrote.
 *
 * Someone else's post answers 404, exactly like a post that doesn't exist: a 403 would confirm
 * that the id is real.
 */

function postNotFound(): AppError {
  return new AppError(404, 'NOT_FOUND', 'No post with this id.');
}

/** 400 for the image part of a body that is well-formed but can't be done. */
function imageRefused(field: 'uploadId' | 'alt', message: string): AppError {
  return new AppError(400, 'VALIDATION_ERROR', message, {
    details: [{ path: `image.${field}`, message }],
  });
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
  const body: ApiSuccess<Post[], ListMeta> = {
    success: true,
    data: list.posts,
    meta: { nextCursor: list.nextCursor },
  };
  res.json(body);
}

/** POST /api/v1/posts (access token) */
export async function createPost(req: Request, res: Response): Promise<void> {
  // Validation first: a typo in the composer shouldn't use up one of the 10 attempts.
  const input = postCreateSchema.parse(req.body);
  const { userId } = authOf(req);
  await enforceRateLimits([{ rule: RATE_LIMITS.postCreatePerUser, key: userKey(userId) }]);

  const result = await postsService.createPost(userId, input);
  if (result.outcome === 'session_ended') throw sessionEnded();
  if (result.outcome === 'image_gone') throw imageRefused('uploadId', IMAGE_GONE_MESSAGE);
  const { post } = result;

  req.log.info(
    {
      event: 'post.created',
      postId: post.id,
      userId,
      length: lengthOf(input.content),
      hasImage: post.image !== null,
    },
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
  const input = postUpdateSchema.parse(req.body);
  const { userId } = authOf(req);
  await enforceRateLimits([{ rule: RATE_LIMITS.postEditPerUser, key: userKey(userId) }]);

  const result = await postsService.editPost(id, userId, input);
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
    case 'image_gone':
      throw imageRefused('uploadId', IMAGE_GONE_MESSAGE);
    case 'no_image':
      throw imageRefused('alt', 'This post has no image to describe.');
    case 'saved':
      req.log.info(
        {
          event: 'post.edited',
          postId: id,
          userId,
          length: lengthOf(input.content),
          changed: result.changed,
          image: result.image ?? 'unchanged',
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
  await enforceRateLimits([{ rule: RATE_LIMITS.contentDeletePerUser, key: userKey(userId) }]);
  if (!(await postsService.deletePost(id, userId))) throw postNotFound();

  req.log.info({ event: 'post.deleted', postId: id, userId }, 'Post deleted');
  res.status(204).end();
}

/** GET /api/v1/posts?cursor&limit (public): the latest posts from everyone. */
export async function listLatest(req: Request, res: Response): Promise<void> {
  const { cursor, limit } = listQuerySchema.parse(req.query);
  sendList(res, await postsService.listLatest(cursor, limit));
}

/** GET /api/v1/users/:username/posts?cursor&limit (public): one author's posts. */
export async function listByAuthor(req: Request, res: Response): Promise<void> {
  const username = String(req.params.username).toLowerCase();
  const { cursor, limit } = listQuerySchema.parse(req.query);
  if (!isPossibleUsername(username)) {
    throw new AppError(404, 'NOT_FOUND', 'No developer with this username.');
  }

  const list = await postsService.listByAuthor(username, cursor, limit);
  if (!list) throw new AppError(404, 'NOT_FOUND', 'No developer with this username.');
  sendList(res, list);
}

/** GET /api/v1/feed?cursor&limit (access token): the posts of the people the caller follows. */
export async function listFeed(req: Request, res: Response): Promise<void> {
  const { cursor, limit } = listQuerySchema.parse(req.query);
  sendList(res, await postsService.listFeed(authOf(req).userId, cursor, limit));
}

/** PUT /api/v1/posts/:id/like (access token): 201 when this request created the like, else 200. */
export async function likePost(req: Request, res: Response): Promise<void> {
  await changeLike(req, res, true);
}

/** DELETE /api/v1/posts/:id/like (access token): 200, also when there was no like. */
export async function unlikePost(req: Request, res: Response): Promise<void> {
  await changeLike(req, res, false);
}

/**
 * PUT and DELETE rather than one POST "toggle": both are idempotent (RFC 9110 §9.2.2), so a retry
 * after a lost response ends in the state the person chose instead of flipping it back
 * (docs/adr/0021). Liking your own post is allowed.
 */
async function changeLike(req: Request, res: Response, liked: boolean): Promise<void> {
  // Validation first: a malformed id answers 404 without a query and costs no attempt.
  const id = postIdOf(req);
  const { userId } = authOf(req);
  await enforceRateLimits([{ rule: RATE_LIMITS.likeChangePerUser, key: userKey(userId) }]);

  const result = await postsService.setLike(userId, id, liked);
  if (result.outcome === 'not_found') throw postNotFound();
  if (result.outcome === 'session_ended') throw sessionEnded();

  req.log.info(
    { event: liked ? 'post.liked' : 'post.unliked', postId: id, userId, changed: result.changed },
    liked ? 'Post liked' : 'Post unliked',
  );
  const body: ApiSuccess<LikeResult> = {
    success: true,
    data: { liked: result.liked, likeCount: result.likeCount },
  };
  // RFC 9110 §9.3.4: a PUT that creates the resource answers 201; one that finds it there, 200.
  res.status(liked && result.changed ? 201 : 200).json(body);
}

/** GET /api/v1/users/me/post-states?ids=… (access token): the viewer's likes and live counts. */
export async function getPostStates(req: Request, res: Response): Promise<void> {
  const { ids } = postStatesQuerySchema.parse(req.query);
  const { userId } = authOf(req);
  const body: ApiSuccess<PostState[]> = {
    success: true,
    data: await postsService.getPostStates(userId, ids),
  };
  res.json(body);
}
