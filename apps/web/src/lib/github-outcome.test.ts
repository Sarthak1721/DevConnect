import { describe, expect, it } from 'vitest';
import { OUTCOME_NOTICES, readGithubOutcome } from './github-outcome';

const page = 'https://dev-connect.example/settings/profile';

describe('readGithubOutcome', () => {
  it('turns each outcome into our message and drops the parameter', () => {
    expect(readGithubOutcome(`${page}?github=linked`)).toEqual({
      outcome: 'linked',
      notice: OUTCOME_NOTICES.linked,
      cleanUrl: '/settings/profile',
    });
    expect(readGithubOutcome(`${page}?github=taken`).notice?.tone).toBe('alert');
    expect(readGithubOutcome(`${page}?github=cancelled`).notice?.tone).toBe('status');
  });

  it('keeps other parameters and the hash', () => {
    expect(readGithubOutcome(`${page}?tab=a&github=expired#github`).cleanUrl).toBe(
      '/settings/profile?tab=a#github',
    );
  });

  it('never shows an unknown word, but still removes it', () => {
    expect(readGithubOutcome(`${page}?github=%3Cscript%3E`)).toEqual({
      outcome: null,
      notice: null,
      cleanUrl: '/settings/profile',
    });
  });

  it('does nothing without the parameter', () => {
    expect(readGithubOutcome(`${page}?tab=a`)).toEqual({
      outcome: null,
      notice: null,
      cleanUrl: null,
    });
  });
});
