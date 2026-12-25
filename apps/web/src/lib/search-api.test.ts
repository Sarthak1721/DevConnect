import type { Post } from '@devconnect/shared';
import { describe, expect, it } from 'vitest';
import { ApiRequestError } from './api-client';
import { resultsSummary, searchKeys, searchProblem, withoutRepeatedPosts } from './search-api';

const post = (id: string) => ({ id }) as Post;

describe('withoutRepeatedPosts', () => {
  it('shows a post once, on the first page that has it', () => {
    const pages = [
      { posts: [post('a'), post('b')], nextCursor: 'x' },
      { posts: [post('b'), post('c')], nextCursor: null },
    ];
    expect(withoutRepeatedPosts(pages)).toEqual([
      { posts: [post('a'), post('b')], nextCursor: 'x' },
      { posts: [post('c')], nextCursor: null },
    ]);
  });
});

describe('resultsSummary', () => {
  it('counts, and says whether there are more', () => {
    expect(resultsSummary(20, true, 'post', 'posts')).toBe('20 posts shown. There are more.');
    expect(resultsSummary(1, false, 'person', 'people')).toBe("1 person shown. That's all.");
  });
});

describe('searchKeys', () => {
  it('keeps post searches among the posts, so edits and deletes reach them', () => {
    expect(searchKeys.posts('best', 'react').slice(0, 2)).toEqual(searchKeys.allPosts);
    expect(searchKeys.posts('best', 'react')).not.toEqual(searchKeys.posts('newest', 'react'));
  });
});

describe('searchProblem', () => {
  it("shows the API's own message about the text, without a retry", () => {
    const error = new ApiRequestError(400, 'VALIDATION_ERROR', 'x', {
      details: [{ path: 'q', message: 'Use at least one letter or digit.' }],
    });
    expect(searchProblem(error)).toEqual({
      message: 'Use at least one letter or digit.',
      canRetry: false,
    });
  });

  it('says how long to wait after too many searches', () => {
    const limited = (retryAfterSeconds?: number) =>
      searchProblem(
        new ApiRequestError(429, 'RATE_LIMITED', 'x', {
          ...(retryAfterSeconds !== undefined && { retryAfterSeconds }),
        }),
      ).message;
    expect(limited(61)).toBe('Too many searches. Please try again in 2 minutes.');
    expect(limited(5)).toBe('Too many searches. Please try again in 1 minute.');
    expect(limited()).toBe('Too many searches. Please try again in 1 minute.');
  });

  it('offers another try for anything else', () => {
    expect(searchProblem(new Error('boom')).canRetry).toBe(true);
    const refused = new ApiRequestError(400, 'VALIDATION_ERROR', 'x', {
      details: [{ path: 'cursor', message: 'no' }],
    });
    expect(searchProblem(refused).canRetry).toBe(true);
  });
});
