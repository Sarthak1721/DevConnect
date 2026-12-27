'use client';

import type { FormEventHandler, ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { FormError, SavedStatus } from '@/components/ui/form-messages';
import { keepFieldFocus } from '@/lib/keep-field-focus';
import { EditorSection } from './editor-section';
import type { ProfileSectionId } from './sections';

type SectionFormProps = {
  id: ProfileSectionId;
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
 */
export function SectionForm({
  id,
  description,
  onSubmit,
  isSubmitting,
  savedMessage,
  rootError,
  children,
}: SectionFormProps) {
  return (
    <EditorSection id={id} description={description}>
      <form
        onSubmit={onSubmit}
        onMouseDown={keepFieldFocus}
        noValidate
        className="flex flex-col items-stretch gap-4.5"
      >
        {children}
        {rootError && <FormError>{rootError}</FormError>}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button type="submit" variant="primary" size="small" disabled={isSubmitting}>
            {/* The names of the sections are lower-case ids already: "Save basics". */}
            {isSubmitting ? 'Saving…' : `Save ${id}`}
          </Button>
          <SavedStatus>{savedMessage}</SavedStatus>
        </div>
      </form>
    </EditorSection>
  );
}
