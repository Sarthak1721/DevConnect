import type { ReactNode } from 'react';
import type { Hue } from '@/lib/hues';
import { displayUrl } from '@/lib/profile-format';

/**
 * Links written by users: no ranking credit (nofollow ugc), no access to this page (noopener). On paper, where
 * nobody can click, the address stands behind the name.
 */
export function ExternalLink({
  href,
  className = '',
  children,
}: {
  href: string;
  className?: string;
  children: string;
}) {
  const address = displayUrl(href);
  return (
    <a
      href={href}
      target="_blank"
      rel="nofollow ugc noopener noreferrer"
      data-address={children === address ? undefined : address}
      className={`rounded-md font-semibold wrap-anywhere underline decoration-2 underline-offset-4 print:data-address:after:font-normal print:data-address:after:content-['_('_attr(data-address)_')'] ${className}`}
    >
      {children}
    </a>
  );
}

/** Beside the projects: skills, experience, education. */
export function AsideList({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-4 break-after-avoid text-sub print:mb-1.5 print:text-[14pt]">{title}</h2>
      <ol className="grid gap-4.5 print:gap-2">{children}</ol>
    </section>
  );
}

/** One job or one course of study. Its dot has the colour of its branch in the career graph, if it has one. */
export function CareerListItem({
  hue,
  title,
  place,
  time,
  description,
}: {
  hue: Hue | undefined;
  title: string;
  place: string;
  time: string;
  description?: string | null;
}) {
  return (
    <li className="grid break-inside-avoid grid-cols-[0.875rem_minmax(0,1fr)] gap-x-3 leading-[1.4]">
      <span
        aria-hidden="true"
        data-hue={hue}
        className={`mt-[5px] size-3.5 rounded-full ${hue ? 'bg-hue' : 'bg-edge'}`}
      />
      <div className="wrap-anywhere">
        <p className="font-bold">{title}</p>
        <p>{place}</p>
        <p className="text-small text-muted">{time}</p>
        {description && <p className="mt-1 whitespace-pre-line text-muted">{description}</p>}
      </div>
    </li>
  );
}
