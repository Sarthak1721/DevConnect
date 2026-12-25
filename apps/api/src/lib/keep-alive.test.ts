import { once } from 'node:events';
import { Agent, createServer, get } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { keepQuietConnections } from './keep-alive';

describe('keepQuietConnections', () => {
  it('waits two minutes, and longer for headers', () => {
    const server = createServer();
    keepQuietConnections(server);
    expect(server.keepAliveTimeout).toBe(120_000);
    expect(server.headersTimeout).toBeGreaterThan(server.keepAliveTimeout);
  });

  it("doesn't hold up the shutdown: quiet connections close with the server", async () => {
    const server = createServer((_req, res) => res.end('ok'));
    keepQuietConnections(server);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;

    const agent = new Agent({ keepAlive: true });
    const answers = Array.from({ length: 20 }, async () => {
      const [res] = (await once(get({ host: '127.0.0.1', port, agent }), 'response')) as [
        NodeJS.ReadableStream,
      ];
      res.resume();
      await once(res, 'end');
    });
    await Promise.all(answers);
    const count = await new Promise((resolve) =>
      server.getConnections((_error, connections) => resolve(connections)),
    );
    expect(count).toBe(20); // all still open

    const started = performance.now();
    server.close(); // what server.ts does on SIGTERM
    await once(server, 'close');
    expect(performance.now() - started).toBeLessThan(1_000);
    agent.destroy();
  });
});
