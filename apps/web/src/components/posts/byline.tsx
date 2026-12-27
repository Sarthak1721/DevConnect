import type { Author } from '@devconnect/shared';
import Link from 'next/link';
import type { ReactNode } from 'react';

/** The first line of a post or a comment: who wrote it, and what else belongs there. */
export function Byline({
  author,
  authorId,
  size = 'post',
  children,
}: {
  author: Author;
  /** Names the <article> after its author. */
  authorId: string;
  size?: 'post' | 'comment';
  children: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 leading-[1.3]">
      <Link
        id={authorId}
        href={`/u/${author.username}`}
        className="min-w-0 rounded-md py-[3px] wrap-anywhere hover:underline"
      >
        <b className={`font-extrabold ${size === 'post' ? 'text-person' : ''}`}>{author.name}</b>{' '}
        <span className="text-small text-muted">@{author.username}</span>
      </Link>
      {children}
    </header>
  );
}
