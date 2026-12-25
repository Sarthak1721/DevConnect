import { apiSuccessSchema, authSessionSchema } from '@devconnect/shared';
import { hash } from 'argon2';
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { WEB_ORIGIN } from './github';

/** Helpers for tests that sign in and out over HTTP, the way the web app does. */

export const PASSWORD = 'analytical engine notes 1843';
export const NEW_PASSWORD = 'difference engine drawings 1822';

/** A hash with old, cheap parameters: the next sign-in upgrades it. */
export const oldHashOf = (password: string) => hash(password, { memoryCost: 1024, timeCost: 2 });

/** The value of a cookie that this response sets. */
export function cookieOf(response: Response, name = 'dc_rt'): string {
  const lines = [response.headers['set-cookie'] ?? []].flat();
  const line = lines.find((cookie) => cookie.startsWith(`${name}=`));
  if (line === undefined) throw new Error(`The response did not set the ${name} cookie`);
  return decodeURIComponent(line.slice(name.length + 1).split(';')[0] ?? '');
}

export async function signIn(app: Express, email: string, password = PASSWORD) {
  const response = await request(app)
    .post('/api/v1/auth/login')
    .set('Origin', WEB_ORIGIN)
    .send({ email, password });
  if (response.status !== 200) throw new Error(`Signing in failed: ${response.status}`);
  return {
    authorization: `Bearer ${apiSuccessSchema(authSessionSchema).parse(response.body).data.accessToken}`,
    refreshToken: cookieOf(response),
  };
}

/** The status of a refresh: 200 while the session lives. */
export async function refreshStatus(app: Express, token: string): Promise<number> {
  const response = await request(app)
    .post('/api/v1/auth/refresh')
    .set('Origin', WEB_ORIGIN)
    .set('Cookie', `dc_rt=${token}`);
  return response.status;
}
