'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSession } from '@/hooks/use-session';
import { choiceClass } from './button';

export function CurrentSiteLinks() {
  return <SiteLinks path={usePathname()} />;
}

/** Feed is only for people who are signed in; until that is known, CSS goes by the hint (lib/start-script.ts). */
export function SiteLinks({ path }: { path?: string }) {
  const { status } = useSession();
  const link = (href: string, label: string) => (
    <Link
      href={href}
      aria-current={path === href ? 'page' : undefined}
      className={`${choiceClass} pt-2 pb-2.5 sm:py-2.5`}
    >
      {label}
    </Link>
  );
  return (
    <ul className="flex gap-6 sm:gap-6.5">
      {status !== 'anonymous' && (
        <li className={status === 'loading' ? 'hidden signed-in:block' : undefined}>
          {link('/feed', 'Feed')}
        </li>
      )}
      <li>{link('/explore', 'Explore')}</li>
      <li>{link('/search', 'Search')}</li>
    </ul>
  );
}
