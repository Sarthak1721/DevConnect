import { normalizeSearchText, type PostSearchSort } from '@devconnect/shared';

/**
 * The address of a search: /search?q=react&sort=newest, /search?q=priya&type=people. The address is
 * the whole state of the page, so Back, Forward, a reload and a shared link all show the same.
 */
export type SearchType = 'posts' | 'people';
export type SearchAddress = { q: string; type: SearchType; sort: PostSearchSort };

/** Anything unknown in the address counts as the default: a typo there isn't worth an error. */
export function readSearchAddress(params: Pick<URLSearchParams, 'get'>): SearchAddress {
  return {
    q: normalizeSearchText(params.get('q') ?? ''),
    type: params.get('type') === 'people' ? 'people' : 'posts',
    sort: params.get('sort') === 'newest' ? 'newest' : 'best',
  };
}

/** The defaults are left out, and people have no order to choose. */
export function searchHref({
  q,
  type = 'posts',
  sort = 'best',
}: Pick<SearchAddress, 'q'> & Partial<SearchAddress>): string {
  const params = new URLSearchParams();
  if (q !== '') params.set('q', q);
  if (type === 'people') params.set('type', type);
  else if (sort === 'newest') params.set('sort', sort);
  const query = params.toString();
  return query === '' ? '/search' : `/search?${query}`;
}
