import type { Page } from '@playwright/test';
import { expect, test } from '../support/fixtures.ts';
import { signedInAs } from '../support/steps.ts';

// The header, light and dark, and the panels: what every page has.

const background = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const LIGHT = 'rgb(255, 255, 255)';
const DARK = 'rgb(11, 11, 12)';

const appearance = (page: Page) => page.getByRole('button', { name: 'Appearance' });

test('a chosen theme survives a reload, reaches other tabs, and "Automatic" follows the device', async ({
  visit,
}) => {
  const { context, page } = await visit();
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/explore');
  expect(await background(page)).toBe(LIGHT);
  const other = await context.newPage();
  await other.emulateMedia({ colorScheme: 'light' });
  await other.goto('/search');

  await appearance(page).click();
  await page.getByText('Dark', { exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Dark' })).toHaveCount(0); // closed after the choice
  await expect(appearance(page)).toBeFocused();
  expect(await background(page)).toBe(DARK);
  await expect.poll(() => background(other)).toBe(DARK);

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await background(page)).toBe(DARK);

  await appearance(page).click();
  await expect(page.getByRole('radio', { name: 'Dark' })).toBeChecked();
  await page.getByText('Automatic', { exact: true }).click();
  await expect.poll(() => background(page)).toBe(LIGHT);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(() => background(page)).toBe(DARK);
  await expect.poll(() => background(other)).toBe(LIGHT);
});

test('a panel closes with Escape, with a click outside, and on another page', async ({
  newPerson,
  signedIn,
}) => {
  const person = await newPerson();
  const { page } = await signedIn(person);
  await page.goto('/explore');
  const account = signedInAs(page, person);
  const signOut = page.getByRole('button', { name: 'Sign out', exact: true });

  await account.click();
  await expect(account).toHaveAttribute('aria-expanded', 'true');
  await expect(signOut).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(signOut).toHaveCount(0);
  await expect(account).toBeFocused();

  await account.click();
  await page.getByRole('contentinfo').click({ position: { x: 5, y: 5 } }); // the footer: never under the panel
  await expect(signOut).toHaveCount(0);

  await account.click();
  await page.getByRole('link', { name: 'Your profile' }).click();
  await expect(page).toHaveURL(`/u/${person.username}`);
  await expect(signOut).toHaveCount(0);

  // The header stays while pages change, so an open panel would stay too.
  await account.click();
  await expect(signOut).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL('/explore');
  await expect(signOut).toHaveCount(0);
});

test('the header stands still while the session is being asked for', async ({
  newPerson,
  signedIn,
}) => {
  const person = await newPerson();
  const { page } = await signedIn(person);
  let answer = () => {};
  const asked = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/api/v1/auth/refresh', async (route) => {
    await asked;
    await route.continue();
  });
  const places = async () => ({
    header: await page.getByRole('banner').boundingBox(),
    links: await page.getByRole('navigation', { name: 'Main' }).boundingBox(),
    explore: await page.getByRole('link', { name: 'Explore' }).boundingBox(),
    appearance: await appearance(page).boundingBox(),
    heading: await page.getByRole('heading', { level: 1 }).boundingBox(),
  });

  await page.goto('/explore');
  await expect(page.getByRole('button', { name: 'Your account', exact: true })).toBeDisabled();
  await expect(page.getByRole('link', { name: 'Feed', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in', exact: true })).toBeHidden();
  await page.evaluate(() => document.fonts.ready);
  const before = await places();
  answer();
  await expect(signedInAs(page, person)).toBeVisible();
  expect(await places()).toEqual(before);
});

test('the links say which page this is', async ({ visit }) => {
  const { page } = await visit();
  await page.goto('/explore');
  const explore = page.getByRole('link', { name: 'Explore' });
  const search = page.getByRole('link', { name: 'Search', exact: true });
  await expect(explore).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('link', { name: 'Feed', exact: true })).toHaveCount(0);
  await search.click();
  await expect(page).toHaveURL('/search');
  await expect(search).toHaveAttribute('aria-current', 'page');
  await expect(explore).not.toHaveAttribute('aria-current');
});

test('"Skip to content" leads past the header, and leaves nothing behind', async ({ visit }) => {
  const { page } = await visit();
  await page.goto('/search');
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await skip.focus();
  await expect(skip).toBeInViewport();
  await page.keyboard.press('Enter');
  const content = page.locator('#content');
  await expect(content).toBeFocused();
  await page.getByRole('searchbox').focus();
  await expect(content).not.toHaveAttribute('tabindex');
});
