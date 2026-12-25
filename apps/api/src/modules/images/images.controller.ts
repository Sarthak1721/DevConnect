import type { ApiSuccess, AvatarResult, ImageKind, UploadedImage } from '@devconnect/shared';
import type { Request, Response } from 'express';
import { enforceRateLimits, RATE_LIMITS, userKey } from '../../lib/rate-limit';
import { authOf } from '../../middleware/authenticate';
import { receiveImage } from '../../middleware/receive-image';
import { sessionEnded } from '../users/users.controller';
import * as imagesService from './images.service';

/**
 * The HTTP side of image upload. Logs hold ids, sizes and durations: never a file name (the API
 * doesn't even ask for one) and never an image's description.
 */

async function store(
  req: Request,
  kind: ImageKind,
  file: Buffer,
  clientGone: () => boolean,
): Promise<imagesService.StoredUpload['image']> {
  const { userId } = authOf(req);
  const { image, ...sizes } = await imagesService.storeImage({ userId, kind, file, clientGone });
  req.log.info(
    {
      event: 'image.uploaded',
      userId,
      kind,
      inputBytes: file.byteLength,
      width: image.width,
      height: image.height,
      ...sizes,
    },
    'Image uploaded',
  );
  return image;
}

/** POST /api/v1/images (access token; the body is the picture): an image waiting for its post. */
export const uploadPostImage = receiveImage(async (req, res, file, clientGone) => {
  try {
    const image = await store(req, 'post', file, clientGone);
    const body: ApiSuccess<UploadedImage> = {
      success: true,
      data: {
        id: image.id,
        url: image.url,
        width: image.width,
        height: image.height,
        expiresAt: image.expires_at,
      },
    };
    res.status(201).json(body);
  } finally {
    imagesService.cleanUpImages();
  }
});

/** PUT /api/v1/users/me/avatar (access token; the body is the picture) */
export const replaceAvatar = receiveImage(async (req, res, file, clientGone) => {
  try {
    const image = await store(req, 'avatar', file, clientGone);
    const avatarUrl = await imagesService.setAvatar(authOf(req).userId, image.id);
    if (avatarUrl === null) throw sessionEnded();
    sendAvatar(res, avatarUrl);
  } finally {
    imagesService.cleanUpImages();
  }
});

/** DELETE /api/v1/users/me/avatar (access token): also 200 when there was no own photo. */
export async function removeAvatar(req: Request, res: Response): Promise<void> {
  const { userId } = authOf(req);
  await enforceRateLimits([{ rule: RATE_LIMITS.profileSavePerUser, key: userKey(userId) }]);
  const result = await imagesService.clearAvatar(userId);
  if (!result) throw sessionEnded();
  imagesService.cleanUpImages();
  sendAvatar(res, result.avatar_url);
}

function sendAvatar(res: Response, avatarUrl: string | null): void {
  const body: ApiSuccess<AvatarResult> = { success: true, data: { avatarUrl } };
  res.json(body);
}
