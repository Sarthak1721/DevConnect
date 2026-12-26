import { createHash } from 'node:crypto';
import { createServer, type Server, type ServerResponse } from 'node:http';

/**
 * A fake Pwned Passwords service: no test ever talks to the real one. It listens on the port that
 * vitest.integration.config.ts gives the API as PWNED_PASSWORDS_URL. Test files that don't start it
 * get "service down", and the API then lets every password through.
 */

export const FAKE_PWNED_PORT = 4013;

const sha1 = (value: string) => createHash('sha1').update(value).digest('hex').toUpperCase();

export class FakePwned {
  private readonly server: Server;
  /** The hashes this service knows as leaked, and how often. */
  private readonly leaked = new Map<string, number>();
  /** What it was asked for: the five characters. */
  readonly asked: string[] = [];
  mode: 'ok' | 'down' | 'slow' = 'ok';

  /** Another port lets the browser tests run beside the integration tests. */
  private readonly port: number;

  constructor(port = FAKE_PWNED_PORT) {
    this.port = port;
    this.server = createServer((req, res) => {
      this.handle(req.url ?? '', res);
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
    this.leaked.clear();
    this.asked.length = 0;
    this.mode = 'ok';
  }

  leak(password: string, count = 1): void {
    this.leaked.set(sha1(password), count);
  }

  private handle(url: string, res: ServerResponse): void {
    const prefix = /^\/range\/([0-9A-F]{5})$/.exec(url)?.[1];
    if (prefix === undefined) return void res.writeHead(400).end();
    this.asked.push(prefix);
    if (this.mode === 'down') return void res.writeHead(503).end();

    const lines = [`${'A'.repeat(35)}:5`, `${'B'.repeat(35)}:0`];
    for (const [hash, count] of this.leaked) {
      if (hash.startsWith(prefix)) lines.push(`${hash.slice(5)}:${count}`);
    }
    // Slow: the answer starts in time, but never ends.
    if (this.mode === 'slow') return void res.writeHead(200).write(`${lines[0]}\r\n`);
    res.writeHead(200, { 'Content-Type': 'text/plain' }).end(lines.join('\r\n'));
  }
}
