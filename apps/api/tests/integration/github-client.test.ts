import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { githubClientFromEnv, GithubError } from '../../src/modules/github/github.client';
import { FAKE_GITHUB_ORIGIN, FAKE_GITHUB_OTHER_ORIGIN, FakeGithub } from '../helpers/fake-github';

// The GitHub client against the fake GitHub over real HTTP: what a stubbed fetch can't show,
// such as how redirects are followed.
const github = new FakeGithub();
const client = githubClientFromEnv();

beforeAll(() => github.start());
afterAll(() => github.stop());
beforeEach(() => {
  github.reset();
  github.addUser({ id: 1, login: 'ada' }, [{ id: 10, name: 'engine' }]);
});

function configuredClient() {
  if (!client) throw new Error('The integration config sets GitHub credentials');
  return client;
}

describe('redirects', () => {
  it('follows a redirect that stays on the GitHub origin', async () => {
    github.addUser({ id: 2, login: 'ada-moved' });
    github.redirects.set('/user/1', `${FAKE_GITHUB_ORIGIN}/user/2`);

    const result = await configuredClient().getUserById(1);

    expect(result).toMatchObject({ id: 2, login: 'ada-moved' });
    expect(github.requestsTo('GET', '/user/2')).toHaveLength(1);
  });

  it('refuses an answer from another origin, and never sends it our credentials', async () => {
    github.redirects.set('/user/1', `${FAKE_GITHUB_OTHER_ORIGIN}/elsewhere`);

    const error: unknown = await configuredClient()
      .getUserById(1)
      .catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(GithubError);
    expect((error as GithubError).failure.kind).toBe('upstream');
    const followed = github.requestsTo('GET', '/elsewhere');
    // fetch drops the Authorization header when a redirect changes origin.
    expect(followed.every((request) => request.headers.authorization === undefined)).toBe(true);
  });
});

describe('conditional requests', () => {
  it('gets a 304 when the ETag still matches, and the data again when it changed', async () => {
    const first = await configuredClient().listUserRepos('ada', null);
    if (first.notModified) throw new Error('expected a full answer first');

    expect(await configuredClient().listUserRepos('ada', first.etag)).toMatchObject({
      notModified: true,
    });

    github.repos.set(1, [
      { id: 10, name: 'engine' },
      { id: 11, name: 'loom' },
    ]);
    expect(await configuredClient().listUserRepos('ada', first.etag)).toMatchObject({
      notModified: false,
    });
  });
});
