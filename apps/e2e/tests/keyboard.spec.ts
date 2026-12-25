import type { Locator, Page } from '@playwright/test';
import { expect, test } from '../support/fixtures.ts';
import { unique } from '../support/people.ts';

// Chrome and Firefox (playwright.config.ts): on an iPhone there is no Tab key.

/** Presses Tab until the element has the focus: whoever can't use a mouse gets there the same way. */
async function tabTo(page: Page, target: Locator, key = 'Tab'): Promise<void> {
  await expect(target).toBeVisible();
  for (let presses = 0; presses < 40; presses += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press(key);
  }
  await expect(target, `after 40 times ${key}`).toBeFocused();
}

test('sign in, write a post and change the password without a mouse', async ({
  newPerson,
  visit,
}) => {
  const person = await newPerson();
  const { page } = await visit();
  await page.goto('/login');
  const email = page.getByRole('textbox', { name: 'Email' });
  const signIn = page.getByRole('button', { name: 'Sign in' });
  await tabTo(page, signIn);
  await page.keyboard.press('Enter');
  await expect(email).toHaveAccessibleDescription('Enter your email address.');
  await expect(email).toBeFocused();
  await page.keyboard.type(person.email);
  await tabTo(page, page.getByLabel('Password', { exact: true }));
  await page.keyboard.type(person.password);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/feed');

  const post = page.getByLabel('New post');
  await tabTo(page, page.getByRole('button', { name: 'Post', exact: true }));
  await page.keyboard.press('Enter');
  await expect(post).toBeFocused(); // empty: back to the field with the mistake
  await page.keyboard.type('Written without a mouse.');
  await tabTo(page, page.getByRole('button', { name: 'Post', exact: true }));
  await page.keyboard.press('Enter');
  await expect(page.getByText('Posted.')).toBeVisible();

  await tabTo(page, page.getByRole('link', { name: 'Account settings' }), 'Shift+Tab');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/settings/account');
  await tabTo(page, page.getByLabel('Current password'));
  await page.keyboard.type(person.password);
  await tabTo(page, page.getByLabel('New password'));
  await page.keyboard.type('short');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('New password')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type(`copper meadow whistle ${unique()}`);
  await page.keyboard.press('Enter');
  const done = page.getByText('Password changed. Your other devices are signed out.');
  await expect(done).toBeVisible();
  await expect(done).toBeFocused();
});
