// `pnpm --filter @devconnect/api check:cloudinary`: checks the real Cloudinary account from
// apps/api/.env against what our code assumes and Cloudinary's docs leave open (docs/adr/0025).
// It uploads one generated picture under dev/posts/, looks at how it's delivered, and deletes it.
//
// It never prints the account's name, key or secret, nor Cloudinary's own messages.
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { DELIVERED_WIDTHS, deliveredImageUrl, imageTransformation } from '@devconnect/shared';
import sharp from 'sharp';
import { z } from 'zod';
import { cloudinaryConfig } from '../src/config/env';
import { uploadForm } from '../src/modules/images/cloudinary.client';

const config = cloudinaryConfig();
if (!config) {
  console.error('Not configured: set the three CLOUDINARY_ variables in apps/api/.env first.');
  process.exit(1);
}
const { cloudName, apiKey, apiSecret, apiUrl } = config;
const publicId = `dev/posts/${randomUUID()}`;

let failures = 0;
function report(name: string, passed: boolean, seen: string): void {
  if (!passed) failures += 1;
  console.log(`${passed ? 'pass' : 'FAIL'}  ${name}: ${seen}`);
}

/** An address without the account's name and the picture's id. */
const masked = (url: string) => url.replaceAll(cloudName, '<cloud>').replaceAll(publicId, '<id>');

async function post(action: string, body: FormData | URLSearchParams) {
  const response = await fetch(`${apiUrl}/v1_1/${cloudName}/image/${action}`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}`,
    },
    body,
    signal: AbortSignal.timeout(20_000),
  });
  const json: unknown = await response.json().catch(() => null);
  return { status: response.status, json };
}

async function look(url: string): Promise<{ status: number; type: string; bytes: number }> {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  const bytes = (await response.arrayBuffer()).byteLength;
  return { status: response.status, type: response.headers.get('content-type') ?? '', bytes };
}

const destroy = async () => {
  const { status, json } = await post(
    'destroy',
    new URLSearchParams({ public_id: publicId, invalidate: 'true' }),
  );
  const result = z.object({ result: z.string() }).safeParse(json);
  return { status, result: result.success ? result.data.result : 'no result' };
};

// Noise, so that the picture isn't trivially small.
const picture = await sharp({
  create: {
    width: 1600,
    height: 900,
    channels: 3,
    background: '#808080',
    noise: { type: 'gaussian', mean: 128, sigma: 20 },
  },
})
  .jpeg({ quality: 88, chromaSubsampling: '4:4:4' })
  .toBuffer();

const upload = await post('upload', uploadForm(picture, publicId, 'post'));
const answer = z
  .object({
    secure_url: z.string(),
    eager: z.array(z.object({ secure_url: z.string() })),
  })
  .safeParse(upload.json);
report('upload', upload.status === 200 && answer.success, `HTTP ${upload.status}`);

if (answer.success) {
  try {
    const { secure_url: stored, eager } = answer.data;
    console.log(`      stored as ${masked(stored)}`);
    for (const [index, width] of DELIVERED_WIDTHS.post.entries()) {
      const made = eager[index]?.secure_url ?? 'nothing';
      const ours = deliveredImageUrl(stored, width);
      report(`size ${width}: Cloudinary's address is ours`, made === ours, masked(made));
      const seen = await look(ours);
      report(
        `size ${width}: delivered at our address`,
        seen.status === 200 && seen.type === 'image/webp',
        `HTTP ${seen.status}, ${seen.type}, ${seen.bytes} bytes`,
      );
    }
    const other = await look(
      stored.replace('/image/upload/', `/image/upload/${imageTransformation(333)}/`),
    );
    report(
      'a size nobody made is refused (Strict transformations on)',
      other.status >= 400,
      `HTTP ${other.status}`,
    );
    const original = await look(stored);
    report('the stored picture itself', original.status === 200, `HTTP ${original.status}`);
  } finally {
    const first = await destroy();
    report('delete', first.result === 'ok', `HTTP ${first.status}, "${first.result}"`);
    await sleep(1_000);
    const second = await destroy();
    report(
      'delete again',
      second.result === 'not found',
      `HTTP ${second.status}, "${second.result}"`,
    );
  }
}
console.log(failures === 0 ? 'All checks passed.' : `${failures} check(s) failed.`);
process.exitCode = failures === 0 ? 0 : 1;
