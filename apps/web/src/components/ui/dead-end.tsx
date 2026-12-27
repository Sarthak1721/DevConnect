import type { ReactNode } from 'react';
import { ButtonLink } from './button';
import { Page } from './page';

/** A page that doesn't exist: a line that ends at a buffer, and a way on. */
export function DeadEnd({
  title,
  children,
  href,
  link,
}: {
  title: string;
  children: ReactNode;
  href: string;
  link: string;
}) {
  return (
    <Page>
      <h1 className="mb-6.5 text-title">{title}</h1>
      <svg
        aria-hidden="true"
        viewBox="0 0 410 64"
        width="410"
        height="64"
        fill="none"
        strokeLinecap="round"
        className="h-auto max-w-full"
      >
        <path d="M4 32H400" data-hue="coral" strokeWidth="8" className="stroke-hue" />
        <path d="M404 8V56" stroke="currentColor" strokeWidth="10" />
      </svg>
      <p className="mt-3.5 mb-4.5 text-muted">{children}</p>
      <ButtonLink href={href} variant="primary" size="small">
        {link}
      </ButtonLink>
    </Page>
  );
}
