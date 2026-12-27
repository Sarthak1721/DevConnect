'use client';

import { Button } from '@/components/ui/button';

/**
 * Follow or Unfollow: the label is the action a click performs, and the accessible name says whom
 * it is about ("Unfollow Riya06"). No aria-pressed: the changing label already carries the state,
 * and with both a screen reader would announce it twice.
 */
export function FollowButton({
  name,
  following,
  disabled = false,
  size,
  className,
  onClick,
}: {
  name: string;
  following: boolean;
  disabled?: boolean;
  size?: 'small';
  className?: string;
  onClick: () => void;
}) {
  const action = following ? 'Unfollow' : 'Follow';
  return (
    <Button
      variant={following ? 'secondary' : 'primary'}
      size={size}
      aria-label={`${action} ${name}`}
      disabled={disabled}
      onClick={onClick}
      className={className}
    >
      {action}
    </Button>
  );
}

export function FollowsYouBadge() {
  return (
    <span className="inline-block rounded-full bg-surface px-2.5 py-0.5 text-small text-muted">
      Follows you
    </span>
  );
}

export function FollowError({ message }: { message: string | undefined }) {
  if (!message) return null;
  return (
    <p role="alert" className="text-danger">
      {message}
    </p>
  );
}
