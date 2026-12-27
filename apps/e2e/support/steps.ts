import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import type { Person } from './people.ts';

const PHOTO = fileURLToPath(new URL('../fixtures/photo.jpg', import.meta.url));

/** The button in the header that opens the account's menu. It has this name once the session is known. */
export const signedInAs = (page: Page, person: Person): Locator =>
  page.getByRole('button', { name: `Your account, @${person.username}`, exact: true });

/** Clicks an entry of the account's menu, "Sign out" for example. */
export async function chooseInAccountMenu(
  page: Page,
  person: Person,
  name: string,
  role: 'button' | 'link' = 'button',
): Promise<void> {
  await signedInAs(page, person).click();
  await page.getByRole('banner').getByRole(role, { name, exact: true }).click();
}

/**
 * Writes a post on /feed, and waits until it is on every page. "Posted." comes a moment earlier: the button
 * is itself again once the cached pages have been told too.
 */
export async function writePost(page: Page, content: string): Promise<void> {
  await page.getByLabel('New post').fill(content);
  await page.getByRole('button', { name: 'Post', exact: true }).click();
  await expect(page.getByText('Posted.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Post', exact: true })).toBeEnabled();
}

/** Clicks a button that asks for a file, and answers with the photo. */
export async function choosePhoto(page: Page, button: Locator): Promise<void> {
  const asked = page.waitForEvent('filechooser');
  await button.click();
  await (await asked).setFiles(PHOTO);
}

/**
 * Does something with a comment, and waits until the server's cached page knows it too. The page itself
 * can't tell: it shows the change first and sends that request last (use-comment-actions.ts).
 */
export async function untilCacheKnows(page: Page, change: () => Promise<void>): Promise<void> {
  const told = page.waitForResponse(
    (response) => response.request().headers()['next-action'] !== undefined,
  );
  await change();
  const response = await told;
  expect(response.ok()).toBe(true);
  // The refreshed page comes behind the result, in the same answer. Leaving before its end cuts it off, and
  // Firefox writes a red line about that.
  await response.finished();
}

/**
 * A like or a follow shows at once, before the API has it. Before looking from elsewhere, a test has to wait
 * for the API's answer.
 */
export async function clickAndWaitForApi(page: Page, button: Locator, path: string): Promise<void> {
  const answered = page.waitForResponse(
    (response) => response.url().endsWith(path) && response.request().method() !== 'GET',
  );
  await button.click();
  expect((await answered).ok()).toBe(true);
}
