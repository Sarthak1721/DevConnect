import { once } from 'node:events';
import { Agent, type IncomingMessage, request, type ServerResponse } from 'node:http';
import { createServer } from 'node:https';
import { pipeline } from 'node:stream';
import { keepQuietConnections } from '../../api/src/lib/keep-alive.ts';
import { ADDRESS_HEADER, LOSE_ANSWER_HEADER } from './addresses.ts';
import { localhostCertificate } from './certificate.ts';

/** VIA_HEADER of packages/shared, written out as in apps/web/vercel.json: Node.js can't load that package. */
const VIA_HEADER = 'x-devconnect-via';

export type FakeVercelOptions = { port: number; webPort: number; apiPort: number; secret: string };

/**
 * Stands where Vercel does in production (apps/web/vercel.json, docs/adr/0032 and 0035): HTTPS for the
 * browser, /api/* to the API with the proof that it came through the website, everything else to Next.js.
 */
export async function startFakeVercel(options: FakeVercelOptions): Promise<void> {
  // Next.js hangs up after 5 quiet seconds, and a request sent at that moment would be lost: only the
  // API's connections are kept.
  const apiAgent = new Agent({ keepAlive: true });

  const handle = (req: IncomingMessage, res: ServerResponse): void => {
    const toApi = req.url?.startsWith('/api/') === true;
    const headers = { ...req.headers };
    const address = headers[ADDRESS_HEADER] ?? '203.0.113.1';
    const loseAnswer = headers[LOSE_ANSWER_HEADER] === '1';
    // Nothing the browser claims about these gets through.
    delete headers[ADDRESS_HEADER];
    delete headers[LOSE_ANSWER_HEADER];
    delete headers[VIA_HEADER];
    headers['x-forwarded-for'] = address;
    headers['x-forwarded-proto'] = 'https';
    if (toApi) headers[VIA_HEADER] = `edge:${options.secret}`;

    const forwarded = request({
      host: '127.0.0.1',
      port: toApi ? options.apiPort : options.webPort,
      agent: toApi ? apiAgent : false,
      method: req.method,
      path: req.url,
      headers,
    });
    forwarded.on('response', (answer) => {
      if (loseAnswer) {
        answer.resume().on('end', () => req.socket.destroy());
        return;
      }
      // These two describe the connection behind us, not the browser's.
      const {
        connection: _connection,
        'keep-alive': _keepAlive,
        ...answerHeaders
      } = answer.headers;
      res.writeHead(answer.statusCode ?? 502, answerHeaders);
      pipeline(answer, res, () => undefined); // either side may hang up
    });
    forwarded.on('error', () => {
      if (res.headersSent) res.destroy();
      else res.writeHead(502).end();
    });
    res.on('close', () => forwarded.destroy()); // the browser left: stop working for it
    pipeline(req, forwarded, () => undefined);
  };

  const certificate = localhostCertificate();
  const listen = async (host: string) => {
    const server = createServer(certificate, handle);
    keepQuietConnections(server);
    server.listen(options.port, host);
    await once(server, 'listening');
  };
  await listen('127.0.0.1');
  // "localhost" means ::1 first on Windows. A machine without IPv6 doesn't have it, and doesn't need it.
  await listen('::1').catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EAFNOSUPPORT' && error.code !== 'EADDRNOTAVAIL') throw error;
  });
}
