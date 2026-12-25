'use client';

import type { PostSearchSort } from '@devconnect/shared';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { QueryProvider } from '@/components/providers/query-provider';
import { readSearchAddress, type SearchAddress, searchHref } from '@/lib/search-address';
import { PeopleResults } from './people-results';
import { PostResults } from './post-results';

/** Everything below the box, decided by the address alone. */
export function SearchResults() {
  const address = readSearchAddress(useSearchParams());
  const { q, type, sort } = address;
  return (
    <QueryProvider>
      <div className="space-y-6">
        <Choices address={address} />
        {q === '' ? (
          <Help type={type} sort={sort} />
        ) : type === 'people' ? (
          <PeopleResults q={q} />
        ) : (
          <PostResults q={q} sort={sort} />
        )}
      </div>
    </QueryProvider>
  );
}

function Choices({ address: { q, type, sort } }: { address: SearchAddress }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-8 gap-y-2 text-sm">
      <nav aria-label="What to search" className="flex gap-4">
        <Choice href={searchHref({ q, sort })} current={type === 'posts'}>
          Posts
        </Choice>
        <Choice href={searchHref({ q, type: 'people' })} current={type === 'people'}>
          People
        </Choice>
      </nav>
      {type === 'posts' && (
        <nav aria-label="Order" className="flex gap-4">
          <Choice href={searchHref({ q })} current={sort === 'best'}>
            Best match
          </Choice>
          <Choice href={searchHref({ q, sort: 'newest' })} current={sort === 'newest'}>
            Newest
          </Choice>
        </nav>
      )}
    </div>
  );
}

function Choice({ href, current, children }: { href: string; current: boolean; children: string }) {
  return (
    <Link
      href={href}
      aria-current={current ? 'page' : undefined}
      className={
        current ? 'font-medium underline underline-offset-4' : 'text-muted hover:underline'
      }
    >
      {children}
    </Link>
  );
}

const EXAMPLES = {
  posts: ['nodejs', '"code review"', 'react -native', 'postgres or redis'],
  people: ['typescript', 'react python'],
};

/** Shown before anything is searched for. */
function Help({ type, sort }: { type: SearchAddress['type']; sort: PostSearchSort }) {
  return (
    <div className="space-y-3 text-muted">
      {type === 'people' ? (
        <p>
          Find developers by name, username or skill. With several words, only people who match all
          of them are listed.
        </p>
      ) : (
        <p>
          Find posts by their words. Put a phrase in quotes, write “or” between alternatives, and a
          minus before a word to leave it out.
        </p>
      )}
      <p>For example:</p>
      <ul className="flex flex-wrap gap-2">
        {EXAMPLES[type].map((q) => (
          <li key={q}>
            <Link
              href={searchHref({ q, type, sort })}
              className="inline-block rounded-md border border-line px-2.5 py-1 font-mono text-sm text-ink hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent"
            >
              {q}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
