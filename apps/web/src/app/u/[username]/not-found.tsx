import Link from 'next/link';

/** Shown for an unknown or impossible username. */
export default function ProfileNotFound() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-6 py-16">
      <h1 className="text-2xl font-semibold tracking-tight">No developer with this username</h1>
      <p className="text-muted">Check the address, or the name may have changed.</p>
      <Link href="/" className="font-medium underline underline-offset-4">
        Go to DevConnect
      </Link>
    </main>
  );
}
