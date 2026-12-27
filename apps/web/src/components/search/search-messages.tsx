import Link from 'next/link';
import { linkClass } from '@/components/ui/button';
import { Failure } from '@/components/ui/failure';
import { type SearchType, searchHref } from '@/lib/search-address';
import { searchProblem } from '@/lib/search-api';

/** The first page failed: the API's own words about the text, or a sentence and another try. */
export function SearchFailed({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { message, canRetry } = searchProblem(error);
  return <Failure message={message} onRetry={canRetry ? onRetry : undefined} />;
}

/** Below "nothing found": the same search in the other type. */
export function OtherSearch({ q, type }: { q: string; type: SearchType }) {
  return (
    <p className="mt-4">
      <Link href={searchHref({ q, type })} className={linkClass}>
        {type === 'people' ? 'Search people for this instead' : 'Search posts for this instead'}
      </Link>
    </p>
  );
}

/** How many were found. Always there: a screen reader only reads out a change inside an element it already knows. */
export const resultsClass = 'mb-5.5 text-small text-muted empty:mb-0';
