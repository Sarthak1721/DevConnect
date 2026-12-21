/**
 * Shown while posts load. Generic on purpose: it is part of the page's static shell, the same for
 * every visitor.
 */
export function PostSkeleton({ label = 'Loading posts…' }: { label?: string }) {
  return (
    <div aria-busy="true" className="space-y-4">
      <p role="status" className="text-sm text-muted">
        {label} If DevConnect has been quiet for a while, waking it can take up to a minute.
      </p>
      <div aria-hidden="true" className="animate-pulse space-y-3">
        <div className="h-4 w-1/3 rounded bg-line" />
        <div className="h-20 rounded bg-line" />
      </div>
    </div>
  );
}
