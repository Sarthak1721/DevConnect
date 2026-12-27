import Link from 'next/link';
import { Suspense } from 'react';
import { AccountMenu } from './account-menu';
import { Appearance } from './appearance';
import { CurrentSiteLinks, SiteLinks } from './site-links';

/** On top of every page, once, in the layout. On a phone the links have a row of their own. */
export function SiteHeader() {
  return (
    <header className="mx-auto flex w-full max-w-7xl flex-wrap items-center gap-x-1 px-4 pt-2 sm:gap-x-7 sm:min-h-21 sm:px-8 sm:pt-0 min-[56.25rem]:px-14 print:hidden">
      <Link
        href="/"
        className="flex min-h-11 items-center gap-2.25 rounded-md text-brand font-extrabold tracking-[-0.03em]"
      >
        <Logo />
        DevConnect
      </Link>
      <nav aria-label="Main" className="order-3 basis-full sm:order-none sm:flex-1 sm:basis-auto">
        {/* Which page this is isn't known while /p/[id] is built, so only this list waits for it: the same
            links, without the mark. */}
        <Suspense fallback={<SiteLinks />}>
          <CurrentSiteLinks />
        </Suspense>
      </nav>
      <div className="ml-auto flex items-center sm:gap-1.5">
        <Appearance />
        <AccountMenu />
      </div>
    </header>
  );
}

function Logo() {
  return (
    <svg
      aria-hidden="true"
      width="26"
      height="26"
      viewBox="0 0 26 26"
      fill="none"
      strokeWidth="4"
      strokeLinecap="round"
      data-hue="coral"
      className="shrink-0"
    >
      <path d="M7 3v20" stroke="currentColor" />
      <path d="M7 18v-1a5 5 0 0 1 5-5h2a5 5 0 0 0 5-5V6" className="stroke-hue" />
      <circle cx="19" cy="5" r="3.5" className="fill-hue" />
    </svg>
  );
}
