import type { AuthUser } from '@devconnect/shared';

/**
 * Tells password managers whose password this form is about, so they update the right entry. Not for
 * people: the page already belongs to the signed-in account.
 */
export function AccountEmail({ user }: { user: AuthUser }) {
  return (
    <input
      type="email"
      name="username"
      autoComplete="username"
      value={user.email}
      readOnly
      tabIndex={-1}
      aria-hidden="true"
      className="sr-only"
    />
  );
}
