import { expect, test } from '../support/fixtures.ts';
import { signedInAs } from '../support/steps.ts';

test('the start page offers a visitor an account, and a member their feed, before the session is known', async ({
  newPerson,
  signedIn,
  visit,
}) => {
  const { page: visitor } = await visit();
  await visitor.goto('/');
  const create = visitor.getByRole('main').getByRole('link', { name: 'Create an account' });
  await expect(create).toBeVisible();
  await expect(visitor.getByRole('link', { name: 'Open your feed' })).toHaveCount(0);

  const person = await newPerson();
  const { page } = await signedIn(person);
  // The answer about the session waits until the test lets it go.
  let answer = () => {};
  const waiting = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/api/v1/auth/refresh', async (route) => {
    await waiting;
    await route.continue();
  });
  await page.goto('/');
  const feed = page.getByRole('main').getByRole('link', { name: 'Open your feed' });
  await expect(feed).toBeVisible();
  await expect(
    page.getByRole('main').getByRole('link', { name: 'Create an account' }),
  ).toBeHidden();
  const before = await feed.boundingBox();
  answer();
  await expect(signedInAs(page, person)).toBeVisible();
  expect(await feed.boundingBox()).toEqual(before);
});

test('the five lines lead to their pull requests, and stay on the page at every width', async ({
  visit,
}) => {
  const { page } = await visit();
  await page.goto('/');
  const stations = page.locator('main a[href*="/pull/"]');
  await expect(stations).toHaveCount(5);
  expect(
    await stations.evaluateAll((links) => links.map((link) => link.getAttribute('href'))),
  ).toEqual([37, 35, 23, 19, 16].map((n) => `https://github.com/Sarthak1721/DevConnect/pull/${n}`));

  for (const width of [320, 390, 640, 899, 900, 1024, 1199, 1200, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    const ends = await stations.evaluateAll((links) =>
      links.map((link) => link.getBoundingClientRect().right),
    );
    expect(Math.max(...ends), `${width} px`).toBeLessThanOrEqual(width);
  }
});

test('the start page says how the API is', async ({ allowConsole, visit }) => {
  allowConsole(/Failed to load resource|api\/v1\/health/);
  const { page } = await visit();
  await page.goto('/');
  await expect(page.getByText(/^API online, up for /)).toBeVisible();
  await page.route('**/api/v1/health', (route) => route.fulfill({ status: 502, body: '' }));
  await page.reload();
  await expect(page.getByText('The API doesn’t answer right now.')).toBeVisible();
});
