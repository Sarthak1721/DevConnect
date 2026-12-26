import { expect, test } from '../support/fixtures.ts';
import { choosePhoto } from '../support/steps.ts';

test('basics, links and skills are on the public page at once', async ({
  newPerson,
  signedIn,
  visit,
}) => {
  const person = await newPerson();
  const { page } = await signedIn(person);
  const visitor = await visit();
  const publicPage = `/u/${person.username}`;
  await visitor.page.goto(publicPage);
  await expect(visitor.page.getByRole('heading', { level: 1 })).toHaveText(person.name);

  await page.goto('/settings/profile');
  const basics = page.getByRole('region', { name: 'Basics' });
  await basics.getByLabel('Headline').fill('Builds small tools');
  await basics.getByLabel('Location').fill('Pune');
  await basics.getByRole('button', { name: 'Save basics' }).click();
  await expect(basics.getByText('Saved.')).toBeVisible();
  await visitor.page.goto(publicPage);
  await expect(visitor.page.getByText('Builds small tools')).toBeVisible();
  await expect(visitor.page.getByRole('main').getByText('Pune')).toBeVisible(); // the footer says it too

  const links = page.getByRole('region', { name: 'Links' });
  const github = links.getByLabel('GitHub');
  await github.fill('https://example.com/ada');
  await links.getByRole('button', { name: 'Save links' }).click();
  await expect(github).toHaveAccessibleDescription(/Use a github\.com address/);
  await expect(github).toBeFocused();
  await github.fill('https://github.com/ada-example');
  await links.getByRole('button', { name: 'Save links' }).click();
  await expect(links.getByText('Saved.')).toBeVisible();
  await visitor.page.goto(publicPage);
  await expect(visitor.page.getByRole('link', { name: 'GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/ada-example',
  );

  const skills = page.getByRole('region', { name: 'Skills' });
  for (const skill of ['TypeScript', 'PostgreSQL']) {
    await skills.getByLabel('Add a skill').fill(skill);
    await skills.getByLabel('Add a skill').press('Enter');
    await expect(skills.getByRole('button', { name: `Remove ${skill}` })).toBeVisible();
  }
  await skills.getByRole('button', { name: 'Move PostgreSQL up' }).click();
  await skills.getByRole('button', { name: 'Save skills' }).click();
  await expect(skills.getByText('Saved.')).toBeVisible();
  await visitor.page.goto(publicPage);
  const shown = visitor.page.getByRole('link', { name: /^(TypeScript|PostgreSQL)$/ });
  await expect(shown).toHaveText(['PostgreSQL', 'TypeScript']);
});

test('a new photo is on the public page at once', async ({ newPerson, signedIn, visit }) => {
  const person = await newPerson();
  const { page } = await signedIn(person);
  const visitor = await visit();
  // A photo is decoration next to the name: it has no name of its own to look for.
  const photo = visitor.page.locator('img[src*="res.cloudinary.com"]');
  await visitor.page.goto(`/u/${person.username}`);
  await expect(visitor.page.getByRole('heading', { level: 1 })).toHaveText(person.name);
  await expect(photo).toHaveCount(0);

  await page.goto('/settings/profile');
  await choosePhoto(page, page.getByRole('button', { name: 'Upload photo' }));
  await expect(page.getByText('Photo saved.')).toBeVisible();
  await visitor.page.goto(`/u/${person.username}`);
  await expect(photo).toBeVisible();
  await expect(photo).not.toHaveJSProperty('naturalWidth', 0);

  await page.getByRole('button', { name: 'Remove photo' }).click();
  await expect(page.getByText('Photo removed.')).toBeVisible();
  await visitor.page.goto(`/u/${person.username}`);
  await expect(visitor.page.getByRole('heading', { level: 1 })).toHaveText(person.name);
  await expect(photo).toHaveCount(0);
});
