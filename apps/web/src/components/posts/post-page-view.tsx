'use client';

import type { Post } from '@devconnect/shared';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { QueryProvider } from '@/components/providers/query-provider';
import { PostCard } from './post-card';

/**
 * The post on /p/<id>. It keeps its own copy, so an edit shows at once; after a delete, a status
 * takes its place and gets focus, so keyboard and screen-reader users know what happened.
 */
export function PostPageView({ post: initial }: { post: Post }) {
  const [post, setPost] = useState(initial);
  const [deleted, setDeleted] = useState(false);
  const statusRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (deleted) statusRef.current?.focus();
  }, [deleted]);

  if (deleted) {
    return (
      <div
        ref={statusRef}
        tabIndex={-1}
        role="status"
        className="space-y-2 focus-visible:outline-none"
      >
        <p className="font-medium">Post deleted.</p>
        <Link href={`/u/${post.author.username}`} className="text-sm underline underline-offset-4">
          Back to your profile
        </Link>
      </div>
    );
  }

  return (
    <QueryProvider>
      <PostCard post={post} onSaved={setPost} onDeleted={() => setDeleted(true)} />
    </QueryProvider>
  );
}
