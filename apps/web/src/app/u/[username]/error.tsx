'use client';

/**
 * Shown when the profile couldn't be loaded (API down, timeout). The error isn't cached, so
 * "Try again" (retry) really fetches again. No error detail is shown: it could reveal internals.
 */
export default function ProfileError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-6 py-16">
      <div role="alert" className="space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">
          This profile couldn&apos;t be loaded
        </h1>
        <p className="text-muted">
          DevConnect may be waking up after a quiet spell. Please try again in a moment.
        </p>
      </div>
      <button
        type="button"
        onClick={() => retry()}
        className="self-start rounded-md bg-accent px-4 py-2 font-medium text-on-accent hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        Try again
      </button>
    </main>
  );
}
