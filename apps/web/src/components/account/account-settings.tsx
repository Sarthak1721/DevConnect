'use client';

import { Fragment } from 'react';
import { RequireAuth } from '@/components/auth/require-auth';
import { ChangePasswordForm } from './change-password-form';
import { DeleteAccount } from './delete-account';

/** The key remounts everything if a different account signs in: nothing typed is kept. */
export function AccountSettings() {
  return (
    <RequireAuth>
      {(user) => (
        <Fragment key={user.id}>
          <ChangePasswordForm user={user} />
          <DeleteAccount user={user} />
        </Fragment>
      )}
    </RequireAuth>
  );
}
