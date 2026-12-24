'use client';

import type { ProfileUpdateInput, PublicProfile } from '@devconnect/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { refreshPublicProfile } from '@/lib/actions/refresh-public-profile';
import { queryKeys, updateOwnProfile } from '@/lib/profile-api';
import { getAccessToken } from '@/lib/session';

export type SaveResult = { profile: PublicProfile; publicPageUpdated: boolean };

/**
 * Saves some profile fields (PATCH), then:
 *  1. puts the returned profile in the query cache, so every section sees the stored values;
 *  2. asks the Server Action to expire the cached public page (read-your-own-writes).
 * Step 2 can't undo step 1: if it fails, the save still counts, and the message says the public
 * page may lag a little.
 */
export function useProfileSave(userId: string) {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: async (update: ProfileUpdateInput): Promise<SaveResult> => {
      const profile = await updateOwnProfile(update);
      queryClient.setQueryData(queryKeys.ownProfile(userId), profile);
      const publicPageUpdated = await refreshPublicProfile(getAccessToken()).catch(() => false);
      return { profile, publicPageUpdated };
    },
  });
  return mutation.mutateAsync;
}

/** The text announced after a successful save. */
export function savedMessage(publicPageUpdated: boolean): string {
  return publicPageUpdated
    ? 'Saved.'
    : 'Saved. Your public profile may show the previous version for about a minute.';
}
