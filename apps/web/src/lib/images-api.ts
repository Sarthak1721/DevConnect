import {
  type AvatarResult,
  avatarResultSchema,
  type UploadedImage,
  uploadedImageSchema,
} from '@devconnect/shared';
import { apiFetch } from './api-client';

/** The calls that upload pictures. The request body is the file itself (docs/adr/0025). */

export function uploadAvatar(file: Blob): Promise<AvatarResult> {
  return apiFetch('/users/me/avatar', {
    method: 'PUT',
    body: file,
    auth: true,
    schema: avatarResultSchema,
  });
}

/** Removes the uploaded photo; the answer is what is shown instead. */
export function removeAvatar(): Promise<AvatarResult> {
  return apiFetch('/users/me/avatar', { method: 'DELETE', auth: true, schema: avatarResultSchema });
}

/** Stores a picture for a post that is written now. Unused, it's deleted after 24 hours. */
export function uploadPostImage(file: Blob, signal: AbortSignal): Promise<UploadedImage> {
  return apiFetch('/images', {
    method: 'POST',
    body: file,
    auth: true,
    schema: uploadedImageSchema,
    signal,
  });
}
