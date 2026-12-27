import { DeadEnd } from '@/components/ui/dead-end';

/** Shown for an unknown, malformed or deleted post id. */
export default function PostNotFound() {
  return (
    <DeadEnd title="This post doesn't exist" href="/explore" link="See the latest posts">
      It may have been deleted, or the address is wrong.
    </DeadEnd>
  );
}
