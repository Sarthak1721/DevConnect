import { commentContentSchema, postContentSchema } from '@devconnect/shared';
import { describe, expect, it } from 'vitest';
// dev-data.ts only holds data: importing it is safe (dev.ts and large.ts run when loaded).
import { CONVERSATIONS, DEVELOPERS } from './dev-data';

describe('dev seed data', () => {
  it('has only posts the API would accept (and so migrations 0001 and 0006)', () => {
    for (const developer of DEVELOPERS) {
      for (const post of developer.posts) {
        expect(postContentSchema.safeParse(post.content).error, post.content).toBeUndefined();
      }
    }
  });

  it('has only comments and replies the API would accept (and so migration 0007)', () => {
    const texts = CONVERSATIONS.flatMap((conversation) => [
      conversation.comment[1],
      ...(conversation.replies ?? []).map(([, text]) => text),
    ]);
    expect(texts.length).toBeGreaterThan(10);
    for (const text of texts) {
      // Already normalized too: the seed writes the text as the API would store it.
      expect(commentContentSchema.parse(text), text).toBe(text);
    }
  });

  it('refers only to developers and posts that exist', () => {
    const postsByUser = new Map(DEVELOPERS.map((dev) => [dev.username, dev.posts.length]));
    for (const { post, comment, replies } of CONVERSATIONS) {
      expect(post[1]).toBeLessThan(postsByUser.get(post[0]) ?? 0);
      for (const author of [comment[0], ...(replies ?? []).map(([name]) => name)]) {
        expect(postsByUser.has(author), author).toBe(true);
      }
    }
  });

  it('has a comment with a code block, and a thread with several replies', () => {
    expect(CONVERSATIONS.some(({ comment }) => comment[1].includes('\n```\n'))).toBe(true);
    expect(CONVERSATIONS.some(({ replies }) => (replies?.length ?? 0) >= 3)).toBe(true);
  });
});
