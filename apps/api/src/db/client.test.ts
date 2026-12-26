import { once } from 'node:events';
import { type AddressInfo, createServer, type Socket } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, pool as apiPool } from './client';

// A database that takes the connection and then says nothing, like a sleeping Neon.
const sockets = new Set<Socket>();
const silent = createServer((socket) => {
  sockets.add(socket);
  socket.on('error', () => undefined);
});

beforeEach(async () => {
  silent.listen(0, '127.0.0.1');
  await once(silent, 'listening');
});
afterEach(() => {
  for (const socket of sockets) socket.destroy();
  sockets.clear();
  silent.close();
});

describe('createDatabase', () => {
  it('waits for a connection as long as it was told to, then fails', async () => {
    const { port } = silent.address() as AddressInfo;
    const { pool } = createDatabase({
      connectionString: `postgresql://nobody@127.0.0.1:${port}/nothing`,
      connectionTimeoutMs: 100,
    });
    await expect(pool.query('select 1')).rejects.toThrow(/timeout/);
    await pool.end();
  });

  it('gives the requests of the API 5 seconds', () => {
    expect(apiPool.options.connectionTimeoutMillis).toBe(5_000);
  });
});
