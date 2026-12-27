import type { ReactNode, Ref } from 'react';
import { Icon } from './icons';

/** A problem that isn't about one field (network, server), announced at once. */
export function FormError({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="rounded-2xl border-2 border-danger px-4 py-2.5 font-medium text-danger"
    >
      {children}
    </p>
  );
}

/**
 * "Saved." It is always in the page, empty or not: screen readers announce a text that appears in a live region,
 * but often miss a live region that appears together with its text.
 */
export function SavedStatus({
  ref,
  children,
}: {
  /** For the focus, when what had it changes. */
  ref?: Ref<HTMLParagraphElement>;
  children: string | null | undefined | false;
}) {
  return (
    <p
      ref={ref}
      role="status"
      tabIndex={ref ? -1 : undefined}
      className="flex items-start gap-1.5 font-semibold text-success outline-none"
    >
      {children && (
        <>
          <Icon name="check" size={19} className="mt-1" />
          {children}
        </>
      )}
    </p>
  );
}
