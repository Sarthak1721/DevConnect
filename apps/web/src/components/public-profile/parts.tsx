import type { ReactNode } from 'react';

/** Links written by users: no ranking credit (nofollow ugc), no access to this page (noopener). */
export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="nofollow ugc noopener noreferrer"
      className="underline underline-offset-4 hover:text-accent"
    >
      {children}
    </a>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="font-mono text-sm tracking-wide text-muted uppercase">{title}</h2>
      {children}
    </section>
  );
}
