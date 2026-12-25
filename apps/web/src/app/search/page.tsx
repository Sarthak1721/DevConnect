import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SearchForm } from '@/components/search/search-form';
import { SearchResults } from '@/components/search/search-results';
import { SiteNav } from '@/components/ui/site-nav';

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
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-6 py-16">
      <SiteNav current="search" />
      <h1 className="text-3xl font-semibold tracking-tight">Search</h1>
      <SearchForm />
      <noscript>
        <p className="text-muted">Showing the results needs JavaScript.</p>
      </noscript>
      <Suspense fallback={null}>
        <SearchResults />
      </Suspense>
    </main>
  );
}
