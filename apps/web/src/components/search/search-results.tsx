'use client';

import type { PostSearchSort } from '@devconnect/shared';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { QueryProvider } from '@/components/providers/query-provider';
import { choiceClass } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { readSearchAddress, type SearchAddress, searchHref } from '@/lib/search-address';
import { PeopleResults } from './people-results';
import { PostResults } from './post-results';

/** Everything below the box, decided by the address alone. */
export function SearchResults() {
  const address = readSearchAddress(useSearchParams());
  const { q, type, sort } = address;

  // Here and not in the page's metadata, which would have to be made on the server for each search.
  useEffect(() => {
    document.title = q === '' ? 'Search · DevConnect' : `${q} · Search · DevConnect`;
  }, [q]);

  return (
    <QueryProvider>
      <div className="pt-5.5">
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
    <div className="mb-6.5 flex flex-wrap items-center justify-between gap-x-6.5 gap-y-2">
      <nav aria-label="What to search" className="flex gap-6.5">
        <Choice href={searchHref({ q, sort })} current={type === 'posts'}>
          Posts
        </Choice>
        <Choice href={searchHref({ q, type: 'people' })} current={type === 'people'}>
          People
        </Choice>
      </nav>
      {type === 'posts' && (
        <nav aria-label="Order" className="flex gap-6.5 text-small">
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
      className={`${choiceClass} py-2.5`}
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
    <div className="flex flex-col gap-4 text-muted">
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
      <ul className="flex flex-wrap gap-2 text-ink">
        {EXAMPLES[type].map((q) => (
          <li key={q}>
            <Chip href={searchHref({ q, type, sort })}>{q}</Chip>
          </li>
        ))}
      </ul>
    </div>
  );
}
