import 'server-only';

import {
  apiSuccessSchema,
  isPossiblePostId,
  isPossibleUsername,
  type Post,
  listMetaSchema,
  type PostPage,
  postSchema,
} from '@devconnect/shared';
import { cacheLife, cacheTag } from 'next/cache';
import { z } from 'zod';
import { authorTag, authorTags, LATEST_POSTS_TAG, postTag, userPostsTag } from '@/lib/post-tags';
import { serverFetch } from './server-fetch';

/**
 * The public post pages' data, cached in the remote cache like the profile (docs/adr/0014): served
 * from the cache while the API sleeps, and expired at once by the Server Actions after the author's
 * own change (refreshPostPages, refreshPublicProfile). Found pages use the 'frequent' lifetime
 * (next.config.ts), misses 'minutes'. Only first pages are cached; "Load more"
 * asks the API from the browser.
 *
 * Each function returns null for something that doesn't exist, and throws when the API fails: a
 * thrown error is never cached, so the next visit tries again. Arguments are checked (and
 * lower-cased) before the cached function, because they are its cache key: junk never reaches the
 * cache or the API.
 */

// 60 s: above the API's measured cold start on Render (about 24 s), below the 300 s limit of a
// Vercel Function on Hobby.
const API_TIMEOUT_MS = 60_000;

const postResponse = apiSuccessSchema(postSchema);
const listResponse = apiSuccessSchema(z.array(postSchema)).extend({ meta: listMetaSchema });

/** /p/<id>: one post, or null if there is none with this id. */
export async function getPost(id: string): Promise<Post | null> {
  if (!isPossiblePostId(id)) return null;
  return fetchPost(id);
}

async function fetchPost(id: string): Promise<Post | null> {
  'use cache: remote';
  cacheTag(postTag(id));

  const response = await serverFetch(`/posts/${id}`, {
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
  });
  if (response.status === 404) {
    // Remember the miss briefly: a deleted post stays gone, but a random id shouldn't occupy the
    // cache for long.
    cacheLife('minutes');
    return null;
  }
  if (!response.ok) throw new Error(`Post request failed with HTTP ${response.status}`);

  const post = postResponse.parse(await response.json()).data;
  // The author's name is only known now, so the second tag is added after the fetch (the
  // documented "tags from external data" pattern): a rename expires this page too.
  cacheTag(authorTag(post.author.username));
  // 'frequent', not 'days': the counts change through other people's likes and comments, which
  // expire nothing (docs/adr/0021).
  cacheLife('frequent');
  return post;
}

/** The first page of /u/<username>'s posts, or null if no developer has this name. */
export async function getUserPostsFirstPage(username: string): Promise<PostPage | null> {
  const lower = username.toLowerCase();
  if (!isPossibleUsername(lower)) return null;
  return fetchUserPostsFirstPage(lower);
}

async function fetchUserPostsFirstPage(username: string): Promise<PostPage | null> {
  'use cache: remote';
  cacheTag(userPostsTag(username), authorTag(username));

  const response = await serverFetch(`/users/${encodeURIComponent(username)}/posts`, {
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
  });
  if (response.status === 404) {
    cacheLife('minutes'); // someone may register this name in a minute
    return null;
  }
  if (!response.ok) throw new Error(`Posts request failed with HTTP ${response.status}`);

  cacheLife('frequent'); // the posts' counts change through other people's actions
  return toPage(await response.json());
}

/** The first page of the latest posts from everyone, for /explore and below an empty /feed. */
export async function getLatestPostsFirstPage(): Promise<PostPage> {
  'use cache: remote';
  cacheTag(LATEST_POSTS_TAG);

  const response = await serverFetch('/posts', {
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Posts request failed with HTTP ${response.status}`);

  // Everyone's new posts land here, and only their own author's action expires it (next.config.ts).
  cacheLife('frequent');
  const page = toPage(await response.json());
  // At most 20 posts, so at most 20 tags (Next.js allows 128).
  cacheTag(...authorTags(page.posts));
  return page;
}

function toPage(body: unknown): PostPage {
  const parsed = listResponse.parse(body);
  return { posts: parsed.data, nextCursor: parsed.meta.nextCursor };
}
