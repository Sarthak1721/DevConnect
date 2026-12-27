'use client';

import { useInfiniteQuery } from '@tanstack/react-query';
import { PersonRow } from '@/components/people/person-row';
import { Button } from '@/components/ui/button';
import { useFollowStates } from '@/hooks/use-follow-states';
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
  const viewerOf = useFollowStates(pages.map((page) => page.people.map((one) => one.username)));
  // Followers break ties, so a new follow can move someone to the next page: show them once.
  const people = uniqueBy(
    pages.flatMap((page) => page.people),
    (person) => person.username,
  );
  const focus = useListFocus(people.map((person) => person.username));
  const nobody = query.data !== undefined && people.length === 0;

  return (
    <div>
      <p role="status" className={resultsClass}>
        {people.length > 0 && resultsSummary(people.length, query.hasNextPage, 'person', 'people')}
        {nobody && 'No people found.'}
        {query.isPending &&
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
          disabled={query.isFetchingNextPage}
          className="mt-4"
        >
          {query.isFetchingNextPage ? 'Loading…' : 'Load more'}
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
