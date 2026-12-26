import { describe, expect, it } from 'vitest';
import { siteAddress } from './site-address';

describe('siteAddress', () => {
  it.each([
    [{ NODE_ENV: 'development' }, 'http://localhost:3000'],
    [
      { NODE_ENV: 'development', VERCEL_PROJECT_PRODUCTION_URL: 'example.com' },
      'http://localhost:3000',
    ],
    [
      { NODE_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'example.com' },
      'https://example.com',
    ],
    [{ NODE_ENV: 'production' }, 'https://dev-connect.vercel.app'],
    [
      { NODE_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: '' },
      'https://dev-connect.vercel.app',
    ],
  ])('%j → %s', (env, address) => {
    expect(siteAddress(env)).toBe(address);
  });
});
