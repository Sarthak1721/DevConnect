import Link from 'next/link';

const LOOK =
  'inline-block max-w-full rounded-full bg-surface px-3.75 py-1.75 leading-snug font-medium wrap-anywhere print:bg-transparent print:p-0';

export function Chip({ href, children }: { href?: string; children: string }) {
  if (href === undefined) return <span className={LOOK}>{children}</span>;
  return (
    <Link href={href} className={`${LOOK} underline-offset-3 hover:underline`}>
      {children}
    </Link>
  );
}
