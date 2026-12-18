import { countCharacters } from './password-policy';
import { INVALID_CHARACTERS_MESSAGE, isWellFormedUtf16 } from './text';

/**
 * Validation and normalisation of links people put on their profile.
 *
 * Parsing with the WHATWG URL parser (the one browsers use) rather than with a regular expression
 * means we judge a link exactly the way the browser that follows it will. A regex that "looks for
 * github.com" accepts https://github.com.evil.example; comparing the parsed hostname doesn't.
 */

/** Longest link we store (also the portfolio_url CHECK). */
export const URL_MAX_LENGTH = 2048;

// The URL class exists in every browser and in Node.js, but this package compiles without DOM or
// Node types (it must run in both), so TypeScript doesn't know it. We describe the few properties
// we read instead of declaring a global, which would clash with the apps' own DOM/Node types.
type ParsedUrl = {
  href: string;
  protocol: string;
  hostname: string;
  username: string;
  password: string;
};
const UrlParser = (globalThis as unknown as { URL: new (input: string) => ParsedUrl }).URL;

export type UrlRules = {
  /** Refuse http:// (social links). */
  httpsOnly: boolean;
  /** Extra check on the (lower-case, punycode) hostname, with the message to show when it fails. */
  host?: { isAllowed: (hostname: string) => boolean; message: string };
};

export type UrlResult = { ok: true; href: string } | { ok: false; message: string };

/**
 * Checks a (trimmed, non-empty) link and returns its canonical form, `url.href`: scheme and host
 * lower-cased, host in punycode, non-ASCII characters percent-encoded. We store that form, so
 * "HTTPS://GitHub.com/ada" is saved as "https://github.com/ada", which is what the database's
 * case-sensitive checks (`^https?://`, `starts with "https://"`) expect.
 */
export function normalizeUrl(input: string, rules: UrlRules): UrlResult {
  if (!isWellFormedUtf16(input)) return { ok: false, message: INVALID_CHARACTERS_MESSAGE };

  let url: ParsedUrl;
  try {
    url = new UrlParser(input);
  } catch {
    return { ok: false, message: 'Enter a full web address, starting with https://.' };
  }

  // Anything else (javascript:, data:, file:, ftp:...) is refused here.
  const allowed = rules.httpsOnly ? ['https:'] : ['https:', 'http:'];
  if (!allowed.includes(url.protocol) || url.hostname === '') {
    return {
      ok: false,
      message: rules.httpsOnly
        ? 'Use an address starting with https://.'
        : 'Use an address starting with https:// or http://.',
    };
  }
  // https://github.com@evil.example/ shows "github.com" to a hurried reader but goes to evil.example.
  if (url.username !== '' || url.password !== '') {
    return { ok: false, message: 'Remove the user name and password from the address.' };
  }
  if (rules.host && !rules.host.isAllowed(url.hostname)) {
    return { ok: false, message: rules.host.message };
  }
  if (countCharacters(url.href) > URL_MAX_LENGTH) {
    return { ok: false, message: `Use an address of at most ${URL_MAX_LENGTH} characters.` };
  }
  return { ok: true, href: url.href };
}

/** "github.com" itself or one of its subdomains (www.github.com), but not evilgithub.com. */
export function isDomainOrSubdomain(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}
