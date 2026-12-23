import Link from 'next/link';

/** Shown for an unknown, malformed or deleted post id. */
export default function PostNotFound() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-6 py-16">
      <h1 className="text-2xl font-semibold tracking-tight">This post doesn&apos;t exist</h1>
      <p className="text-muted">It may have been deleted, or the address is wrong.</p>
      <Link href="/explore" className="font-medium underline underline-offset-4">
        See the latest posts
      </Link>
    </main>
  );
}
