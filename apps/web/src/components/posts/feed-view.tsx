'use client';

import type { ReactNode } from 'react';
import { AccountPanel } from '@/components/auth/account-panel';
import { RequireAuth } from '@/components/auth/require-auth';
import { QueryProvider } from '@/components/providers/query-provider';
import { FeedPosts } from './feed-posts';
import { PostComposer } from './post-composer';
import { PostList } from './post-list';
import { PostSkeleton } from './post-skeleton';

/**
 * /feed, for signed-in users only: the account panel, the composer and the personalized feed.
 * `latestPosts` is the server-rendered list an empty feed shows below its prompt; nothing here
 * waits for it.
 *
 * The first request of a visit is the session check, so that is where a sleeping API is felt:
 * its placeholder says that waking up can take a while.
 */
export function FeedView({ latestPosts }: { latestPosts: ReactNode }) {
  return (
    <QueryProvider>
      <RequireAuth loading={<PostSkeleton label="Checking your session…" />}>
        {(user) => (
          <div className="space-y-8">
            <AccountPanel user={user} />
            <PostComposer />
            <FeedPosts userId={user.id} latestPosts={latestPosts} />
          </div>
        )}
      </RequireAuth>
    </QueryProvider>
  );
}

/** A Posts section (on /explore and /u/<username>), with its own query cache provider. */
export function PostListSection(props: Parameters<typeof PostList>[0]) {
  return (
    <QueryProvider>
      <PostList {...props} />
    </QueryProvider>
  );
}
