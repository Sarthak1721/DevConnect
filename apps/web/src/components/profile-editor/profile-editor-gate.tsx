'use client';

import { RequireAuth } from '@/components/auth/require-auth';
import { ProfileEditor } from './profile-editor';

/**
 * The editor needs the signed-in user, which only exists in the browser. The key remounts the
 * whole editor if a different account signs in, so no form keeps the previous person's values.
 */
export function ProfileEditorGate() {
  return <RequireAuth>{(user) => <ProfileEditor key={user.id} user={user} />}</RequireAuth>;
}
