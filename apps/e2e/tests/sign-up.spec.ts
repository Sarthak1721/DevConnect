import { LEAKED_PASSWORD } from '../servers/addresses.ts';
import { expect, test } from '../support/fixtures.ts';
import { apiOf, somebody } from '../support/people.ts';
import { chooseInAccountMenu, signedInAs } from '../support/steps.ts';

test('creates an account, after its mistakes were explained at their fields', async ({ visit }) => {
  const person = somebody();
  const { page } = await visit();
  await page.goto('/');
  await page.getByRole('main').getByRole('link', { name: 'Create an account' }).click();

  const name = page.getByRole('textbox', { name: 'Name', exact: true });
  const username = page.getByRole('textbox', { name: 'Username' });
  const email = page.getByRole('textbox', { name: 'Email' });
  const password = page.getByLabel('Password', { exact: true });
  const create = page.getByRole('button', { name: 'Create account' });

  await username.fill('-ada-');
  await email.fill('ada');
  await password.fill('short');
  await create.click();
  await expect(name).toHaveAccessibleDescription(/Enter your name\./);
  await expect(username).toHaveAccessibleDescription(/no hyphen at the start or end/);
  await expect(email).toHaveAccessibleDescription(/Enter a valid email address\./);
  await expect(password).toHaveAccessibleDescription(/Use at least 15 characters\./);
  await expect(name).toBeFocused();

  // Only the API knows this one.
  await name.fill(person.name);
  await username.fill(person.username);
  await email.fill(person.email);
  await password.fill(LEAKED_PASSWORD);
  await create.click();
  await expect(password).toHaveAccessibleDescription(/has appeared in a data breach/);

  await password.fill(person.password);
  await create.click();
  await expect(page).toHaveURL('/feed');
  await expect(signedInAs(page, person)).toBeVisible();

  await page.reload();
  await signedInAs(page, person).click();
  await expect(page.getByText(person.email)).toBeVisible();
});

test('signs out and in again, and refuses a wrong password', async ({ newPerson, signedIn }) => {
  const person = await newPerson();
  const { page } = await signedIn(person);
  await page.goto('/feed');
  await chooseInAccountMenu(page, person, 'Sign out');
  await expect(page).toHaveURL('/login?next=%2Ffeed');

  const password = page.getByLabel('Password', { exact: true });
  await page.getByRole('textbox', { name: 'Email' }).fill(person.email);
  await password.fill(`${person.password}?`);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('The email or password is incorrect.')).toBeVisible();

  await password.fill(person.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/feed');
  await expect(signedInAs(page, person)).toBeVisible();
});

test('leads back to the search after "sign in to like"', async ({ newPerson, visit }) => {
  const person = await newPerson();
  await apiOf(person).createPost(`Notes by ${person.username}`);
  const { page } = await visit();
  await page.goto(`/search?q=${person.username}`);
  await page.getByRole('link', { name: 'Sign in to like this post' }).click();
  await page.getByRole('textbox', { name: 'Email' }).fill(person.email);
  await page.getByLabel('Password', { exact: true }).fill(person.password);
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page).toHaveURL(`/search?q=${person.username}`);
  await expect(page.getByRole('button', { name: /^Like/ })).toBeVisible();
});
