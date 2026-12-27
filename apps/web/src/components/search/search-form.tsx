import Form from 'next/form';
import { Suspense, useId } from 'react';
import { buttonClass } from '@/components/ui/button';
import { Icon } from '@/components/ui/icons';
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
    <Form action="/search" role="search" className="flex gap-2.5">
      <label htmlFor={id} className="sr-only">
        Search posts and people
      </label>
      <input
        id={id}
        type="search"
        name="q"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        enterKeyHint="search"
        className="min-h-12.5 min-w-0 flex-1 rounded-full border-2 border-edge bg-canvas px-5.5"
      />
      <button type="submit" className={`${buttonClass({ variant: 'primary' })} min-h-12.5!`}>
        <Icon name="search" size={20} />
        Search
      </button>
      <Suspense fallback={null}>
        <SearchBoxSync />
      </Suspense>
    </Form>
  );
}
