import { randomInt } from 'node:crypto';
import { type APIRequestContext, type APIResponse, expect } from '@playwright/test';
import { SITE } from '../servers/addresses.ts';

export type Person = { name: string; username: string; email: string; password: string };

/** A word that no other test has: they all share one database. Letters only, so that search finds it whole. */
export const unique = (): string =>
  Array.from({ length: 12 }, () => String.fromCharCode(97 + randomInt(26))).join('');

/** An address of its own, so that no test uses up another test's rate limits. */
export const someAddress = (): string =>
  `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;

/** Somebody who has no account yet. */
export function somebody(firstName = 'Ada'): Person {
  const id = unique();
  return {
    name: `${firstName} ${id}`,
    username: `${firstName.toLowerCase()}-${id}`,
    email: `${firstName.toLowerCase()}-${id}@example.com`,
    password: `violet harbour lantern ${unique()}`,
  };
}

async function answerOf<T>(response: APIResponse): Promise<T> {
  // The status and the API's own sentence, never the whole answer: that can hold a token.
  if (!response.ok()) {
    const { message } = (await response.json().catch(() => ({}))) as { message?: string };
    expect(`${response.status()} ${message ?? ''}`, new URL(response.url()).pathname).toBe('2xx');
  }
  return response.status() === 204
    ? (undefined as T)
    : ((await response.json()) as { data: T }).data;
}

type Session = { accessToken: string };

/** The API of everybody who registered here, for apiOf(). */
const apis = new WeakMap<Person, PersonApi>();

export async function register(request: APIRequestContext, person: Person): Promise<void> {
  const response = await request.post('/api/v1/auth/register', {
    data: person,
    headers: { Origin: SITE },
  });
  const { accessToken } = await answerOf<Session>(response);
  apis.set(person, new PersonApi(request, accessToken));
}

/** What a person does without a browser: the part of a test's story that the test isn't about. */
export function apiOf(person: Person): PersonApi {
  const api = apis.get(person);
  if (api === undefined) throw new Error('Only people made by newPerson() have an API.');
  return api;
}

export function signIn(request: APIRequestContext, person: Person): Promise<Session> {
  const { email, password } = person;
  return request
    .post('/api/v1/auth/login', { data: { email, password }, headers: { Origin: SITE } })
    .then((response) => answerOf<Session>(response));
}

class PersonApi {
  private readonly request: APIRequestContext;
  private readonly token: string;

  constructor(request: APIRequestContext, token: string) {
    this.request = request;
    this.token = token;
  }

  createPost(content: string): Promise<{ id: string }> {
    return this.send('POST', '/posts', { content });
  }

  comment(postId: string, content: string, parentId?: string): Promise<{ id: string }> {
    return this.send('POST', `/posts/${postId}/comments`, { content, parentId });
  }

  async follow(person: Person): Promise<void> {
    await this.send('PUT', `/users/${person.username}/follow`);
  }

  async like(postId: string): Promise<void> {
    await this.send('PUT', `/posts/${postId}/like`);
  }

  async setSkills(skills: string[]): Promise<void> {
    await this.send('PUT', '/users/me/skills', { skills });
  }

  async updateProfile(fields: Record<string, unknown>): Promise<void> {
    await this.send('PATCH', '/users/me/profile', fields);
  }

  private send<T>(method: string, path: string, data?: unknown): Promise<T> {
    return this.request
      .fetch(`/api/v1${path}`, {
        method,
        ...(data !== undefined && { data }),
        headers: { Origin: SITE, Authorization: `Bearer ${this.token}` },
      })
      .then((response) => answerOf<T>(response));
  }
}

/** A GitHub account nobody has linked yet: the fake invents it when it is asked for. */
export const someGithubAccount = (): number => randomInt(1_000_000, 100_000_000);
