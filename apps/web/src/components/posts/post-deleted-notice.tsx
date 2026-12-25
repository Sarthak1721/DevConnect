import { ArrivalStatus } from '@/components/ui/arrival-status';
import { POST_DELETED_NOTICES, POST_DELETED_PARAM } from '@/lib/post-deleted';

/** "Post deleted." on /u/<me>?deleted=1, after a delete on the post's own page. */
export function PostDeletedNotice() {
  return <ArrivalStatus param={POST_DELETED_PARAM} notices={POST_DELETED_NOTICES} />;
}
