'use client';

import type { PostPage } from '@devconnect/shared';
import { AccountPanel } from '@/components/auth/account-panel';
import { RequireAuth } from '@/components/auth/require-auth';
import { QueryProvider } from '@/components/providers/query-provider';
import { PostComposer } from './post-composer';
import { PostList } from './post-list';

/**
 * /feed until Phase 9 brings the personalized feed: the account panel and the composer (signed-in
 * users only) above the latest posts from everyone. Both share one query cache, so a new post shows at once.
 */
export function FeedView({ initialPage }: { initialPage: PostPage }) {
  return (
    <QueryProvider>
      <RequireAuth>
        {(user) => (
          <div className="space-y-8">
            <AccountPanel user={user} />
            <PostComposer />
          </div>
        )}
      </RequireAuth>
      <PostList
        source={{ kind: 'latest' }}
        initialPage={initialPage}
        title="Latest posts"
        emptyText="No posts yet. Be the first."
      />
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
