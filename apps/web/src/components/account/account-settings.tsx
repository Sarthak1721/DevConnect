'use client';

import { RequireAuth } from '@/components/auth/require-auth';
import { ChangePasswordForm } from './change-password-form';
import { DeleteAccount } from './delete-account';

/** The key remounts everything if a different account signs in: nothing typed is kept. */
export function AccountSettings() {
  return (
    <RequireAuth>
      {(user) => (
        <div key={user.id} className="space-y-8">
          <ChangePasswordForm user={user} />
          <DeleteAccount user={user} />
        </div>
      )}
    </RequireAuth>
  );
}
