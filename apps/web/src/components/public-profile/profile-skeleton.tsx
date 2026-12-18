/**
 * Shown while a profile loads. Generic on purpose (no name, nothing from the URL): it is part of
 * the page's static shell, the same for every profile.
 */
export function ProfileSkeleton() {
  return (
    <div aria-busy="true" className="space-y-6">
      <p role="status" className="text-sm text-muted">
        Loading profile… If DevConnect has been quiet for a while, waking it can take up to a
        minute.
      </p>
      <div aria-hidden="true" className="animate-pulse space-y-4">
        <div className="h-8 w-2/3 rounded bg-line" />
        <div className="h-4 w-1/2 rounded bg-line" />
        <div className="h-24 rounded bg-line" />
      </div>
    </div>
  );
}
