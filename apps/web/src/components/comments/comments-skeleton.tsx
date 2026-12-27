import { LineItem } from '@/components/ui/line-item';
import { COMMENTS_FRAME } from './comments-frame';

/**
 * Shown while the comments stream in: the heading's place and two grey stations. Not before the post is there:
 * its own skeleton is one window high, and this one would jump up from below when only the post arrives.
 */
export function CommentsSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading comments"
      aria-busy="true"
      className={`[[aria-busy=true]~&]:hidden ${COMMENTS_FRAME}`}
    >
      <div className="mb-5 h-8 w-45 rounded-[9px] bg-surface" />
      {[0, 1].map((n) => (
        <LineItem
          key={n}
          as="div"
          hue={null}
          size="comment"
          last={n === 1}
          node={<span className="block size-(--node) rounded-full bg-line" />}
        >
          <div className="h-4.5 w-45 rounded-[9px] bg-surface" />
          <div className="mb-3 h-4.5 rounded-[9px] bg-surface" />
        </LineItem>
      ))}
    </div>
  );
}
