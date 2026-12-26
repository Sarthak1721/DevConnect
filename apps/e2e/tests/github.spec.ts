import { expect, test } from '../support/fixtures.ts';
import { atGithub } from '../support/github.ts';
import { someGithubAccount } from '../support/people.ts';

test('a GitHub account is linked, shown to a visitor, and unlinked', async ({
  newPerson,
  signedIn,
  visit,
}) => {
  const person = await newPerson();
  const account = someGithubAccount();
  const { context, page } = await signedIn(person);
  await atGithub(context, { account });
  await page.goto('/settings/profile');
  await page.getByRole('button', { name: 'Link GitHub account' }).click();
  await expect(page.getByText('GitHub account linked.')).toBeVisible();
  await expect(page).toHaveURL('/settings/profile');

  const visitor = await visit();
  await visitor.page.goto(`/u/${person.username}`);
  await expect(visitor.page.getByRole('link', { name: `octo-${account}` })).toBeVisible();
  await expect(visitor.page.getByText(`project-${account}`)).toBeVisible();

  await page.getByRole('button', { name: 'Unlink' }).click();
  await page.getByRole('button', { name: 'Yes, unlink' }).click();
  await expect(page.getByText('GitHub account unlinked.')).toBeVisible();
  await visitor.page.goto(`/u/${person.username}`);
  await expect(visitor.page.getByRole('heading', { level: 1 })).toHaveText(person.name);
  await expect(visitor.page.getByText(`project-${account}`)).toHaveCount(0);
});

test('cancelling at GitHub changes nothing', async ({ newPerson, signedIn }) => {
  const { context, page } = await signedIn(await newPerson());
  await atGithub(context, 'cancel');
  await page.goto('/settings/profile');
  await page.getByRole('button', { name: 'Link GitHub account' }).click();
  await expect(page.getByText('Linking was cancelled on GitHub. Nothing changed.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Link GitHub account' })).toBeVisible();
});
