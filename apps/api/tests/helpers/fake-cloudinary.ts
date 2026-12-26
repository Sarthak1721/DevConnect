import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { buffer } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';

/**
 * A fake Cloudinary for the integration tests: no test ever talks to the real one. It serves
 * upload and destroy on the port that vitest.integration.config.ts gives the API as
 * CLOUDINARY_API_URL, checks the credentials, and remembers what is stored, so a test can compare
 * it with the database. `mode` makes it fail in the ways the real one can.
 */

export const FAKE_CLOUDINARY_PORT = 4012;

/** Must match vitest.integration.config.ts. */
export const FAKE_CLOUDINARY_ACCOUNT = {
  cloudName: 'integration-tests',
  apiKey: '123456789012345',
  apiSecret: 'integration_tests_only_not_real',
};
const { cloudName: CLOUD_NAME, apiKey, apiSecret } = FAKE_CLOUDINARY_ACCOUNT;
const AUTHORIZATION = `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}`;

export type FakeMode =
  | 'ok'
  | 'server_error'
  /** What a disabled account answers. */
  | 'unauthorized'
  /** Stores the image, but the answer is lost: the connection breaks. */
  | 'stores_then_breaks'
  | 'foreign_address'
  | 'wrong_sizes';

/** Tests check that none of this reaches our responses or logs. */
export const FAKE_CLOUDINARY_ERROR = 'cloudinary internals: do-not-copy-this';

export class FakeCloudinary {
  private readonly server: Server;
  /** What is stored, by public id. */
  readonly images = new Map<string, Buffer>();
  readonly uploads: { publicId: string; eager: string; overwrite: string }[] = [];
  readonly destroys: { publicId: string; invalidate: string | null }[] = [];
  mode: FakeMode = 'ok';
  delayMs = 0;
  /** Every request, also one that `mode` makes fail. */
  calls = 0;
  /** Public ids it won't delete: the answer is a 400, as for an id it finds invalid. */
  readonly undeletable = new Set<string>();

  /** Another port lets the browser tests run beside the integration tests. */
  private readonly port: number;

  constructor(port = FAKE_CLOUDINARY_PORT) {
    this.port = port;
    this.server = createServer((req, res) => {
      this.handle(req, res).catch(() => res.destroy());
    });
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.port, '127.0.0.1', resolve);
    });
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  reset(): void {
    this.images.clear();
    this.uploads.length = 0;
    this.destroys.length = 0;
    this.mode = 'ok';
    this.delayMs = 0;
    this.calls = 0;
    this.undeletable.clear();
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    this.calls += 1;
    const body = await buffer(req);
    const form = await new Response(body, {
      headers: { 'Content-Type': req.headers['content-type'] ?? '' },
    }).formData();
    const { mode } = this;
    if (this.delayMs > 0) await sleep(this.delayMs);

    const json = (status: number, value: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
    };
    if (mode === 'server_error') return json(500, { error: { message: FAKE_CLOUDINARY_ERROR } });
    if (mode === 'unauthorized' || req.headers.authorization !== AUTHORIZATION) {
      return json(401, { error: { message: FAKE_CLOUDINARY_ERROR } });
    }

    const text = (name: string): string | null => {
      const value = form.get(name);
      return typeof value === 'string' ? value : null;
    };
    const publicId = text('public_id') ?? '';
    if (req.url === `/v1_1/${CLOUD_NAME}/image/destroy`) {
      if (this.undeletable.has(publicId)) {
        return json(400, { error: { message: FAKE_CLOUDINARY_ERROR } });
      }
      this.destroys.push({ publicId, invalidate: text('invalidate') });
      return json(200, { result: this.images.delete(publicId) ? 'ok' : 'not found' });
    }
    if (req.url !== `/v1_1/${CLOUD_NAME}/image/upload`) return json(404, {});

    const file = form.get('file');
    if (!(file instanceof Blob)) return json(400, { error: { message: 'no file' } });
    const eager = text('eager') ?? '';
    this.uploads.push({ publicId, eager, overwrite: text('overwrite') ?? '' });
    this.images.set(publicId, Buffer.from(await file.arrayBuffer()));
    if (mode === 'stores_then_breaks') {
      res.destroy();
      return;
    }

    const host = mode === 'foreign_address' ? 'evil.example.com' : 'res.cloudinary.com';
    const address = (transformation: string, ending: string) =>
      `https://${host}/${CLOUD_NAME}/image/upload/${transformation}v1766500000/${publicId}.${ending}`;
    json(200, {
      public_id: publicId,
      secure_url: address('', 'jpg'),
      eager: eager.split('|').map((size) => ({
        secure_url: address(`${mode === 'wrong_sizes' ? 'w_1' : size}/`, 'webp'),
      })),
    });
  }
}
