/** Shown while the comments stream in: the heading's place and two grey comment shapes. */
export function CommentsSkeleton() {
  return (
    <div role="status" aria-label="Loading comments" className="animate-pulse space-y-4">
      <div className="h-6 w-40 rounded bg-line" />
      {[0, 1].map((n) => (
        <div key={n} className="space-y-2">
          <div className="h-4 w-48 rounded bg-line" />
          <div className="h-4 w-full rounded bg-line" />
        </div>
      ))}
    </div>
  );
}
