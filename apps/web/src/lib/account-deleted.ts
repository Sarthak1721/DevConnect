import type { ArrivalNotice } from './arrival-notice';

/** After deleting an account, the browser leaves for the home page, which confirms it. */
export const ACCOUNT_DELETED_PARAM = 'account';

export const ACCOUNT_DELETED_NOTICES = {
  deleted: { tone: 'status', text: 'Your account is deleted.' },
} as const satisfies Record<'deleted', ArrivalNotice>;

export const AFTER_ACCOUNT_DELETION_PATH = `/?${ACCOUNT_DELETED_PARAM}=deleted`;
