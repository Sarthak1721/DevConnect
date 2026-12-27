'use client';

import { useInfiniteQuery } from '@tanstack/react-query';
import { PersonRow } from '@/components/people/person-row';
import { Button } from '@/components/ui/button';
import { pagesWithStates, useFollowStates } from '@/hooks/use-follow-states';
import { useListFocus } from '@/hooks/use-list-focus';
import { uniqueBy } from '@/lib/list';
import {
  fetchPeopleSearch,
  resultsSummary,
  SEARCH_STALE_MS,
  searchKeys,
  searchProblem,
} from '@/lib/search-api';
import { OtherSearch, resultsClass, SearchFailed } from './search-messages';

export function PeopleResults({ q }: { q: string }) {
  const query = useInfiniteQuery({
    queryKey: searchKeys.people(q),
    queryFn: ({ pageParam, signal }) => fetchPeopleSearch(q, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    staleTime: SEARCH_STALE_MS,
  });
  const pages = query.data?.pages ?? [];
  // One follow-states request per loaded page of rows, never one per row.
  const usernamesOf = (page: (typeof pages)[number]) => page.people.map((one) => one.username);
  const viewerOf = useFollowStates(pages.map(usernamesOf));
  const known = pagesWithStates(pages, usernamesOf, viewerOf);
  const searching = known.length === 0 && !query.isError;
  // Followers break ties, so a new follow can move someone to the next page: show them once.
  const people = uniqueBy(
    known.flatMap((page) => page.people),
    (person) => person.username,
  );
  const focus = useListFocus(people.map((person) => person.username));
  const nobody = known.length > 0 && people.length === 0;

  return (
    // aria-busy: on a phone "Good to know" waits for it (search-aside.tsx).
    <div aria-busy={searching}>
      <p role="status" className={resultsClass}>
        {people.length > 0 && resultsSummary(people.length, query.hasNextPage, 'person', 'people')}
        {nobody && 'No people found.'}
        {searching &&
          'Searching… If DevConnect has been quiet for a while, waking it can take up to a minute.'}
      </p>
      {query.data === undefined && query.isError && (
        <SearchFailed error={query.error} onRetry={() => void query.refetch()} />
      )}
      {people.length > 0 && (
        <ul className="-mt-3">
          {people.map((person) => (
            <li key={person.username}>
              <PersonRow
                user={person}
                viewer={viewerOf(person.username)}
                skills={person.skills}
                articleRef={focus.register(person.username)}
              />
            </li>
          ))}
        </ul>
      )}
      {nobody && (
        <>
          <p className="text-muted">Everyone listed must match every word. Try fewer words.</p>
          <OtherSearch q={q} type="posts" />
        </>
      )}
      {query.hasNextPage && (
        <Button
          onClick={() => focus.loadMore(query.fetchNextPage)}
          disabled={query.isFetchingNextPage || known.length < pages.length}
          className="mt-4"
        >
          {query.isFetchingNextPage || known.length < pages.length ? 'Loading…' : 'Load more'}
        </Button>
      )}
      {query.isFetchNextPageError && (
        <p role="alert" className="mt-3 text-danger">
          {searchProblem(query.error).message}
        </p>
      )}
    </div>
  );
}
