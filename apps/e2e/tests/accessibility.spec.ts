import type { Page } from '@playwright/test';
import { LEAKED_PASSWORD } from '../servers/addresses.ts';
import { expectAccessible } from '../support/accessibility.ts';
import { expect, test } from '../support/fixtures.ts';
import { atGithub } from '../support/github.ts';
import { apiOf, someGithubAccount } from '../support/people.ts';
import { choosePhoto, signedInAs } from '../support/steps.ts';
import {
  makeWorld,
  publicPages,
  signedInPages,
  signedOutPages,
  type SitePage,
} from '../support/world.ts';

// Chrome only (playwright.config.ts): axe reads the page's structure and colours, the same in every browser.
// Each state is looked at four times: light and dark, 1280 and 320 px.
test.describe.configure({ timeout: 120_000 });

/** axe takes a while: the pages are dealt out to several tests, which run at the same time. */
const PARTS = [1, 2, 3, 4];

async function checkPart(page: Page, pages: SitePage[], part: number): Promise<void> {
  for (const { path, ready } of pages.filter((_, i) => i % PARTS.length === part - 1)) {
    await page.goto(path);
    await expect(ready(page)).toBeVisible();
    await expectAccessible(page, path);
  }
}

for (const part of PARTS) {
  test(`every page, for a visitor (${part} of ${PARTS.length})`, async ({ newPerson, visit }) => {
    const world = await makeWorld(newPerson);
    const { page } = await visit();
    await checkPart(page, [...publicPages(world), ...signedOutPages], part);
  });

  test(`every page, signed in (${part} of ${PARTS.length})`, async ({ newPerson, signedIn }) => {
    const world = await makeWorld(newPerson);
    const { page } = await signedIn(world.bob);
    await checkPart(page, [...publicPages(world), ...signedInPages], part);
  });
}

test('an empty feed', async ({ newPerson, signedIn }) => {
  const { page } = await signedIn(await newPerson());
  await page.goto('/feed');
  await expect(page.getByRole('link', { name: 'Find people' })).toBeVisible();
  await expectAccessible(page, 'empty feed');
});

test('sign-up and sign-in with mistakes', async ({ visit }) => {
  const { page } = await visit();
  await page.goto('/register');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('Enter your name.')).toBeVisible();
  await expectAccessible(page, 'sign-up, empty');
  await page.getByLabel('Password', { exact: true }).fill(LEAKED_PASSWORD);
  await page.getByRole('button', { name: 'Show' }).click();
  await expectAccessible(page, 'sign-up, password shown');

  await page.goto('/login');
  await page.getByRole('textbox', { name: 'Email' }).fill('nobody@example.com');
  await page.getByLabel('Password', { exact: true }).fill('something wrong');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('The email or password is incorrect.')).toBeVisible();
  await expectAccessible(page, 'refused sign-in');
});

test('forms with mistakes', async ({ newPerson, signedIn }) => {
  const person = await newPerson();
  const { page: own } = await signedIn(person);
  await own.goto('/feed');
  await own.getByRole('button', { name: 'Post', exact: true }).click();
  await expect(own.getByLabel('New post')).toBeFocused();
  await expectAccessible(own, 'empty post');

  await own.goto('/settings/account');
  await own.getByRole('button', { name: 'Change password' }).click();
  await expect(own.getByText('Enter your current password.')).toBeVisible();
  await expectAccessible(own, 'password change, empty');

  await own.goto('/settings/profile');
  const links = own.getByRole('region', { name: 'Links' });
  await links.getByLabel('GitHub').fill('https://example.com');
  await links.getByRole('button', { name: 'Save links' }).click();
  await expect(links.getByText(/^Use a github\.com address/)).toBeVisible();
  await expectAccessible(own, 'link with a mistake');
});

test('questions before something is deleted', async ({ newPerson, signedIn }) => {
  const { ada, postId } = await makeWorld(newPerson);
  const { page } = await signedIn(ada);
  await page.goto(`/p/${postId}`);
  await page.getByRole('button', { name: 'Delete' }).first().click();
  await expect(page.getByText('Its likes and comments go too.')).toBeVisible();
  await expectAccessible(page, 'delete a post?');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Delete' }).nth(1).click();
  await expect(page.getByText(/^Delete this comment\?/)).toBeVisible();
  await expectAccessible(page, 'delete a comment?');

  await page.goto('/settings/account');
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await expect(page.getByLabel('Your password')).toBeFocused();
  await expectAccessible(page, 'delete the account?');
});

test('open panels', async ({ newPerson, signedIn }) => {
  const person = await newPerson();
  const { page } = await signedIn(person);
  await page.goto('/feed');
  await signedInAs(page, person).click();
  await expect(page.getByRole('link', { name: 'Password and account' })).toBeVisible();
  await expectAccessible(page, 'account menu');
  await page.getByRole('button', { name: 'Appearance' }).click();
  await expect(page.getByRole('radio', { name: 'Dark' })).toBeVisible();
  await expectAccessible(page, 'appearance');
  await page.getByRole('button', { name: 'Code', exact: true }).click();
  await expect(page.getByRole('button', { name: 'TypeScript' })).toBeVisible();
  await expectAccessible(page, 'languages for code');
});

test('dark by choice, on a device that is light', async ({ newPerson, visit }) => {
  const { postId } = await makeWorld(newPerson);
  const { page } = await visit();
  await page.goto('/');
  await page.getByRole('button', { name: 'Appearance' }).click();
  await page.getByText('Dark', { exact: true }).click();
  for (const path of ['/', `/p/${postId}`]) {
    await page.goto(path);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expectAccessible(page, `${path}, dark by choice`);
  }
});

test('previews and open forms', async ({ newPerson, signedIn }) => {
  const { ada, postId } = await makeWorld(newPerson);
  const { page } = await signedIn(ada);
  await page.goto('/feed');
  await choosePhoto(page, page.getByRole('button', { name: 'Picture' }));
  await expect(page.getByText('Image uploaded.')).toBeVisible();
  await page.getByLabel('New post').fill('With `code` and:\n```ts\nconst a = 1;\n```');
  await page.getByRole('button', { name: 'Preview' }).click();
  await expect(page.getByRole('code').filter({ hasText: 'const a = 1;' })).toBeVisible();
  await expectAccessible(page, 'preview of a post with a picture');

  await page.goto(`/p/${postId}`);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByLabel('Edit post')).toBeVisible();
  await page.getByRole('button', { name: 'View 1 reply' }).click();
  await expect(page.getByText('Thank you.')).toBeVisible();
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(page.getByLabel(/^Reply to /)).toBeFocused();
  await expectAccessible(page, 'editing, replies and a reply form');
});

test('skill suggestions, and GitHub linked', async ({ newPerson, signedIn, visit }) => {
  const person = await newPerson();
  // A skill is suggested once somebody has it.
  await apiOf(await newPerson('Bob')).setSkills(['TypeScript']);
  const { context, page } = await signedIn(person);
  await atGithub(context, { account: someGithubAccount() });
  await page.goto('/settings/profile');
  await page.getByRole('button', { name: 'Link GitHub account' }).click();
  await expect(page.getByText('GitHub account linked.')).toBeVisible();
  await page.getByLabel('Add a skill').fill('type');
  await expect(page.getByRole('option', { name: 'TypeScript' })).toBeVisible();
  await page.getByLabel('Add a skill').press('ArrowDown');
  await expectAccessible(page, 'skill suggestions');

  const visitor = await visit();
  await visitor.page.goto(`/u/${person.username}`);
  await expect(visitor.page.getByText('Verified via GitHub')).toBeVisible();
  await expectAccessible(visitor.page, 'profile with GitHub');
});
