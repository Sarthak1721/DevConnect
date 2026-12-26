import type { Server } from 'node:http';

/**
 * Keeps quiet connections open longer than the proxies in front of us do.
 *
 * Node.js closes a connection after 5 quiet seconds, but the proxy may go on using it: a request sent at that
 * very moment gets no answer, and the visitor an error. So the proxy has to be the first to hang up
 * (https://render.com/docs/troubleshooting-deploys). In the load test 17 of about 3,500 requests were
 * lost with Node's 5 seconds, and none with these values.
 *
 * No imports from our own files: the browser tests' stand-in for Vercel uses this too, and is run by Node.js
 * directly.
 */
export function keepQuietConnections(server: Pick<Server, 'keepAliveTimeout' | 'headersTimeout'>) {
  server.keepAliveTimeout = 120_000;
  server.headersTimeout = 125_000; // longer, or it would end a quiet connection first
}
