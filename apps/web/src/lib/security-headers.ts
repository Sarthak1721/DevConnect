/**
 * The security headers of every page (docs/adr/0033). next.config.ts sends them for everything except
 * /api, whose answers carry the API's own.
 *
 * A page that needs something from a new outside address needs that address here, or the browser refuses
 * to load it (and says so in the console).
 */

/** What a page may load, and from where. In `next dev` a little more, for its reloading. */
export function contentSecurityPolicy(dev: boolean): string {
  const directives: Record<string, string[]> = {
    // Everything not named below: our own site only.
    'default-src': ["'self'"],
    // 'unsafe-inline': Next.js puts the page's data into inline scripts, different ones on every page. A
    // nonce would allow exactly those, but only for pages rendered for each request: ours are cached.
    'script-src': ["'self'", "'unsafe-inline'", ...(dev ? ["'unsafe-eval'"] : [])],
    // … but never as an attribute: the <img onerror="…"> that an injection usually brings.
    'script-src-attr': ["'none'"],
    // `next dev` adds <style> elements.
    'style-src': ["'self'", ...(dev ? ["'unsafe-inline'"] : [])],
    // The style="…" attributes of next/image and of our pictures' placeholders.
    'style-src-attr': ["'unsafe-inline'"],
    // blob: the preview of a picture before it's uploaded.
    'img-src': [
      "'self'",
      'blob:',
      'https://res.cloudinary.com',
      'https://avatars.githubusercontent.com',
    ],
    'font-src': ["'self'"],
    // The browser talks to nobody else: injected code couldn't send anything away with fetch().
    'connect-src': ["'self'", ...(dev ? ['ws:'] : [])],
    'object-src': ["'none'"],
    // An injected <base> would redirect every relative address.
    'base-uri': ["'none'"],
    'form-action': ["'self'"],
    'frame-src': ["'none'"],
    // Nobody may show our pages in a frame and trick people into clicking (clickjacking).
    'frame-ancestors': ["'none'"],
  };
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(' ')}`)
    .join('; ');
}

export function securityHeaders(dev: boolean): { key: string; value: string }[] {
  return [
    { key: 'Content-Security-Policy', value: contentSecurityPolicy(dev) },
    // A file is what its Content-Type says, never what its content looks like.
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    // Other sites learn our origin, not the page (which can hold a search).
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    {
      key: 'Permissions-Policy',
      value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    },
    // A page we open, or that opens us, gets no handle on our window.
    { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  ];
}
