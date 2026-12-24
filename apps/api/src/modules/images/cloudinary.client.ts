import {
  DELIVERED_WIDTHS,
  deliveredImageUrl,
  type ImageKind,
  imageTransformation,
} from '@devconnect/shared';
import { z } from 'zod';
import { type CloudinaryConfig, cloudinaryConfig } from '../../config/env';

/**
 * Every HTTP call the API makes to Cloudinary (docs/adr/0025): upload and delete, with Basic
 * authentication. Like the GitHub client, a failure is a typed error with our own words and the
 * HTTP status: Cloudinary's text and our credentials never reach an error, a log or a response.
 */

const UPLOAD_TIMEOUT_MS = 20_000;
const DELETE_TIMEOUT_MS = 10_000;
const DELIVERY_ORIGIN = 'https://res.cloudinary.com';

export class CloudinaryError extends Error {
  /** Null when no answer came at all (timeout, network). */
  readonly status: number | null;

  constructor(operation: string, problem: string, status: number | null, cause?: unknown) {
    super(`Cloudinary ${operation} failed: ${problem} (HTTP ${status ?? 'none'})`, { cause });
    this.name = 'CloudinaryError';
    this.status = status;
  }
}

const uploadAnswerSchema = z.object({
  public_id: z.string(),
  secure_url: z.string().max(2048),
  eager: z.array(z.object({ secure_url: z.string() })),
});

const deleteAnswerSchema = z.object({ result: z.string() });

/** The multipart body of an upload. */
export function uploadForm(file: Uint8Array, publicId: string, kind: ImageKind): FormData {
  const form = new FormData();
  form.set('file', new Blob([new Uint8Array(file)], { type: 'image/jpeg' }), 'image.jpg');
  form.set('public_id', publicId);
  // Our ids are random and used once, so nothing may ever replace an image.
  form.set('overwrite', 'false');
  // The delivered sizes, made now, before the upload is answered: "Strict transformations"
  // refuses every size that wasn't made in advance.
  form.set('eager', DELIVERED_WIDTHS[kind].map(imageTransformation).join('|'));
  return form;
}

export type CloudinaryClient = ReturnType<typeof createCloudinaryClient>;

export function createCloudinaryClient(config: CloudinaryConfig) {
  const authorization = `Basic ${Buffer.from(`${config.apiKey}:${config.apiSecret}`).toString('base64')}`;

  async function call(
    operation: string,
    path: string,
    body: FormData | URLSearchParams,
    timeoutMs: number,
  ): Promise<{ status: number; json: unknown }> {
    let response: Response;
    try {
      response = await fetch(`${config.apiUrl}/v1_1/${config.cloudName}/image/${path}`, {
        method: 'POST',
        headers: { Authorization: authorization },
        body,
        // An API that answers with a redirect isn't the one we meant to send credentials to.
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new CloudinaryError(operation, 'no answer', null, error);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new CloudinaryError(operation, 'refused', response.status);
    }
    try {
      return { status: response.status, json: await response.json() };
    } catch (error) {
      throw new CloudinaryError(operation, 'unreadable answer', response.status, error);
    }
  }

  return {
    /** Stores a picture and makes its delivered sizes. Returns its address. */
    async upload(file: Uint8Array, publicId: string, kind: ImageKind): Promise<string> {
      const form = uploadForm(file, publicId, kind);
      const { status, json } = await call('upload', 'upload', form, UPLOAD_TIMEOUT_MS);

      const answer = uploadAnswerSchema.safeParse(json);
      if (!answer.success) throw new CloudinaryError('upload', 'unexpected answer', status);
      const { public_id, secure_url: url, eager } = answer.data;
      // The address goes into our pages, so it must be where we expect it, for the image we sent.
      const expectedStart = `${DELIVERY_ORIGIN}/${config.cloudName}/image/upload/`;
      if (public_id !== publicId || !url.startsWith(expectedStart) || !url.includes(publicId)) {
        throw new CloudinaryError('upload', 'unexpected address', status);
      }
      // The web app builds the sizes' addresses itself. If Cloudinary made others, nobody could
      // see the picture, so it's refused now rather than saved broken.
      const made = new Set(eager.map((size) => size.secure_url));
      if (!DELIVERED_WIDTHS[kind].every((width) => made.has(deliveredImageUrl(url, width)))) {
        throw new CloudinaryError('upload', 'unexpected sizes', status);
      }
      return url;
    },

    /** Deletes a picture and its sizes, also from the CDN. One that's already gone is fine. */
    async destroy(publicId: string): Promise<void> {
      const form = new URLSearchParams({ public_id: publicId, invalidate: 'true' });
      const { status, json } = await call('delete', 'destroy', form, DELETE_TIMEOUT_MS);
      const answer = deleteAnswerSchema.safeParse(json);
      if (!answer.success || !['ok', 'not found'].includes(answer.data.result)) {
        throw new CloudinaryError('delete', 'unexpected answer', status);
      }
    },
  };
}

/** The configured client, or null when image upload isn't set up (local development, tests). */
export function cloudinaryClientFromEnv(): CloudinaryClient | null {
  const config = cloudinaryConfig();
  return config && createCloudinaryClient(config);
}
