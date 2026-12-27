import { LineItem } from '@/components/ui/line-item';

/**
 * Shown while posts load. Generic on purpose: it is part of the page's static shell, the same for
 * every visitor.
 */
export function PostSkeleton({ label = 'Loading posts…' }: { label?: string }) {
  return (
    // One window high: what stands below (an aside on a phone, the footer) waits out of sight.
    <div aria-busy="true" className="min-h-svh">
      <LineItem
        as="div"
        hue={null}
        size="post"
        last
        node={<span className="block size-(--node) rounded-full bg-line" />}
      >
        <p role="status" className="text-small text-muted">
          {label} If DevConnect has been quiet for a while, waking it can take up to a minute.
        </p>
        <div aria-hidden="true" className="flex flex-col gap-3 *:rounded-[9px] *:bg-surface">
          <div className="h-4.5 w-45" />
          <div className="h-4.5" />
          <div className="h-4.5 w-[70%]" />
          <div className="h-24 rounded-2xl!" />
        </div>
      </LineItem>
    </div>
  );
}
