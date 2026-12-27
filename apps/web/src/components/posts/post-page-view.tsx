'use client';

import type { Post } from '@devconnect/shared';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { QueryProvider } from '@/components/providers/query-provider';
import { usePostStates } from '@/hooks/use-post-states';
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
export function PostPageView({ post }: { post: Post }) {
  return (
    <QueryProvider>
      <PostPageCard initial={post} />
    </QueryProvider>
  );
}

/** Inside the provider: the viewer's state of this one post (docs/adr/0021). */
function PostPageCard({ initial }: { initial: Post }) {
  const router = useRouter();
  const [post, setPost] = useState(initial);
  const viewerOf = usePostStates([[post.id]]);

  return (
    <>
      {/* Every page has one main heading: people with a screen reader jump to it. */}
      <h1 className="sr-only">Post by {post.author.name}</h1>
      <PostCard
        as="div"
        onItsPage
        post={post}
        viewer={viewerOf(post.id)}
        onSaved={setPost}
        onDeleteFinished={() => router.replace(afterDeletePath(post.author.username))}
      />
    </>
  );
}
