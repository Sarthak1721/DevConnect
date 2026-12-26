import { DELIVERED_WIDTHS } from '@devconnect/shared';
import type { NextConfig } from 'next';
import { securityHeaders } from './src/lib/security-headers';

/**
 * Where the Express API runs. The browser never calls it directly: it calls /api/* on this
 * Next.js origin and Next.js forwards the request (the rewrite below). That keeps cookies
 * first-party and removes the need for CORS in the browser.
 *
 * Rewrites are compiled into the build output, so API_ORIGIN must be set before `next build`.
 */
const apiOrigin = new URL(process.env.API_ORIGIN ?? 'http://localhost:4000').origin;

// On Vercel (which sets VERCEL=1 during builds), the localhost default would compile a rewrite that
// can never work into the deployment, and every API call would fail. Fail the build instead.
if (process.env.VERCEL === '1' && !apiOrigin.startsWith('https://')) {
  throw new Error(
    "Set API_ORIGIN to the API's https:// origin in the Vercel project settings (docs/deployment.md).",
  );
}

const nextConfig: NextConfig = {
  // Next.js 16's explicit caching model (the create-next-app defaults): pages render
  // dynamically unless a component opts into caching with the 'use cache' directive.
  cacheComponents: true,
  partialPrefetching: true,

  experimental: {
    // During `next dev` / `next build`, warn when the installed Next.js version has a published
    // security advisory (this is Next's default policy, written out so it's visible).
    // When the reminder appears, choose "Skip" and upgrade deliberately, then commit the change.
    agentUpgrade: 'security',
    // `next build` would keep a cache in .next/cache/turbopack, and Vercel brings it back for the next
    // build. When packages and globals.css change together, @tailwindcss/turbopack 4.3.3 then makes the
    // stylesheet from the old text, and new colours are missing on the live site. Without the cache a
    // build takes a few seconds longer. Both halves are known: vercel/next.js#100326 and
    // tailwindlabs/tailwindcss#20584 (docs/deployment.md, Troubleshooting).
    turbopackFileSystemCacheForBuild: false,
  },

  // Named cache lifetimes, used as cacheLife('<name>') (docs/deployment.md, "How the post pages
  // are served"). `frequent` is for public data that other people's actions change: new posts,
  // likes and comments. Refreshed in the background once it is 60 s old, so it's never far
  // behind; served stale for up to 5 minutes; kept a week (rather than 'minutes', which drops it
  // after an hour unvisited), so after a quiet night a cached copy is still served at once while
  // the sleeping API wakes up. Expressed in seconds.
  cacheLife: {
    frequent: { stale: 300, revalidate: 60, expire: 7 * 24 * 60 * 60 },
  },

  images: {
    // The only sizes that exist: Cloudinary makes them at upload (DELIVERED_WIDTHS in
    // packages/shared). Pictures go through our own loader (lib/image-loader.ts), never through
    // Vercel's optimizer.
    deviceSizes: [...DELIVERED_WIDTHS.post],
    imageSizes: [...DELIVERED_WIDTHS.avatar],
  },

  poweredByHeader: false,

  logging: {
    // `next dev` logs every Server Function call with its arguments by default. refreshPublicProfile
    // takes the access token as its argument, so that log line would print a live token. Off.
    serverFunctions: false,
  },

  // Tailwind CSS v4 compiled natively by Turbopack.
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },

  async headers() {
    return [
      {
        source: '/((?!api/).*)',
        headers: securityHeaders(process.env.NODE_ENV === 'development'),
      },
    ];
  },

  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiOrigin}/api/:path*` }];
  },
};

export default nextConfig;
