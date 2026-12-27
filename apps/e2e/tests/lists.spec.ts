import type { Locator } from '@playwright/test';
import { expect, test } from '../support/fixtures.ts';
import { apiOf, unique } from '../support/people.ts';

const PAGE = 20;

/** "Load more" is gone or says the same again: the focus belongs on the first item that wasn't there before. */
async function expectFocusOnFirstNew(list: Locator, button: string): Promise<void> {
  const items = list.getByRole('article');
  await expect(items).toHaveCount(PAGE);
  await list.getByRole('button', { name: button }).click();
  await expect(items).toHaveCount(PAGE + 1);
  await expect(items.nth(PAGE)).toBeFocused();
}

test('"Load more" gives the focus to the first new post', async ({ newPerson, visit }) => {
  const word = unique();
  // Three people, because each may write 10 posts in 15 minutes.
  await Promise.all(
    [1, 2, 3].map(async (author) => {
      const api = apiOf(await newPerson());
      for (let post = 1; post <= 7; post += 1) {
        await api.createPost(`${word}, number ${post} of ${author}`);
      }
    }),
  );
  const { page } = await visit();
  await page.goto(`/search?q=${word}`);
  await expectFocusOnFirstNew(page.getByRole('main'), 'Load more');
});

test('people come with their buttons, and "Load more" gives the focus to the first new person', async ({
  newPerson,
  signedIn,
}) => {
  const word = unique();
  await Promise.all(Array.from({ length: PAGE + 1 }, () => newPerson(word)));
  const { page } = await signedIn(await newPerson());
  // Whom the reader follows is a second request. A row shown before its answer would grow, and move the others.
  let answer = () => {};
  const waiting = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/users/me/follow-states?*', async (route) => {
    await waiting;
    await route.continue();
  });
  const asked = page.waitForRequest('**/users/me/follow-states?*');
  await page.goto(`/search?q=${word}&type=people`);
  await asked;
  await expect(page.getByText(/^Searching… /)).toBeVisible();
  await expect(page.getByRole('main').getByRole('article')).toHaveCount(0);
  answer();
  await expectFocusOnFirstNew(page.getByRole('main'), 'Load more');
});

test('"Load more comments" gives the focus to the first new comment', async ({
  newPerson,
  visit,
}) => {
  const api = apiOf(await newPerson());
  const { id } = await api.createPost('Many answers.');
  for (let comment = 1; comment <= PAGE + 1; comment += 1) {
    await api.comment(id, `Comment ${comment}`);
  }
  const { page } = await visit();
  await page.goto(`/p/${id}`);
  await expectFocusOnFirstNew(
    page.getByRole('region', { name: '21 comments' }),
    'Load more comments',
  );
});

test('"3 comments" leads to the comments of a long post, once', async ({ newPerson, visit }) => {
  const author = await newPerson();
  const api = apiOf(author);
  const { id } = await api.createPost('A line of a long post.\n'.repeat(100));
  for (const text of ['One.', 'Two.', 'Three.']) await api.comment(id, text);

  const { page } = await visit({ viewport: { width: 390, height: 740 } });
  await page.goto(`/u/${author.username}`);
  await page.getByRole('link', { name: '3 comments' }).click();
  await expect(page).toHaveURL(`/p/${id}#comments`);
  const heading = page.getByRole('heading', { name: '3 comments' });
  await expect(heading).toBeInViewport();

  // To another page and back: the page doesn't scroll to its comments again. Counted, not looked at: Chrome goes
  // to the address's #comments by itself.
  await page.evaluate(() => {
    const { dataset } = document.documentElement;
    dataset.scrolled = '0';
    Element.prototype.scrollIntoView = () => {
      dataset.scrolled = String(Number(dataset.scrolled) + 1);
    };
  });
  await page.getByRole('main').getByRole('link', { name: author.name }).first().click();
  await expect(page).toHaveURL(`/u/${author.username}`);
  await page.goBack();
  await expect(page).toHaveURL(`/p/${id}#comments`);
  await expect(heading).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-scrolled', '0');
});
