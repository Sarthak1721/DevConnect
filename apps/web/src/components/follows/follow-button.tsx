'use client';

const CONTROL =
  'rounded-md border px-3 py-1.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60';

/**
 * Follow or Unfollow: the label is the action a click performs, and the accessible name says whom
 * it is about ("Unfollow Riya06"). No aria-pressed: the changing label already carries the state,
 * and with both a screen reader would announce it twice.
 */
export function FollowButton({
  name,
  following,
  disabled = false,
  onClick,
}: {
  name: string;
  following: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  const action = following ? 'Unfollow' : 'Follow';
  return (
    <button
      type="button"
      aria-label={`${action} ${name}`}
      disabled={disabled}
      onClick={onClick}
      className={`${CONTROL} ${
        following
          ? 'border-line hover:bg-surface'
          : 'border-accent bg-accent text-on-accent hover:bg-accent-hover'
      }`}
    >
      {action}
    </button>
  );
}

export function FollowsYouBadge() {
  return (
    <span className="rounded-full border border-line px-2 py-0.5 text-xs text-muted">
      Follows you
    </span>
  );
}

export function FollowError({ message }: { message: string | undefined }) {
  if (!message) return null;
  return (
    <p role="alert" className="text-sm text-danger">
      {message}
    </p>
  );
}
