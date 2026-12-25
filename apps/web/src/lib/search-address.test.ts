import { describe, expect, it } from 'vitest';
import { readSearchAddress, searchHref } from './search-address';

const read = (query: string) => readSearchAddress(new URLSearchParams(query));

describe('readSearchAddress', () => {
  it('reads the text, the type and the order', () => {
    expect(read('q=react+native&type=people')).toEqual({
      q: 'react native',
      type: 'people',
      sort: 'best',
    });
    expect(read('q=react&sort=newest').sort).toBe('newest');
  });

  it('falls back to best posts, and tidies the spaces', () => {
    expect(read('')).toEqual({ q: '', type: 'posts', sort: 'best' });
    expect(read('q=%20a%20%20b%20&type=robots&sort=oldest')).toEqual({
      q: 'a b',
      type: 'posts',
      sort: 'best',
    });
  });
});

describe('searchHref', () => {
  it('leaves out the defaults, and the order for people', () => {
    expect(searchHref({ q: '' })).toBe('/search');
    expect(searchHref({ q: 'react', type: 'posts', sort: 'best' })).toBe('/search?q=react');
    expect(searchHref({ q: '', type: 'people' })).toBe('/search?type=people');
    expect(searchHref({ q: 'react', type: 'people', sort: 'newest' })).toBe(
      '/search?q=react&type=people',
    );
  });

  it.each(['c++', 'c#', '100% & more', '"row level security" -x', 'प्रिया', 'UI/UX?'])(
    'survives the round trip: %s',
    (q) => {
      const url = new URL(searchHref({ q, sort: 'newest' }), 'https://example.com');
      expect(readSearchAddress(url.searchParams)).toEqual({ q, type: 'posts', sort: 'newest' });
    },
  );
});
