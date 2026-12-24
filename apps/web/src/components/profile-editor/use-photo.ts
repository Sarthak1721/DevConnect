'use client';

import type { AvatarResult, OwnProfile } from '@devconnect/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { refreshPublicProfile } from '@/lib/actions/refresh-public-profile';
import { commentKeys } from '@/lib/comments-api';
import { postKeys } from '@/lib/posts-api';
import { fetchOwnProfile, queryKeys } from '@/lib/profile-api';
import { getAccessToken, setSessionAvatar } from '@/lib/session';

type Photo = AvatarResult & Pick<OwnProfile, 'hasOwnAvatar'>;

/** Keeps everything that shows the signed-in user's photo right after it changed. */
export function usePhoto(userId: string) {
  const queryClient = useQueryClient();

  /** In this tab: the editor, the session, and the lists that may hold their posts and comments. */
  const showPhoto = useCallback(
    ({ avatarUrl, hasOwnAvatar }: Photo) => {
      queryClient.setQueryData<OwnProfile>(
        queryKeys.ownProfile(userId),
        (profile) => profile && { ...profile, avatarUrl, hasOwnAvatar },
      );
      setSessionAvatar(avatarUrl);
      void queryClient.invalidateQueries({ queryKey: postKeys.all });
      void queryClient.invalidateQueries({ queryKey: commentKeys.all });
    },
    [queryClient, userId],
  );

  /** After their own upload or removal. False if the cached public pages will lag a little. */
  const photoChanged = useCallback(
    (photo: Photo): Promise<boolean> => {
      showPhoto(photo);
      return refreshPublicProfile(getAccessToken()).catch(() => false);
    },
    [showPhoto],
  );

  /** After a change at GitHub, whose photo may be the one shown: ask which it is now. */
  const reloadPhoto = useCallback(async () => {
    try {
      showPhoto(await fetchOwnProfile());
    } catch {
      // The change itself worked; the next page load shows the right photo.
    }
  }, [showPhoto]);

  return { photoChanged, reloadPhoto };
}
