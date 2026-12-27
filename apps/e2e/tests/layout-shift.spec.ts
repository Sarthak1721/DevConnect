import { expect, test, type Visit } from '../support/fixtures.ts';
import type { Person } from '../support/people.ts';
import { makeWorld } from '../support/world.ts';

// Chrome only (playwright.config.ts): the other browsers don't report layout shifts.
// Nothing may jump while a page arrives slowly: slow 4G, and a processor four times slower than this one.
test.describe.configure({ timeout: 120_000 });

const FONTS = '/_next/static/media/*.woff2';

type Shift = { value: number; what: string };

async function shiftsOf({ page, context }: Visit, path: string): Promise<Shift[]> {
  await context.addInitScript(() => {
    const shifts: Shift[] = [];
    Object.assign(window, { shifts });
    type LayoutShift = PerformanceEntry & {
      value: number;
      hadRecentInput: boolean;
      sources: { node: Node | null }[];
    };
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as LayoutShift[]) {
        if (entry.hadRecentInput) continue;
        // Which elements jumped, so that a red test says where to look.
        const what = entry.sources.map(({ node }) =>
          node instanceof Element ? `${node.tagName} ${node.textContent.slice(0, 30)}` : 'text',
        );
        shifts.push({ value: entry.value, what: what.join(', ') });
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 150,
    downloadThroughput: 1_600_000 / 8,
    uploadThroughput: 750_000 / 8,
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  // Our fonts at full speed, so that they are there before the first text. After it, chance would decide: any name
  // can take one line more in one font than in the other. The last test here looks at that moment.
  await page.route(FONTS, async (route) => route.fulfill({ response: await route.fetch() }));
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  return page.evaluate(() => (window as unknown as { shifts: Shift[] }).shifts);
}

for (const [device, viewport] of [
  ['a phone', { width: 412, height: 823 }],
  ['a wide screen', { width: 1280, height: 800 }],
] as const) {
  test(`nothing jumps while a page loads, on ${device}`, async ({ newPerson, signedIn, visit }) => {
    const { ada, bob, postId } = await makeWorld(newPerson);
    const pages: [string, Person | null][] = [
      ['/feed', bob],
      [`/p/${postId}`, bob],
      [`/p/${postId}`, null],
      [`/u/${ada.username}`, null],
      ['/explore', null],
      [`/u/${ada.username}/followers`, ada],
      [`/search?q=${ada.username}&type=people`, null],
    ];
    for (const [path, person] of pages) {
      await test.step(`${path}, ${person ? 'signed in' : 'signed out'}`, async () => {
        // A new browser each time: a first visit, with nothing in the cache.
        const visited = await (person ? signedIn(person, { viewport }) : visit({ viewport }));
        const shifts = await shiftsOf(visited, path);
        const sum = shifts.reduce((total, { value }) => total + value, 0);
        expect(sum, `${path}: ${JSON.stringify(shifts)}`).toBeLessThan(0.05);
        await visited.page.close();
      });
    }
  });
}

// Until our font arrives the text stands in Arial, or on Linux in a twin of it (globals.css). Were that one wider or
// narrower, lines would break at other words, and the whole page would jump.
test('before our font arrives, text is as wide as in our font', async ({ visit }) => {
  const { page } = await visit();
  let letIn = () => {};
  const waiting = new Promise<void>((resolve) => (letIn = resolve));
  await page.route(FONTS, async (route) => {
    await waiting;
    await route.continue();
  });
  const widths = () =>
    page.evaluate(() =>
      ['400', '800'].map((weight) => {
        const line = document.createElement('span');
        line.textContent = 'A home for developers to show their work';
        Object.assign(line.style, {
          position: 'absolute',
          whiteSpace: 'nowrap',
          fontWeight: weight,
        });
        document.body.append(line);
        const { width } = line.getBoundingClientRect();
        line.remove();
        return width;
      }),
    );

  await page.goto('/', { waitUntil: 'commit' });
  await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint').length);
  const [text = 0, heading = 0] = await widths();
  letIn();
  await page.evaluate(() => document.fonts.ready);
  const [ourText = 0, ourHeading = 0] = await widths();
  expect(ourText, 'our font has arrived').not.toBe(text);
  // Within 5 %.
  expect(text / ourText, 'width of normal text').toBeCloseTo(1, 1);
  expect(heading / ourHeading, 'width of a heading').toBeCloseTo(1, 1);
});
