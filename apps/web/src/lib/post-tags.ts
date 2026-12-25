/**
 * Cache tags of the post pages (docs/deployment.md, "How the post pages are served"). The cached
 * fetches set them; the Server Actions expire them after the author's own change.
 *
 * Every tag has a prefix that ends in ":", and neither post ids nor usernames can contain ":", so
 * no tag can collide with another: a user called "latest" gets "user-posts:latest", never
 * "latest-posts". Tags are stored in plain text by the cache, so they hold only public data.
 */

/** One post's page, /p/<id>. */
export function postTag(id: string): string {
  return `post:${id}`;
}

/** The first page of an author's posts, on /u/<username>. */
export function userPostsTag(username: string): string {
  return `user-posts:${username.toLowerCase()}`;
}

/**
 * Everything that shows this author's name: their post pages, their list, and the first page of
 * /explore and of a post's comments while they appear there. Expired by a rename in the profile editor
 * and by deleting the account.
 */
export function authorTag(username: string): string {
  return `author:${username.toLowerCase()}`;
}

/** The authors on one page, each once: what a cached list has to be tagged with. */
export function authorTags(items: readonly { author: { username: string } }[]): string[] {
  return [...new Set(items.map(({ author }) => authorTag(author.username)))];
}

/** The first page of /explore (and below an empty /feed): the latest posts from everyone. */
export const LATEST_POSTS_TAG = 'latest-posts';

/**
 * The first page of one post's comments, on /p/<id> (Phase 7). Expired by refreshComments after
 * the viewer's own comment, reply or delete, and by refreshPostPages when the post is gone.
 */
export function commentsTag(postId: string): string {
  return `comments:${postId}`;
}
