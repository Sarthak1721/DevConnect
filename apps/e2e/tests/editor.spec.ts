import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { expect, test } from '../support/fixtures.ts';
import { apiOf } from '../support/people.ts';
import { writePost } from '../support/steps.ts';

const PHOTO = readFileSync(fileURLToPath(new URL('../fixtures/photo.jpg', import.meta.url)));

test('"Code" puts the selected lines between fences, and Ctrl+Z takes just that back', async ({
  newPerson,
  signedIn,
}) => {
  const { page } = await signedIn(await newPerson());
  await page.goto('/feed');
  const field = page.getByLabel('New post');
  await field.fill('Look:\nconst answer = 42;');
  // From the middle of the last line to its end: the whole line is meant.
  await field.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(12, 26));
  const code = page.getByRole('button', { name: 'Code', exact: true });
  await code.click();
  await page.getByRole('button', { name: 'TypeScript' }).click();
  await expect(field).toHaveValue('Look:\n```ts\nconst answer = 42;\n```');
  await expect(field).toBeFocused();
  await expect(page.getByRole('group', { name: 'Insert code' })).toHaveCount(0);

  await page.keyboard.press('ControlOrMeta+z');
  await expect(field).toHaveValue('Look:\nconst answer = 42;');
  // React knows the text too, not only the field: the counter follows.
  await expect(page.getByText('24 / 3,000')).toBeVisible();

  await field.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(0, 4));
  await code.click();
  await page.getByRole('button', { name: 'In the text, like this' }).click();
  await expect(field).toHaveValue('`Look`:\nconst answer = 42;');
});

test('the "Code" panel by keyboard: Escape gives the focus back, a choice gives it to the text', async ({
  newPerson,
  signedIn,
}) => {
  const { page } = await signedIn(await newPerson());
  await page.goto('/feed');
  const code = page.getByRole('button', { name: 'Code', exact: true });
  await code.focus();
  await page.keyboard.press('Enter');
  await expect(code).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(code).toHaveAttribute('aria-expanded', 'false');
  await expect(code).toBeFocused();

  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Python' }).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.type('x = 1');
  await expect(page.getByLabel('New post')).toHaveValue('```py\nx = 1\n```');
  const preview = page.getByRole('button', { name: 'Preview' });
  await preview.click();
  await expect(preview).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('code').filter({ hasText: /^x = 1$/ })).toBeVisible();
});

test('"Copy" copies the code as it was written', async ({ newPerson, signedIn }) => {
  const person = await newPerson();
  const text = 'if (a < b) {\n  swap(a, b); // "tabs"\n}';
  const { id } = await apiOf(person).createPost(`Look:\n\`\`\`js\n${text}\n\`\`\``);
  const { page } = await signedIn(person);
  // A clipboard of the page's own. The real one belongs to whoever runs the tests, and all browsers share it.
  await page.addInitScript(() => {
    const writeText = (copied: string) => Promise.resolve(void Object.assign(window, { copied }));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText } });
  });
  await page.goto(`/p/${id}`);
  await page.getByRole('button', { name: 'Copy the code' }).click();
  await expect(page.getByRole('button', { name: 'Copied the code' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy the code' })).toBeVisible(); // after two seconds

  expect(await page.evaluate(() => (window as unknown as { copied: string }).copied)).toBe(text);
});

/** Pastes into the field, or drops on it, what a browser would hand over. Returns whether the page took it. */
function give(page: Page, type: 'paste' | 'drop', withText: boolean): Promise<boolean> {
  return page.getByLabel('New post').evaluate(
    (field, { type, withText, bytes }) => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array(bytes)], 'photo.jpg', { type: 'image/jpeg' }));
      if (withText) data.setData('text/plain', 'a cell of a table');
      const event = new Event(type, { bubbles: true, cancelable: true });
      // Each browser fills an event made by a script in its own way: so by hand.
      Object.defineProperty(event, type === 'paste' ? 'clipboardData' : 'dataTransfer', {
        value: data,
      });
      return !field.dispatchEvent(event);
    },
    { type, withText, bytes: [...PHOTO] },
  );
}

for (const type of ['paste', 'drop'] as const) {
  test(`a picture comes by ${type}`, async ({ newPerson, signedIn }) => {
    const person = await newPerson();
    const { page } = await signedIn(person);
    await page.goto('/feed');
    await expect(page.getByRole('button', { name: 'Picture' })).toBeEnabled();
    if (type === 'paste') {
      // Word puts a picture of the text beside the text.
      expect(await give(page, type, true)).toBe(false);
      await expect(page.getByLabel('Image description')).toHaveCount(0);
    }
    expect(await give(page, type, false)).toBe(true);
    await expect(page.getByText('Image uploaded.')).toBeVisible();
    await page.getByLabel('Image description').fill('Hills');
    await writePost(page, 'With a picture.');
    await page.goto(`/u/${person.username}`);
    await expect(page.getByRole('img', { name: 'Hills' })).toBeVisible();
  });
}

test("a file dropped beside the editor doesn't take the page away", async ({
  newPerson,
  signedIn,
}) => {
  const { page } = await signedIn(await newPerson());
  await page.goto('/feed');
  await page.getByLabel('New post').fill('A draft.');
  const refused = await page.evaluate(() =>
    ['dragover', 'drop'].map((type) => {
      const data = new DataTransfer();
      data.items.add(new File(['x'], 'notes.txt', { type: 'text/plain' }));
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: data });
      return !document.querySelector('footer')?.dispatchEvent(event);
    }),
  );
  expect(refused).toEqual([true, true]);
  await expect(page.getByLabel('Image description')).toHaveCount(0);
});
