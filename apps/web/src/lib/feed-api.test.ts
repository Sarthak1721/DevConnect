import type { FollowResult, Post, PostPage } from '@devconnect/shared';
import { InfiniteQueryObserver, QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { feedKeys, feedScreen } from './feed-api';
import { afterFollowChange } from './follows-api';
import { addOwnPost, postKeys, type PostListData } from './posts-api';

function post(n: number, username = 'ada'): Post {
  return {
    id: `01953f2a-7c1e-7b40-9a11-${String(n).padStart(12, '0')}`,
    author: { username, name: username, avatarUrl: null },
    content: `post ${n}`,
    image: null,
    createdAt: '2026-12-24T09:30:00.123Z',
    editedAt: null,
    likeCount: 0,
    commentCount: 0,
  };
}

const listOf = (...posts: Post[]): PostListData => ({
  pages: [{ posts, nextCursor: null }],
  pageParams: [null],
});

const me = { id: 'u1', username: 'me-myself' };
const followed: FollowResult = { following: true, followerCount: 1 };

describe('feedScreen', () => {
  it.each([
    ['loading', { data: undefined, isError: false }],
    ['error', { data: undefined, isError: true }],
    ['empty', { data: listOf(), isError: false }],
    ['posts', { data: listOf(post(1)), isError: false }],
    // A failed refetch keeps what is on screen.
    ['posts', { data: listOf(post(1)), isError: true }],
    ['empty', { data: listOf(), isError: true }],
  ] as const)('%s', (screen, query) => {
    expect(feedScreen(query)).toBe(screen);
  });

  it('stays "empty" while an empty feed is fetched again', async () => {
    const client = new QueryClient();
    client.setQueryData(feedKeys.list(me.id), listOf());
    let answer: (page: PostPage) => void = () => undefined;
    const observer = new InfiniteQueryObserver<
      PostPage,
      Error,
      PostListData,
      readonly unknown[],
      string | null
    >(client, {
      queryKey: feedKeys.list(me.id),
      queryFn: () => new Promise<PostPage>((resolve) => (answer = resolve)),
      initialPageParam: null,
      getNextPageParam: (page) => page.nextCursor,
      staleTime: Infinity,
    });
    const stop = observer.subscribe(() => undefined);

    const refetch = observer.refetch();
    expect(observer.getCurrentResult().isFetching).toBe(true);
    expect(feedScreen(observer.getCurrentResult())).toBe('empty');

    answer({ posts: [post(1)], nextCursor: null });
    await refetch;
    expect(feedScreen(observer.getCurrentResult())).toBe('posts');
    stop();
  });
});

describe('the feed after a follow', () => {
  it('keeps the posts and marks them stale, for this viewer only', () => {
    const client = new QueryClient();
    const [mine, other] = [feedKeys.list(me.id), feedKeys.list('u2')];
    client.setQueryData(mine, listOf(post(1)));
    client.setQueryData(other, listOf(post(1)));

    afterFollowChange(client, me, 'linus', followed);

    expect(client.getQueryData(mine)).toEqual(listOf(post(1)));
    expect(client.getQueryState(mine)?.isInvalidated).toBe(true);
    expect(client.getQueryState(other)?.isInvalidated).toBe(false);
  });

  it('leaves no data of an empty feed, so the next visit starts from "loading"', () => {
    const client = new QueryClient();
    client.setQueryData(feedKeys.list(me.id), listOf());

    afterFollowChange(client, me, 'linus', followed);

    expect(client.getQueryData(feedKeys.list(me.id))).toBeUndefined();
  });

  it('drops the answer of a first request that started before the follow', async () => {
    const client = new QueryClient();
    const answers: ((page: PostPage) => void)[] = [];
    const observer = new InfiniteQueryObserver<
      PostPage,
      Error,
      PostListData,
      readonly unknown[],
      string | null
    >(client, {
      queryKey: feedKeys.list(me.id),
      queryFn: () => new Promise<PostPage>((resolve) => answers.push(resolve)),
      initialPageParam: null,
      getNextPageParam: (page) => page.nextCursor,
    });
    const stop = observer.subscribe(() => undefined);
    await expect.poll(() => answers.length).toBe(1);

    afterFollowChange(client, me, 'linus', followed);
    await expect.poll(() => answers.length).toBe(2);

    answers[0]?.({ posts: [], nextCursor: null }); // from before the follow
    answers[1]?.({ posts: [post(1, 'linus')], nextCursor: null });
    await expect.poll(() => observer.getCurrentResult().isSuccess).toBe(true);
    expect(observer.getCurrentResult().data).toEqual(listOf(post(1, 'linus')));
    stop();
  });
});

describe("the viewer's own new post", () => {
  it('goes on top of the cached public lists, never into the feed', () => {
    const client = new QueryClient();
    client.setQueryData(feedKeys.list(me.id), listOf(post(1)));
    client.setQueryData(postKeys.latest(), listOf(post(1)));

    addOwnPost(client, post(2, me.username));

    expect(client.getQueryData(postKeys.latest())).toEqual(listOf(post(2, me.username), post(1)));
    expect(client.getQueryData(feedKeys.list(me.id))).toEqual(listOf(post(1)));
    expect(client.getQueryState(feedKeys.list(me.id))?.isInvalidated).toBe(false);
    // Their own list isn't loaded, so it isn't created with a single post in it.
    expect(client.getQueryData(postKeys.byUser(me.username))).toBeUndefined();
  });
});
