import Link from 'next/link';
import type { ComponentProps } from 'react';

type Look = {
  /** The one thing to do here; something else; a button without an edge; something that can't be undone. */
  variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
  size?: 'normal' | 'small';
};

const VARIANTS = {
  primary: 'border-ink bg-ink text-canvas enabled:hover:bg-ink/85 [a]:hover:bg-ink/85',
  secondary: 'border-ink enabled:hover:bg-surface [a]:hover:bg-surface',
  quiet: 'border-transparent enabled:hover:bg-surface [a]:hover:bg-surface',
  danger: 'border-danger text-danger enabled:hover:bg-surface [a]:hover:bg-surface',
};

const SIZES = {
  normal: 'min-h-11.5 gap-2 px-5 text-base',
  small: 'min-h-9.5 gap-1.5 px-4 text-small',
};

/** How a button looks (docs/design/drawings/states.html), also for a link that does the job of one. */
export function buttonClass({ variant = 'secondary', size = 'normal' }: Look = {}): string {
  return `inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full border-2 py-1 leading-tight font-semibold disabled:cursor-default disabled:opacity-50 ${VARIANTS[variant]} ${SIZES[size]}`;
}

/** type="button" unless told otherwise: a forgotten type would send the form around it. */
export function Button({
  variant,
  size,
  className = '',
  type = 'button',
  ...button
}: Look & ComponentProps<'button'>) {
  return (
    <button type={type} className={`${buttonClass({ variant, size })} ${className}`} {...button} />
  );
}

export function ButtonLink({
  variant,
  size,
  className = '',
  ...link
}: Look & ComponentProps<typeof Link>) {
  return <Link className={`${buttonClass({ variant, size })} ${className}`} {...link} />;
}

/** The quiet row under a post or a comment: Like, comments, Edit, Reply. */
export const actionClass =
  'inline-flex cursor-pointer items-center gap-1.75 rounded-full px-3 text-small leading-none font-medium text-muted enabled:hover:bg-surface enabled:hover:text-ink disabled:cursor-default [a]:hover:bg-surface [a]:hover:text-ink';

/** Choices of which one is the current page: thick, with a line below. */
export const choiceClass =
  'block rounded-md font-medium underline-offset-4 hover:underline aria-[current=page]:rounded-none aria-[current=page]:font-extrabold aria-[current=page]:shadow-[inset_0_-4px_var(--color-ink)] aria-[current=page]:hover:no-underline';

/** A link in a text, or standing alone. */
export const linkClass =
  'font-semibold underline decoration-2 underline-offset-3 hover:decoration-3 rounded-md';
