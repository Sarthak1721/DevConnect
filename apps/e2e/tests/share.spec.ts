import type { Page } from '@playwright/test';
import { expect, test } from '../support/fixtures.ts';
import { apiOf, unique } from '../support/people.ts';

/**
 * The path of the picture that a shared link shows. Only the path: the address names the real site, and tests
 * never leave this machine.
 */
async function pictureOf(page: Page, path: string): Promise<string> {
  await page.goto(path);
  // attached: something in <head> is never visible.
  const tag = page.locator('meta[property="og:image"]').first();
  await tag.waitFor({ state: 'attached' });
  const address = new URL((await tag.getAttribute('content')) ?? '');
  expect(address.protocol).toBe('https:');
  return `${address.pathname}${address.search}`;
}

test('shared links have a picture: a profile, a post, and the site itself', async ({
  newPerson,
  visit,
}) => {
  const person = await newPerson();
  const { id } = await apiOf(person).createPost('Worth sharing.\n```ts\nconst a = 1;\n```');
  const { page } = await visit();
  for (const path of [`/u/${person.username}`, `/p/${id}`, '/explore']) {
    const answer = await page.request.get(await pictureOf(page, path));
    expect(answer.status(), path).toBe(200);
    expect(answer.headers()['content-type'], path).toBe('image/png');
  }
});

test('nobody has no picture', async ({ newPerson, visit }) => {
  const person = await newPerson();
  const { page } = await visit();
  const picture = await pictureOf(page, `/u/${person.username}`);
  const answer = await page.request.get(picture.replace(person.username, `nobody-${unique()}`));
  expect(answer.status()).toBe(404);
});
