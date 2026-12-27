'use client';

import { useSearchParams } from 'next/navigation';
import { Aside, AsideSection } from '@/components/ui/page';
import { readSearchAddress, type SearchType } from '@/lib/search-address';

/** Beside the results: what helps with the kind of search in the address. */
export function SearchAside() {
  return <GoodToKnow type={readSearchAddress(useSearchParams()).type} />;
}

/** On a phone it stands below the results and comes only with them, or it would jump. */
export function GoodToKnow({ type }: { type: SearchType }) {
  return (
    <Aside className="max-[62.75rem]:group-has-[[aria-busy=true]]/page:hidden">
      <AsideSection title="Good to know">
        <p className="text-muted">
          {type === 'people'
            ? 'Search by name, username or skill.'
            : 'Quotes find words together: "binary search". A minus leaves a word out: queue -redis.'}
        </p>
      </AsideSection>
    </Aside>
  );
}
