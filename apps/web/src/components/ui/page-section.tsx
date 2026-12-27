import type { ReactNode, Ref } from 'react';
import type { Hue } from '@/lib/hues';
import { Aside, AsideSection } from './page';
import { LineItem } from './line-item';

/** One part of a settings page: a station on the page's line, and a link in "On this page". */
export type SectionInfo = {
  /** Its address on the page: #basics. */
  id: string;
  title: string;
  /** 'danger': what can't be undone. */
  hue: Hue | 'danger';
};

export function PageSection({
  section: { id, title, hue },
  last,
  description,
  headingRef,
  children,
}: {
  section: SectionInfo;
  last: boolean;
  description?: ReactNode;
  /** For the focus, when what had it is gone. */
  headingRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}) {
  const headingId = `${id}-heading`;
  return (
    <section id={id} aria-labelledby={headingId} className="scroll-mt-8">
      <LineItem
        as="div"
        hue={hue}
        size="section"
        last={last}
        node={<span className="block size-(--node) rounded-full border-7 border-hue" />}
      >
        <div className="flex max-w-160 flex-col gap-4.5">
          <div className="flex flex-col gap-2">
            <h2
              id={headingId}
              ref={headingRef}
              tabIndex={headingRef ? -1 : undefined}
              className="text-heading"
            >
              {title}
            </h2>
            {description && <p className="text-muted">{description}</p>}
          </div>
          {children}
        </div>
      </LineItem>
    </section>
  );
}

/** Links to the sections, beside them. Below 1,004 px it would stand after everything it leads to: not there. */
export function OnThisPage({ sections }: { sections: readonly SectionInfo[] }) {
  return (
    <Aside className="hidden! pt-19 min-[62.75rem]:flex!">
      <nav aria-label="Sections">
        <AsideSection title="On this page">
          <ul>
            {sections.map(({ id, title, hue }) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  data-hue={hue}
                  className="inline-flex min-h-10.5 items-center gap-3 rounded-md font-medium hover:underline"
                >
                  <span aria-hidden="true" className="size-3.5 rounded-full bg-hue" />
                  {title}
                </a>
              </li>
            ))}
          </ul>
        </AsideSection>
      </nav>
    </Aside>
  );
}
