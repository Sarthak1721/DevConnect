import { expect, test } from '../support/fixtures.ts';
import { apiOf } from '../support/people.ts';
import { choosePhoto, writePost } from '../support/steps.ts';

test('a post with code is on the profile and, for a visitor, on /explore', async ({
  newPerson,
  signedIn,
  visit,
}) => {
  const person = await newPerson();
  const { page } = await signedIn(person);
  await page.goto('/feed');
  await writePost(page, `${person.name} says:\n\`\`\`ts\nconst answer = 42;\n\`\`\``);
  await page.goto(`/u/${person.username}`);
  await expect(page.getByRole('code').filter({ hasText: 'const answer = 42;' })).toBeVisible();

  const visitor = await visit();
  await visitor.page.goto('/explore');
  const post = visitor.page.getByRole('article', { name: person.name });
  await expect(post.getByRole('code').filter({ hasText: 'const answer = 42;' })).toBeVisible();
  await expect(post.getByRole('button', { name: 'Edit' })).toHaveCount(0);
});

test('an edited post says so, and an older edit in a second tab is refused', async ({
  newPerson,
  signedIn,
}) => {
  const person = await newPerson();
  const { id } = await apiOf(person).createPost('First version.');
  const { context, page } = await signedIn(person);
  const second = await context.newPage();
  for (const tab of [page, second]) {
    await tab.goto(`/p/${id}`);
    await tab.getByRole('button', { name: 'Edit', exact: true }).click();
  }

  await page.getByLabel('Edit post').fill('Second version.');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('edited', { exact: true })).toBeVisible();
  await expect(page.getByText('Second version.')).toBeVisible();
  // The editor is gone: the focus is back where it was opened.
  const edit = page.getByRole('button', { name: 'Edit', exact: true });
  await expect(edit).toBeFocused();
  await edit.click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(edit).toBeFocused();

  await second.getByLabel('Edit post').fill('An older idea.');
  await second.getByRole('button', { name: 'Save' }).click();
  await expect(second.getByText('This post was changed in another tab.')).toBeVisible();
  await second.getByRole('button', { name: 'Reload post' }).click();
  await expect(second.getByLabel('Edit post')).toHaveValue('Second version.');
});

test('a deleted post is gone, and its author is told', async ({ newPerson, signedIn }) => {
  const person = await newPerson();
  const { id } = await apiOf(person).createPost('Not for long.');
  const { page } = await signedIn(person);
  await page.goto(`/p/${id}`);
  await page.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('Delete permanently? Its likes and comments go too.')).toBeVisible();
  await page.getByRole('button', { name: 'Delete permanently' }).click();

  await expect(page.getByText('Post deleted.')).toBeVisible();
  await expect(page).toHaveURL(`/u/${person.username}`);
  await expect(page.getByText('No posts yet.')).toBeVisible();
  await page.goto(`/p/${id}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText("This post doesn't exist");
});

test('a picture is posted with its description', async ({ newPerson, signedIn, visit }) => {
  const person = await newPerson();
  const { page } = await signedIn(person);
  await page.goto('/feed');
  await choosePhoto(page, page.getByRole('button', { name: 'Picture' }));
  await expect(page.getByText('Image uploaded.')).toBeVisible();
  await page.getByLabel('Image description').fill('Hills under a yellow sun');
  await writePost(page, 'Drawn this morning.');

  const visitor = await visit();
  await visitor.page.goto(`/u/${person.username}`);
  const picture = visitor.page.getByRole('img', { name: 'Hills under a yellow sun' });
  await expect(picture).toBeVisible();
  // It really loaded: 0 for a picture that didn't.
  await expect(picture).not.toHaveJSProperty('naturalWidth', 0);
});
