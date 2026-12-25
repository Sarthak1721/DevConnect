import Link from 'next/link';
import { type SearchType, searchHref } from '@/lib/search-address';
import { searchProblem } from '@/lib/search-api';

export const SEARCH_BUTTON =
  'rounded-md border border-line px-4 py-2 text-sm font-medium hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60';

/** The first page failed: the API's own words about the text, or a sentence and another try. */
export function SearchFailed({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { message, canRetry } = searchProblem(error);
  return (
    <div className="space-y-3">
      <p role="alert" className="text-muted">
        {message}
      </p>
      {canRetry && (
        <button type="button" onClick={onRetry} className={SEARCH_BUTTON}>
          Try again
        </button>
      )}
    </div>
  );
}

/** Below "nothing found": the same search in the other type. */
export function OtherSearch({ q, type }: { q: string; type: SearchType }) {
  return (
    <Link href={searchHref({ q, type })} className="font-medium underline underline-offset-4">
      {type === 'people' ? 'Search people for this instead' : 'Search posts for this instead'}
    </Link>
  );
}
