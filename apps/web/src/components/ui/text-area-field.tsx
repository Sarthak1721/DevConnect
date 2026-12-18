import { type ComponentProps, type ReactNode, useId } from 'react';

type TextAreaFieldProps = ComponentProps<'textarea'> & {
  label: string;
  /** Help shown under the field, always (e.g. a character counter). */
  hint?: ReactNode;
  /** Validation message; also marks the field invalid for screen readers. */
  error?: string;
};

/** A labelled, multi-line text field, wired like TextField (label, hint and error announced). */
export function TextAreaField({
  label,
  hint,
  error,
  id,
  className,
  ...textarea
}: TextAreaFieldProps) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  const hintId = `${fieldId}-hint`;
  const errorId = `${fieldId}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ');

  return (
    <div className="space-y-1.5">
      <label htmlFor={fieldId} className="block text-sm font-medium">
        {label}
      </label>
      <textarea
        id={fieldId}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        className={`block w-full rounded-md border bg-surface px-3 py-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
          error ? 'border-danger' : 'border-line'
        } ${className ?? ''}`}
        {...textarea}
      />
      {hint && (
        <p id={hintId} className="text-sm text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
