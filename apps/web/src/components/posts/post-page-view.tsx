'use client';

import type { Post } from '@devconnect/shared';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { QueryProvider } from '@/components/providers/query-provider';
import { afterDeletePath } from '@/lib/post-deleted';
import { PostCard } from './post-card';

/**
 * The post on /p/<id>. It keeps its own copy, so an edit shows at once.
 *
 * After a delete this page can't confirm it: the Server Action that expires the post's cache
 * re-renders the page, which is "not found" by then. So once the delete and the cache refresh have
 * both finished, the author goes to their own profile, where "Post deleted." is shown
 * (PostDeletedNotice). replace, not push: Back mustn't lead to the deleted post.
 */
export function PostPageView({ post: initial }: { post: Post }) {
  const router = useRouter();
  const [post, setPost] = useState(initial);

  return (
    <QueryProvider>
      <PostCard
        post={post}
        onSaved={setPost}
        onDeleteFinished={() => router.replace(afterDeletePath(post.author.username))}
      />
    </QueryProvider>
  );
}
