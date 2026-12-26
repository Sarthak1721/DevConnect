import type { Page } from '@playwright/test';
import { SITE } from '../servers/addresses.ts';
import { expect, test } from '../support/fixtures.ts';
import type { Person } from '../support/people.ts';

async function signInOnPage(page: Page, { email, password }: Person): Promise<void> {
  await page.goto('/login');
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test('the 11th wrong sign-in is told how long to wait', async ({
  newPerson,
  newRequests,
  visit,
}) => {
  const person = await newPerson();
  const elsewhere = await newRequests();
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    const response = await elsewhere.post('/api/v1/auth/login', {
      data: { email: person.email, password: 'not the password at all' },
      headers: { Origin: SITE },
    });
    expect(response.status()).toBe(401);
  }
  const { page } = await visit();
  // Even with the right password, and from another address: the account is what is protected. One of the
  // ten tries comes back every 90 seconds.
  await signInOnPage(page, person);
  await expect(page.getByText('Too many attempts. Please try again in 2 minutes.')).toBeVisible();
});

test("the firewall's page becomes a sentence", async ({ newPerson, visit }) => {
  const { page } = await visit();
  await page.route('**/api/v1/auth/login', (route) =>
    route.fulfill({ status: 429, contentType: 'text/html', body: '<h1>429</h1>' }),
  );
  await signInOnPage(page, await newPerson());
  await expect(
    page.getByText('Too many requests. Please wait a minute and try again.'),
  ).toBeVisible();
});

test("says so when the API doesn't answer", async ({ allowConsole, newPerson, visit }) => {
  allowConsole(/auth\/login|Failed to load resource/);
  const { page } = await visit();
  await page.route('**/api/v1/auth/login', (route) => route.abort());
  await signInOnPage(page, await newPerson());
  await expect(page.getByText('Cannot reach DevConnect. Check your connection.')).toBeVisible();
});
