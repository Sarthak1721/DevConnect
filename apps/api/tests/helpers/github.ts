import { apiSuccessSchema, githubLinkStartSchema } from '@devconnect/shared';
import type { Express } from 'express';
import request from 'supertest';
import { expect } from 'vitest';
import { accessTokenFor } from './factories';
import type { FakeGithub } from './fake-github';

/** Helpers for tests that go through the GitHub link flow against the fake GitHub. */

export const WEB_ORIGIN = 'http://localhost:3000';
const linkStartResponse = apiSuccessSchema(githubLinkStartSchema);

/** The Set-Cookie line of the binding cookie. */
export function linkCookieLine(header: unknown): string {
  const lines = Array.isArray(header) ? (header as string[]) : [];
  const line = lines.find((value) => value.startsWith('dc_gh_link='));
  if (line === undefined) throw new Error('expected a dc_gh_link cookie');
  return line;
}

/** POST /github/link as `userId`: the authorize URL and the binding cookie. */
export async function startLink(app: Express, userId: string) {
  const response = await request(app)
    .post('/api/v1/github/link')
    .set('Authorization', `Bearer ${await accessTokenFor(userId)}`)
    .set('Origin', WEB_ORIGIN);
  expect(response.status).toBe(200);
  const setCookie = linkCookieLine(response.headers['set-cookie']);
  return {
    authorizeUrl: linkStartResponse.parse(response.body).data.authorizeUrl,
    cookie: decodeURIComponent(setCookie.split(';')[0]?.split('=')[1] ?? ''),
    setCookie,
  };
}

/** GET /github/callback as the browser arrives from GitHub. */
export function callback(app: Express, params: URLSearchParams, cookie?: string) {
  const call = request(app).get(`/api/v1/github/callback?${params.toString()}`);
  return cookie === undefined ? call : call.set('Cookie', `dc_gh_link=${cookie}`);
}

/** The whole flow: start as `userId`, approve at GitHub as `githubUserId`, come back. */
export async function linkGithub(
  app: Express,
  github: FakeGithub,
  userId: string,
  githubUserId: number,
) {
  const { authorizeUrl, cookie } = await startLink(app, userId);
  const params = await github.authorize(authorizeUrl, githubUserId);
  return callback(app, params, cookie);
}

export function expectOutcome(response: request.Response, outcome: string): void {
  expect(response.status).toBe(303);
  expect(response.headers.location).toBe(`${WEB_ORIGIN}/settings/profile?github=${outcome}`);
}
