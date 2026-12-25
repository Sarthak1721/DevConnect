import { describe, expect, it } from 'vitest';
import nextConfig from '../../next.config';
import { contentSecurityPolicy, securityHeaders } from './security-headers';

describe('the security headers', () => {
  it('are exactly these in production', () => {
    expect(
      Object.fromEntries(securityHeaders(false).map(({ key, value }) => [key, value])),
    ).toEqual({
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self' 'unsafe-inline'; script-src-attr 'none'; " +
        "style-src 'self'; style-src-attr 'unsafe-inline'; " +
        "img-src 'self' blob: https://res.cloudinary.com https://avatars.githubusercontent.com; " +
        "font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; " +
        "form-action 'self'; frame-src 'none'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
      'Cross-Origin-Opener-Policy': 'same-origin',
    });
  });

  it('allow eval and the websocket in `next dev` only', () => {
    expect(contentSecurityPolicy(true)).toContain("'unsafe-eval'");
    expect(contentSecurityPolicy(true)).toContain('ws:');
    expect(contentSecurityPolicy(false)).not.toMatch(/unsafe-eval|ws:/);
  });

  it('go to every page, but not to /api', async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    expect(rules).toEqual([{ source: '/((?!api/).*)', headers: securityHeaders(false) }]);
    const matches = (path: string) => new RegExp(`^${rules[0]?.source}$`).test(path);
    for (const path of ['/', '/u/ada', '/apidocs', '/_next/static/x.js']) {
      expect(matches(path)).toBe(true);
    }
    expect(matches('/api/v1/health')).toBe(false);
  });
});
