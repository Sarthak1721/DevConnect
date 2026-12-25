import { expect, test } from '../support/fixtures.ts';
import { apiOf } from '../support/people.ts';
import { clickAndWaitForApi, untilCacheKnows } from '../support/steps.ts';

test('a comment, a reply, and both deleted', async ({ newPerson, signedIn }) => {
  const [author, reader] = await Promise.all([newPerson('Ada'), newPerson('Bob')]);
  const { id } = await apiOf(author).createPost('What do you think?');
  const { page } = await signedIn(reader);
  await page.goto(`/p/${id}`);
  await page.getByLabel('Write a comment').fill('I like it.');
  await untilCacheKnows(page, async () => {
    await page.getByRole('button', { name: 'Comment', exact: true }).click();
    await expect(page.getByText('Comment posted.')).toBeAttached();
  });
  await expect(page.getByRole('heading', { name: 'Comments (1)' })).toBeVisible();

  await page.getByRole('button', { name: 'Reply' }).click();
  await page.getByLabel(`Reply to ${reader.name}`).fill('Even more today.');
  await untilCacheKnows(page, async () => {
    await page.getByRole('button', { name: 'Reply' }).click();
    await expect(page.getByText('Reply posted.')).toBeAttached();
  });
  await expect(page.getByText('Even more today.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Comments (2)' })).toBeVisible();

  // Its own Delete comes before the reply's.
  await page.getByRole('button', { name: 'Delete' }).first().click();
  await expect(page.getByText('Delete this comment? Its 1 reply goes too.')).toBeVisible();
  await untilCacheKnows(page, async () => {
    await page.getByRole('button', { name: 'Delete permanently' }).click();
    await expect(page.getByText('Comment deleted.')).toBeAttached();
  });
  await expect(page.getByText('No comments yet.')).toBeVisible();
  await page.reload();
  await expect(page.getByText('No comments yet.')).toBeVisible();
});

test('a like stays after a reload, and can be taken back', async ({ newPerson, signedIn }) => {
  const [author, reader] = await Promise.all([newPerson('Ada'), newPerson('Bob')]);
  const { id } = await apiOf(author).createPost('Like me.');
  const { page } = await signedIn(reader);
  await page.goto(`/p/${id}`);
  const like = page.getByRole('button', { name: /^Like/ });

  await clickAndWaitForApi(page, like, `/posts/${id}/like`);
  await page.reload();
  await expect(like).toHaveAttribute('aria-pressed', 'true');
  await expect(like).toHaveAccessibleName('Like 1 like');

  await clickAndWaitForApi(page, like, `/posts/${id}/like`);
  await page.reload();
  await expect(like).toBeEnabled();
  await expect(like).toHaveAccessibleName('Like 0 likes');
  await expect(like).toHaveAttribute('aria-pressed', 'false');
});

test('following somebody fills the feed, unfollowing empties it', async ({
  newPerson,
  signedIn,
}) => {
  const [author, reader] = await Promise.all([newPerson('Ada'), newPerson('Bob')]);
  await apiOf(author).createPost(`News from ${author.name}.`);
  const { page } = await signedIn(reader);
  const path = `/users/${author.username}/follow`;

  await page.goto('/feed');
  await expect(
    page.getByRole('heading', { name: 'Follow developers to fill your feed' }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Find developers on Explore' })).toBeVisible();
  await page.getByRole('link', { name: 'search for people' }).click();
  await expect(page).toHaveURL('/search?type=people');

  await page.goto(`/u/${author.username}`);
  await clickAndWaitForApi(page, page.getByRole('button', { name: `Follow ${author.name}` }), path);
  await expect(page.getByRole('link', { name: '1 follower' })).toBeVisible();
  await page.goto('/feed');
  await expect(page.getByRole('heading', { name: 'From people you follow' })).toBeVisible();
  await expect(page.getByText(`News from ${author.name}.`)).toBeVisible();

  await page.goto(`/u/${author.username}`);
  await clickAndWaitForApi(
    page,
    page.getByRole('button', { name: `Unfollow ${author.name}` }),
    path,
  );
  await page.goto('/feed');
  await expect(
    page.getByRole('heading', { name: 'Follow developers to fill your feed' }),
  ).toBeVisible();
});
