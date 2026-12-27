import type { Metadata } from 'next';
import { Suspense } from 'react';
import { GoodToKnow, SearchAside } from '@/components/search/search-aside';
import { SearchForm } from '@/components/search/search-form';
import { SearchResults } from '@/components/search/search-results';
import { Page } from '@/components/ui/page';

export const metadata: Metadata = {
  title: 'Search',
  description: 'Find posts by their words, and developers by name or skill.',
  // Endless addresses with the same few posts are of no use in a search engine.
  robots: { index: false },
};

/**
 * /search (public): a static page, the same HTML for every search. The browser reads the address and
 * asks the API itself, so a new search costs one API request and nothing on the web server.
 *
 * The form stands outside Suspense, so it's in the HTML at once and works without JavaScript.
 */
export default function SearchPage() {
  return (
    <Page
      aside={
        <Suspense fallback={<GoodToKnow type="posts" />}>
          <SearchAside />
        </Suspense>
      }
    >
      <h1 className="mb-6 text-title">Search</h1>
      <SearchForm />
      <noscript>
        <p className="mt-5.5 text-muted">Showing the results needs JavaScript.</p>
      </noscript>
      <Suspense fallback={null}>
        <SearchResults />
      </Suspense>
    </Page>
  );
}
