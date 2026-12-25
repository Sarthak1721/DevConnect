import Form from 'next/form';
import { Suspense, useId } from 'react';
import { SearchBoxSync } from './search-box-sync';

/**
 * The search box. next/form is a plain GET form that navigates without a full page load once React
 * runs; before that, or without JavaScript, the browser itself opens /search?q=….
 *
 * The box belongs to the person typing (no `value`): text typed before React is ready stays.
 */
export function SearchForm() {
  const id = useId();
  return (
    <Form action="/search" role="search" className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium">
        Search posts and people
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id={id}
          type="search"
          name="q"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="search"
          className="min-w-0 flex-1 basis-48 rounded-md border border-line bg-surface px-3 py-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        />
        <button
          type="submit"
          className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Search
        </button>
      </div>
      <Suspense fallback={null}>
        <SearchBoxSync boxId={id} />
      </Suspense>
    </Form>
  );
}
