import { describe, expect, it } from 'vitest';
import {
  codeChallengeS256,
  generateCodeVerifier,
  hashesMatch,
  randomUrlSafeToken,
  sha256Hex,
} from './pkce';

describe('PKCE', () => {
  it('matches the S256 test vector of RFC 7636, Appendix B', () => {
    expect(codeChallengeS256('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });

  it('generates 43-character verifiers from the allowed alphabet, never the same twice', () => {
    const verifier = generateCodeVerifier();
    expect(verifier).toMatch(/^[A-Za-z0-9\-._~]{43}$/);
    expect(generateCodeVerifier()).not.toBe(verifier);
  });

  it('produces 43-character challenges, as GitHub requires', () => {
    expect(codeChallengeS256(generateCodeVerifier())).toHaveLength(43);
  });
});

describe('random tokens and hashes', () => {
  it('generates URL-safe 256-bit tokens', () => {
    expect(randomUrlSafeToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('compares hashes: equal, different, malformed', () => {
    const hash = sha256Hex('cookie-value');
    expect(hashesMatch(hash, sha256Hex('cookie-value'))).toBe(true);
    expect(hashesMatch(hash, sha256Hex('other-value'))).toBe(false);
    expect(hashesMatch(hash, 'not-hex')).toBe(false);
    expect(hashesMatch('', '')).toBe(false);
  });
});
