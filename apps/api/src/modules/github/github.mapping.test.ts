import { describe, expect, it } from 'vitest';
import {
  cleanText,
  mapRepositories,
  mapUser,
  truncateCodePoints,
  usableEtag,
} from './github.mapping';

const OWNER = 583231;

/** A repository as GitHub's list endpoint returns it (only some of its many fields). */
function githubRepo(overrides: Record<string, unknown> = {}) {
  return {
    id: 1296269,
    name: 'Hello-World',
    full_name: 'octocat/Hello-World',
    description: 'My first repository on GitHub!',
    html_url: 'https://github.com/octocat/Hello-World',
    language: 'TypeScript',
    stargazers_count: 80,
    forks_count: 9,
    fork: false,
    archived: false,
    private: false,
    visibility: 'public',
    pushed_at: '2026-11-26T19:06:43Z',
    owner: { id: OWNER, login: 'octocat', site_admin: false },
    ...overrides,
  };
}

function mapOne(overrides: Record<string, unknown>) {
  return mapRepositories([githubRepo(overrides)], OWNER)?.repositories[0];
}

describe('truncateCodePoints', () => {
  it('leaves short texts alone', () => {
    expect(truncateCodePoints('hello', 5, true)).toBe('hello');
  });

  it('cuts by code points, with the ellipsis counted in the limit', () => {
    expect(truncateCodePoints('abcdef', 4, true)).toBe('abc…');
    expect(truncateCodePoints('abcdef', 4)).toBe('abcd');
  });

  it('never splits an emoji, even when the cut falls exactly on it', () => {
    // "ab😀d": the emoji is code point 3 but UTF-16 units 3 and 4. A .slice(0, 3) on units would
    // keep half of it.
    const cut = truncateCodePoints('ab😀de', 3);
    expect(cut).toBe('ab😀');
    expect(cut.isWellFormed()).toBe(true);

    const withEllipsis = truncateCodePoints(`${'x'.repeat(298)}😀😀😀`, 300, true);
    expect(Array.from(withEllipsis)).toHaveLength(300);
    expect(withEllipsis.endsWith('😀…')).toBe(true);
    expect(withEllipsis.isWellFormed()).toBe(true);
  });
});

describe('cleanText', () => {
  it('turns control characters and line breaks into single spaces, and trims', () => {
    expect(cleanText('  line one\r\n\tline\u0000two\u001b[31m ')).toBe('line one line two [31m');
  });

  it('replaces lone surrogates', () => {
    expect(cleanText('bad \ud800 text')).toBe('bad \ufffd text');
  });

  it('returns null for missing or blank text', () => {
    expect(cleanText(null)).toBeNull();
    expect(cleanText(undefined)).toBeNull();
    expect(cleanText(' \n\t ')).toBeNull();
  });
});

describe('mapUser', () => {
  it('keeps the id, login and an https avatar only', () => {
    expect(
      mapUser({
        id: OWNER,
        login: 'octocat',
        avatar_url: 'https://avatars.githubusercontent.com/u/583231?v=4',
        email: 'octocat@github.com',
        bio: 'ignored',
      }),
    ).toEqual({
      githubUserId: OWNER,
      login: 'octocat',
      avatarUrl: 'https://avatars.githubusercontent.com/u/583231?v=4',
    });
    expect(mapUser({ id: OWNER, login: 'octocat', avatar_url: 'http://x' })?.avatarUrl).toBeNull();
  });

  it('refuses bodies that are not a valid user', () => {
    expect(mapUser({ id: OWNER, login: 'not a login!' })).toBeNull();
    expect(mapUser({ id: OWNER, login: 'x'.repeat(40) })).toBeNull();
    expect(mapUser({ id: -1, login: 'octocat' })).toBeNull();
    expect(mapUser({ message: 'Bad credentials' })).toBeNull();
    expect(mapUser('<html>')).toBeNull();
  });
});

describe('mapRepositories', () => {
  it('keeps only the fields the snapshot stores', () => {
    expect(mapOne({})).toEqual({
      githubRepoId: 1296269,
      name: 'Hello-World',
      description: 'My first repository on GitHub!',
      htmlUrl: 'https://github.com/octocat/Hello-World',
      language: 'TypeScript',
      stargazersCount: 80,
      forksCount: 9,
      isFork: false,
      isArchived: false,
      pushedAt: new Date('2026-11-26T19:06:43Z'),
    });
  });

  it('caps the description at 300 code points including the ellipsis, and the language at 50', () => {
    const repo = mapOne({ description: '😀'.repeat(400), language: 'L'.repeat(80) });
    expect(Array.from(repo?.description ?? '')).toHaveLength(300);
    expect(repo?.description?.endsWith('…')).toBe(true);
    expect(repo?.description?.isWellFormed()).toBe(true);
    expect(repo?.language).toBe('L'.repeat(50));
  });

  it('caps the name at 100 code points', () => {
    expect(Array.from(mapOne({ name: '名'.repeat(120) })?.name ?? '')).toHaveLength(100);
  });

  it('cleans texts and turns blank ones into null', () => {
    const repo = mapOne({ description: '  multi\nline\u0007  ', language: '   ' });
    expect(repo?.description).toBe('multi line');
    expect(repo?.language).toBeNull();
  });

  it.each([
    ['javascript: link', { html_url: 'javascript:alert(1)' }],
    ['another host', { html_url: 'https://github.com.evil.example/x' }],
    ['plain http', { html_url: 'http://github.com/octocat/x' }],
    ['another port', { html_url: 'https://github.com:8443/octocat/x' }],
    ['a private repository', { private: true }],
    ['a blank name', { name: '  ' }],
    ['a malformed entry', { id: 'abc' }],
  ])('drops an entry with %s', (_label, overrides) => {
    expect(mapRepositories([githubRepo(overrides)], OWNER)?.repositories).toEqual([]);
  });

  it('turns odd counts and dates into safe values', () => {
    const repo = mapOne({
      stargazers_count: -5,
      forks_count: 1e12,
      pushed_at: 'not a date',
      fork: null,
    });
    expect(repo).toMatchObject({ stargazersCount: 0, forksCount: 2_147_483_647, pushedAt: null });
    expect(repo?.isFork).toBe(false);
  });

  it('flags repositories owned by someone else, and leaves them out', () => {
    const result = mapRepositories(
      [githubRepo(), githubRepo({ id: 2, owner: { id: 999, login: 'someone-else' } })],
      OWNER,
    );
    expect(result?.foreignOwner).toBe(true);
    expect(result?.repositories.map((repo) => repo.githubRepoId)).toEqual([1296269]);
  });

  it('refuses a body that is not a list', () => {
    expect(mapRepositories({ message: 'Not Found' }, OWNER)).toBeNull();
  });
});

describe('usableEtag', () => {
  it('keeps normal ETags and refuses odd ones', () => {
    expect(usableEtag('W/"abc123"')).toBe('W/"abc123"');
    expect(usableEtag(null)).toBeNull();
    expect(usableEtag('')).toBeNull();
    expect(usableEtag('x'.repeat(201))).toBeNull();
    expect(usableEtag('"with space"')).toBeNull();
  });
});
