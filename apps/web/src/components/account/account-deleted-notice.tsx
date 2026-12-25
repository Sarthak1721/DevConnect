import { ArrivalStatus } from '@/components/ui/arrival-status';
import { ACCOUNT_DELETED_NOTICES, ACCOUNT_DELETED_PARAM } from '@/lib/account-deleted';

/** "Your account is deleted." on /?account=deleted. */
export function AccountDeletedNotice() {
  return <ArrivalStatus param={ACCOUNT_DELETED_PARAM} notices={ACCOUNT_DELETED_NOTICES} />;
}
