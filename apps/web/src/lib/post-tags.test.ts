import { describe, expect, it } from 'vitest';
import { authorTag, authorTags, LATEST_POSTS_TAG, postTag, userPostsTag } from './post-tags';

describe('post cache tags', () => {
  it('build the tags from public data, lower-casing usernames', () => {
    expect(postTag('01953f2a-7c1e-7b40-9a11-3c5d2e8f4a10')).toBe(
      'post:01953f2a-7c1e-7b40-9a11-3c5d2e8f4a10',
    );
    expect(userPostsTag('Ada')).toBe('user-posts:ada');
    expect(authorTag('Ada')).toBe('author:ada');
  });

  it('tag a list with each of its authors once', () => {
    const items = ['ada', 'Bob', 'ada'].map((username) => ({ author: { username } }));
    expect(authorTags(items)).toEqual(['author:ada', 'author:bob']);
    expect(authorTags([])).toEqual([]);
  });

  it("can't collide: a username like the explore tag still gets its own prefix", () => {
    const tags = [
      LATEST_POSTS_TAG,
      userPostsTag('latest'),
      userPostsTag('latest-posts'),
      authorTag('latest-posts'),
      postTag('latest-posts'),
    ];
    expect(new Set(tags).size).toBe(tags.length);
  });

  it('stay well under the 256-character limit of a tag', () => {
    expect(userPostsTag('a'.repeat(30)).length).toBeLessThan(256);
  });
});
