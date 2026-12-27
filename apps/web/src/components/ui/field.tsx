import { type ReactNode, useId } from 'react';

export type FieldTexts = {
  label: string;
  /** Help shown under the field, always. */
  hint?: ReactNode;
  /** Validation message; also marks the field invalid for screen readers. */
  error?: string;
};

/**
 * What connects a field with its texts: the <label> with the input (a click on it focuses the field), and
 * aria-describedby, which makes screen readers read the hint and the error together with the label.
 */
export function useFieldIds({ hint, error }: Pick<FieldTexts, 'hint' | 'error'>, given?: string) {
  const generated = useId();
  const id = given ?? generated;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ');
  return { id, hintId, errorId, describedBy: describedBy || undefined };
}

/** Label above, hint and error below: around every field of every form. */
export function Field({
  ids: { id, hintId, errorId },
  label,
  hint,
  error,
  children,
}: FieldTexts & { ids: ReturnType<typeof useFieldIds>; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="self-start text-small font-semibold">
        {label}
      </label>
      {children}
      {hint && (
        <p id={hintId} className="text-small text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-small font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/** The edge of something to write in: 3:1 against the page, so that everyone finds it. */
export function fieldEdge(error: unknown): string {
  return `rounded-[14px] border-2 bg-canvas ${error ? 'border-danger' : 'border-edge'}`;
}
