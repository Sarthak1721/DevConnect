import type { Request } from '@playwright/test';
import { expect, test, type Visit } from '../support/fixtures.ts';
import type { Person } from '../support/people.ts';
import { signedInAs } from '../support/steps.ts';
import { makeWorld, publicPages, signedInPages, type SitePage } from '../support/world.ts';

// Chrome only (playwright.config.ts): the other browsers don't report layout shifts.
// Nothing may jump while a page arrives slowly: slow 4G, and a processor four times slower than this one.
test.describe.configure({ timeout: 120_000 });

const FONTS = '/_next/static/media/*.woff2';

type Shift = { value: number; what: string };

async function shiftsOf(
  { page, context }: Visit,
  { path, ready }: SitePage,
  person: Person | null,
): Promise<Shift[]> {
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
  // Playwright's "networkidle" can come too early: while a slow processor starts the page, nothing is asked for yet.
  const open = new Set<Request>();
  let lastEnd = 0;
  const ended = (request: Request) => {
    open.delete(request);
    lastEnd = performance.now();
  };
  page.on('request', (request) => open.add(request));
  page.on('requestfinished', ended);
  page.on('requestfailed', ended);

  await page.goto(path);
  if (person) await expect(signedInAs(page, person)).toBeVisible();
  await expect(ready(page)).toBeVisible();
  await expect.poll(() => open.size === 0 && performance.now() - lastEnd > 500).toBe(true);
  return page.evaluate(() => (window as unknown as { shifts: Shift[] }).shifts);
}

for (const [device, viewport] of [
  ['a phone', { width: 412, height: 823 }],
  ['a wide screen', { width: 1280, height: 800 }],
] as const) {
  test(`nothing jumps while a page loads, on ${device}`, async ({ newPerson, signedIn, visit }) => {
    const world = await makeWorld(newPerson);
    const { ada, bob, postId } = world;
    const sites = [...publicPages(world), ...signedInPages];
    const pages: [string, Person | null][] = [
      ['/feed', bob],
      [`/p/${postId}`, bob],
      [`/p/${postId}`, null],
      [`/u/${ada.username}`, null],
      [`/u/${ada.username}`, ada],
      ['/explore', null],
      [`/u/${ada.username}/followers`, ada],
      [`/search?q=${ada.username}&type=people`, null],
    ];
    for (const [path, person] of pages) {
      await test.step(`${path}, ${person ? 'signed in' : 'signed out'}`, async () => {
        // A new browser each time: a first visit, with nothing in the cache.
        const visited = await (person ? signedIn(person, { viewport }) : visit({ viewport }));
        const site = sites.find((one) => one.path === path);
        if (!site) throw new Error(`support/world.ts doesn't have ${path}`);
        const shifts = await shiftsOf(visited, site, person);
        const sum = shifts.reduce((total, { value }) => total + value, 0);
        expect(sum, `${path}: ${JSON.stringify(shifts)}`).toBeLessThan(0.05);
        await visited.page.close();
      });
    }
  });
}

// The post can arrive before its comments. Their placeholder stands below the post's, which is one window high: it
// would jump up when that one goes.
test('while a post loads, there is no placeholder for its comments yet', async ({
  newPerson,
  visit,
}) => {
  const { postId } = await makeWorld(newPerson);
  // Without JavaScript the page stays as it first arrives.
  const { page } = await visit({ javaScriptEnabled: false });
  await page.goto(`/p/${postId}`);
  await expect(page.getByText(/^Loading posts… /)).toBeVisible();
  await expect(page.getByLabel('Loading comments')).toBeAttached();
  await expect(page.getByLabel('Loading comments')).toBeHidden();
});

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
  const measure = () =>
    page.evaluate(() => {
      const ours = getComputedStyle(document.documentElement).getPropertyValue('--font-next-latin');
      const widthAt = (fontWeight: string) => {
        const line = document.createElement('span');
        line.textContent = 'A home for developers to show their work';
        // Large: GitHub's machine puts every letter on a whole pixel, and in small text that alone can be 5 %.
        const fontSize = '100px';
        Object.assign(line.style, {
          position: 'absolute',
          whiteSpace: 'nowrap',
          fontSize,
          fontWeight,
        });
        document.body.append(line);
        const { width } = line.getBoundingClientRect();
        line.remove();
        return width;
      };
      return {
        inOurFont: document.fonts.check(`100px ${ours}`),
        text: widthAt('400'),
        heading: widthAt('800'),
      };
    });

  await page.goto('/', { waitUntil: 'commit' });
  await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint').length);
  const before = await measure();
  letIn();
  await page.evaluate(() => document.fonts.ready);
  const after = await measure();
  expect([before.inOurFont, after.inOurFont]).toEqual([false, true]);
  // Within 5 %.
  expect(before.text / after.text, 'width of normal text').toBeCloseTo(1, 1);
  expect(before.heading / after.heading, 'width of a heading').toBeCloseTo(1, 1);
});
