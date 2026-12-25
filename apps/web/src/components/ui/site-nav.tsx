import Link from 'next/link';

type Place = 'home' | 'explore' | 'search';

/** The line at the top of every page. Phase 14 designs the real header. */
export function SiteNav({
  current,
  feed = false,
  note,
}: {
  current?: Place;
  /** A way back to the feed, for a page people open from there. */
  feed?: boolean;
  /** A few words after the links. */
  note?: string;
}) {
  const link = (href: string, label: string, place?: Place) => (
    <Link
      href={href}
      aria-current={place !== undefined && place === current ? 'page' : undefined}
      className="hover:text-ink aria-[current=page]:text-ink"
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label="Site" className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-sm text-muted">
      {link('/', '~/devconnect', 'home')}
      {feed && link('/feed', 'feed')}
      {link('/explore', 'explore', 'explore')}
      {link('/search', 'search', 'search')}
      {note && <span>{note}</span>}
    </nav>
  );
}
