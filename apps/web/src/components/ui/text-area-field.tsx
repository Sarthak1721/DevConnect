import type { ComponentProps } from 'react';
import { Field, fieldEdge, type FieldTexts, useFieldIds } from './field';

/** A labelled, multi-line text field, wired like TextField (label, hint and error announced). */
export function TextAreaField({
  label,
  hint,
  error,
  id,
  className = '',
  ...textarea
}: ComponentProps<'textarea'> & FieldTexts) {
  const ids = useFieldIds({ hint, error }, id);
  return (
    <Field ids={ids} label={label} hint={hint} error={error}>
      <textarea
        id={ids.id}
        aria-invalid={error ? true : undefined}
        aria-describedby={ids.describedBy}
        className={`block w-full px-4 py-2.5 placeholder:text-muted ${fieldEdge(error)} ${className}`}
        {...textarea}
      />
    </Field>
  );
}
