import { expect, test } from '../support/fixtures.ts';
import { apiOf } from '../support/people.ts';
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

test('a long name gets smaller instead of breaking inside a word', async ({ newPerson, visit }) => {
  const person = await newPerson();
  await apiOf(person).updateProfile({ name: 'Venkatasubramanian K' });
  const { page } = await visit({ viewport: { width: 360, height: 740 } });
  await page.goto(`/u/${person.username}`);
  const name = page.getByRole('heading', { level: 1 });
  await expect(name).toHaveText('Venkatasubramanian K');
  await page.evaluate(() => document.fonts.ready);
  const linesOfFirstWord = await name.evaluate((heading) => {
    const range = document.createRange();
    range.setStart(heading.firstChild!, 0);
    range.setEnd(heading.firstChild!, 'Venkatasubramanian'.length);
    return range.getClientRects().length;
  });
  expect(linesOfFirstWord).toBe(1);
});

test('the name keeps its room when the session is known', async ({ newPerson, signedIn }) => {
  const person = await newPerson();
  const { page } = await signedIn(person);
  let answer = () => {};
  const asked = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/api/v1/auth/refresh', async (route) => {
    await asked;
    await route.continue();
  });
  await page.goto(`/u/${person.username}`);
  // Until then the page can't know that this is their own profile.
  await expect(page.getByRole('button', { name: /^Follow/ })).toBeDisabled();
  await page.evaluate(() => document.fonts.ready);
  const name = page.getByRole('heading', { level: 1 });
  const before = await name.boundingBox();
  answer();
  await expect(page.getByRole('link', { name: 'Edit profile' })).toBeVisible();
  expect(await name.boundingBox()).toEqual(before);
});

test('on paper a profile is a CV: always light, without buttons and posts', async ({
  newPerson,
  visit,
}) => {
  const person = await newPerson();
  await apiOf(person).updateProfile({
    socialLinks: { github: 'https://github.com/ada-example' },
    experience: [{ title: 'Developer', company: 'Example', startDate: '2022-03', endDate: null }],
  });
  await apiOf(person).createPost('Not a part of the CV.');
  const { page } = await visit();
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(`/u/${person.username}`);
  const post = page.getByText('Not a part of the CV.');
  const printButton = page.getByRole('button', { name: 'Print as a CV' });
  const career = page.getByText('today', { exact: true }); // the end of the graph's main line
  const address = page.getByText(new RegExp(`/u/${person.username}$`));
  await expect(post).toBeVisible();
  await expect(printButton).toBeVisible();
  await expect(address).toBeHidden();

  await page.emulateMedia({ colorScheme: 'dark', media: 'print' });
  await expect(career).toBeVisible(); // on a phone too, whose screen is too narrow for it
  await expect(address).toBeVisible();
  await expect(page.getByText('Mar 2022 to today')).toBeVisible();
  await expect(post).toBeHidden();
  await expect(printButton).toBeHidden();
  await expect(page.getByRole('banner')).toBeHidden();
  await expect(page.getByRole('contentinfo')).toBeHidden();
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  const github = page.getByRole('link', { name: 'GitHub' });
  expect(await github.evaluate((link) => getComputedStyle(link, '::after').content)).toContain(
    'github.com/ada-example',
  );
});
