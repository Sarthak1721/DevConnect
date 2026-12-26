import { expect, test } from '../support/fixtures.ts';
import { apiOf, unique } from '../support/people.ts';

test('finds posts and people, and Back and Forward show each search again', async ({
  newPerson,
  visit,
}) => {
  const person = await newPerson();
  const word = unique();
  await apiOf(person).createPost(`A note about ${word}.`);
  const { page } = await visit();
  await page.goto('/search');
  const box = page.getByLabel('Search posts and people');

  await box.fill(word);
  await box.press('Enter');
  await expect(page).toHaveURL(`/search?q=${word}`);
  await expect(page.getByText(`A note about ${word}.`)).toBeVisible();
  await expect(page.getByText("1 post shown. That's all.")).toBeVisible();

  const nothing = unique();
  await box.fill(nothing);
  await box.press('Enter');
  await expect(page.getByText('No posts found.')).toBeVisible();

  await page.getByRole('link', { name: 'People', exact: true }).click();
  await expect(page.getByText('No people found.')).toBeVisible();
  // The next search stays among the people.
  await box.fill(person.username);
  await box.press('Enter');
  await expect(page).toHaveURL(`/search?q=${person.username}&type=people`);
  await expect(page.getByRole('article', { name: person.name })).toBeVisible();

  await page.goBack();
  await expect(page.getByText('No people found.')).toBeVisible();
  await expect(box).toHaveValue(nothing);
  await page.goForward();
  await expect(page.getByRole('article', { name: person.name })).toBeVisible();
  await expect(box).toHaveValue(person.username);
});
