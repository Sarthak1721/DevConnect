import { LOSE_ANSWER_HEADER } from '../servers/addresses.ts';
import { expect, test } from '../support/fixtures.ts';
import { apiOf, unique } from '../support/people.ts';
import { chooseInAccountMenu, signedInAs, writePost } from '../support/steps.ts';

test('a new password signs out the other device, not this one', async ({ newPerson, signedIn }) => {
  const person = await newPerson();
  const [here, there] = await Promise.all([signedIn(person), signedIn(person)]);
  await there.page.goto('/feed');
  await expect(signedInAs(there.page, person)).toBeVisible();

  await here.page.goto('/settings/account');
  await here.page.getByLabel('Current password').fill(person.password);
  await here.page.getByLabel('New password').fill(`copper meadow whistle ${unique()}`);
  await here.page.getByRole('button', { name: 'Change password' }).click();
  await expect(
    here.page.getByText('Password changed. Your other devices are signed out.'),
  ).toBeVisible();

  await there.page.reload();
  await expect(there.page).toHaveURL('/login?next=%2Ffeed');
  await here.page.goto('/feed');
  await expect(signedInAs(here.page, person)).toBeVisible();
});

test('"Sign out on all devices" reaches the other device', async ({ newPerson, signedIn }) => {
  const person = await newPerson();
  const [here, there] = await Promise.all([signedIn(person), signedIn(person)]);
  await there.page.goto('/feed');
  await expect(signedInAs(there.page, person)).toBeVisible();

  await here.page.goto('/feed');
  await chooseInAccountMenu(here.page, person, 'Sign out on all devices');
  await expect(here.page).toHaveURL('/login?next=%2Ffeed');
  await there.page.reload();
  await expect(there.page).toHaveURL('/login?next=%2Ffeed');
});

test('signing out reaches the other tab at once', async ({ newPerson, signedIn }) => {
  const person = await newPerson();
  const { context, page } = await signedIn(person);
  const second = await context.newPage();
  await page.goto('/feed');
  await second.goto('/settings/account');
  await expect(signedInAs(second, person)).toBeVisible();

  await chooseInAccountMenu(page, person, 'Sign out');
  await expect(page).toHaveURL('/login?next=%2Ffeed');
  await expect(second).toHaveURL('/login?next=%2Fsettings%2Faccount');
});

test('three tabs that refresh at the same moment stay signed in', async ({
  newPerson,
  signedIn,
}) => {
  const person = await newPerson();
  const { context, page } = await signedIn(person);
  const tabs = [page, await context.newPage(), await context.newPage()];
  await Promise.all(tabs.map((tab) => tab.goto('/feed')));
  for (const tab of tabs) await expect(signedInAs(tab, person)).toBeVisible();

  await Promise.all(tabs.map((tab) => tab.reload()));
  for (const tab of tabs) await expect(signedInAs(tab, person)).toBeVisible();
});

test('a refresh whose answer is lost signs nobody out', async ({
  allowConsole,
  newPerson,
  signedIn,
}) => {
  allowConsole(/auth\/refresh|Failed to load resource|network connection/i);
  const person = await newPerson();
  const { page } = await signedIn(person);
  await page.goto('/feed');
  await expect(signedInAs(page, person)).toBeVisible();

  // The API replaces the session's token, and the browser never hears of it.
  await page.route('**/api/v1/auth/refresh', (route) =>
    route.continue({ headers: { ...route.request().headers(), [LOSE_ANSWER_HEADER]: '1' } }),
  );
  await page.reload();
  await expect(page).toHaveURL('/login?next=%2Ffeed');

  await page.unroute('**/api/v1/auth/refresh');
  await page.reload();
  await expect(page).toHaveURL('/feed');
  await expect(signedInAs(page, person)).toBeVisible();
});

test('a deleted account is gone from every page', async ({
  allowConsole,
  browserName,
  newPerson,
  signedIn,
  visit,
}) => {
  // The app leaves the page on purpose as soon as the deletion is done. The rest of the Server Action's
  // answer, the refreshed page, is cut off then. Firefox and WebKit write a red line about it, each its own.
  if (browserName === 'firefox') allowConsole(/^TypeError: Error in input stream$/);
  if (browserName === 'webkit') allowConsole(/^TypeError: Load failed$/);

  const [leaving, staying] = await Promise.all([newPerson('Lea'), newPerson('Sam')]);
  const { id } = await apiOf(staying).createPost('A post that stays.');
  await apiOf(leaving).comment(id, 'A comment that goes.');
  const { page } = await signedIn(leaving);
  await page.goto('/feed');
  await writePost(page, `Written by ${leaving.name}.`);

  const visitor = await visit();
  await visitor.page.goto('/explore');
  await expect(visitor.page.getByText(`Written by ${leaving.name}.`)).toBeVisible();
  await visitor.page.goto(`/p/${id}`);
  await expect(visitor.page.getByText('A comment that goes.')).toBeVisible();
  await visitor.page.goto(`/u/${leaving.username}`);
  await expect(visitor.page.getByRole('heading', { level: 1 })).toHaveText(leaving.name);

  await page.goto('/settings/account');
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await page.getByLabel('Your password').fill(leaving.password);
  await page.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(page.getByText('Your account is deleted.')).toBeVisible();

  await visitor.page.goto(`/u/${leaving.username}`);
  await expect(visitor.page.getByRole('heading', { level: 1 })).toHaveText(
    'No developer with this username',
  );
  await visitor.page.goto('/explore');
  await expect(visitor.page.getByRole('heading', { name: 'From everyone' })).toBeVisible();
  await expect(visitor.page.getByText(`Written by ${leaving.name}.`)).toHaveCount(0);
  await visitor.page.goto(`/p/${id}`);
  await expect(visitor.page.getByText('No comments yet.')).toBeVisible();
});
