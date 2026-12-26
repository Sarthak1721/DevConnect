'use client';

import type { FormEventHandler, ReactNode } from 'react';
import { keepFieldFocus } from '@/lib/keep-field-focus';

type SectionFormProps = {
  /** Unique within the page; used for the heading's id. */
  id: string;
  title: string;
  description?: ReactNode;
  onSubmit: FormEventHandler<HTMLFormElement>;
  isSubmitting: boolean;
  /** Shown (and announced) after a successful save. */
  savedMessage: string | null;
  /** A problem that isn't about one field (network, server). */
  rootError?: string;
  children: ReactNode;
};

/**
 * One section of the profile editor: a heading, its fields and its own Save button. Each section
 * saves only its own fields, so a problem in one never blocks another.
 *
 * The status line is always in the page (role="status", polite): screen readers announce text
 * that appears in an existing live region, but often miss a live region that appears with its
 * text. Failures use role="alert", announced at once.
 */
export function SectionForm({
  id,
  title,
  description,
  onSubmit,
  isSubmitting,
  savedMessage,
  rootError,
  children,
}: SectionFormProps) {
  const headingId = `${id}-heading`;
  return (
    <section
      aria-labelledby={headingId}
      className="space-y-5 rounded-lg border border-line bg-surface p-6"
    >
      <div className="space-y-1">
        <h2 id={headingId} className="text-lg font-semibold">
          {title}
        </h2>
        {description && <p className="text-sm text-muted">{description}</p>}
      </div>

      <form onSubmit={onSubmit} onMouseDown={keepFieldFocus} noValidate className="space-y-5">
        {children}

        {rootError && (
          <p role="alert" className="rounded-md border border-danger px-3 py-2 text-sm text-danger">
            {rootError}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={isSubmitting}
            className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-on-accent hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
          >
            {isSubmitting ? 'Saving…' : `Save ${title.toLowerCase()}`}
          </button>
          <p role="status" className="text-sm text-success">
            {savedMessage}
          </p>
        </div>
      </form>
    </section>
  );
}

/** Classes shared by the editor's secondary buttons (add, remove, move). */
export const secondaryButton =
  'rounded-md border border-line px-3 py-1.5 text-sm font-medium hover:bg-canvas focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50';
