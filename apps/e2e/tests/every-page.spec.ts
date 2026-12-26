import type { Page } from '@playwright/test';
import { expect, test } from '../support/fixtures.ts';
import {
  makeWorld,
  publicPages,
  signedInPages,
  signedOutPages,
  type SitePage,
} from '../support/world.ts';

// Whatever a browser complains about on these pages fails the test: the safety net does that.

async function open(page: Page, pages: SitePage[]): Promise<void> {
  for (const { path, title, heading, ready } of pages) {
    await test.step(path, async () => {
      await page.goto(path);
      await expect(ready(page)).toBeVisible();
      await expect(page).toHaveTitle(title);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText([heading]);
    });
  }
}

test('every page has its title and one main heading, for a visitor', async ({
  newPerson,
  visit,
}) => {
  const world = await makeWorld(newPerson);
  const { page } = await visit();
  await open(page, [...publicPages(world), ...signedOutPages]);
});

test('every page has its title and one main heading, signed in', async ({
  newPerson,
  signedIn,
}) => {
  const world = await makeWorld(newPerson);
  const { page } = await signedIn(world.bob);
  await open(page, [...publicPages(world), ...signedInPages]);
});
