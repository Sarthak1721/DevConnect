import type { ComponentProps, ReactNode } from 'react';
import { Field, fieldEdge, type FieldTexts, useFieldIds } from './field';

type TextFieldProps = ComponentProps<'input'> &
  FieldTexts & {
    /** Rendered inside the field's frame, after the input (e.g. a "Show password" button). */
    trailing?: ReactNode;
  };

/** A labelled input. The frame, not the input, has the edge: a button can stand inside it. */
export function TextField({
  label,
  hint,
  error,
  trailing,
  id,
  className = '',
  ...input
}: TextFieldProps) {
  const ids = useFieldIds({ hint, error }, id);
  return (
    <Field ids={ids} label={label} hint={hint} error={error}>
      <div
        className={`flex min-h-12.5 items-center has-[input:focus-visible]:outline-3 has-[input:focus-visible]:outline-offset-3 has-[input:focus-visible]:outline-focus ${fieldEdge(error)}`}
      >
        <input
          id={ids.id}
          aria-invalid={error ? true : undefined}
          aria-describedby={ids.describedBy}
          className={`w-full min-w-0 self-stretch rounded-xl bg-transparent px-4 outline-none placeholder:text-muted ${className}`}
          {...input}
        />
        {trailing}
      </div>
    </Field>
  );
}
