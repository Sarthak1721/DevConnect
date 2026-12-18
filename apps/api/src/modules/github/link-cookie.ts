import type { CookieOptions, Request, Response } from 'express';
import { LINK_STATE_TTL_SECONDS } from './link-state';

/**
 * The cookie that binds a GitHub link attempt to the browser that started it.
 *
 * Why the state alone isn't enough: an attacker can start a link for THEIR DevConnect account and
 * send the GitHub authorize address to a victim. If the victim approves, GitHub sends the victim's
 * browser to our callback with a valid state that points at the attacker's user, and the victim's
 * GitHub account would be linked to the attacker's profile (account-linking CSRF; RFC 6749
 * §10.12, RFC 9700 §4.7). The callback therefore also requires
 * this cookie, which only the browser that called POST /github/link has.
 *
 *   HttpOnly                       JavaScript can't read it
 *   Secure                         HTTPS only (browsers treat http://localhost as secure too)
 *   SameSite=Lax                   sent on GitHub's redirect, a cross-site top-level GET
 *                                  (Strict would drop it there); never on cross-site subrequests
 *   Path=/api/v1/github/callback   sent to the callback and nowhere else
 *   Max-Age=600                    as long as the state lives in Redis
 *
 * No Domain attribute: it belongs to exactly the web app's host, reached through the /api proxy.
 */
export const LINK_COOKIE_NAME = 'dc_gh_link';
export const CALLBACK_PATH = '/api/v1/github/callback';

const LINK_COOKIE_OPTIONS: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'lax',
  path: CALLBACK_PATH,
};

export function setLinkCookie(res: Response, value: string): void {
  res.cookie(LINK_COOKIE_NAME, value, {
    ...LINK_COOKIE_OPTIONS,
    maxAge: LINK_STATE_TTL_SECONDS * 1000, // Express takes milliseconds
  });
}

/** Deletes the cookie (same name, path and flags, already expired). Every callback does this. */
export function clearLinkCookie(res: Response): void {
  res.clearCookie(LINK_COOKIE_NAME, LINK_COOKIE_OPTIONS);
}

export function readLinkCookie(req: Request): string | undefined {
  // Parsed by cookie-parser, mounted on the github router only.
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const value = cookies?.[LINK_COOKIE_NAME];
  return typeof value === 'string' ? value : undefined;
}
