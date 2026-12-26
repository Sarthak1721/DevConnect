import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
const SIZES = [
  { width: 1280, height: 800 },
  // WCAG 1.4.10: nothing may need scrolling sideways at this width.
  { width: 320, height: 640 },
];

/**
 * What the page shows now, light and dark, wide and narrow: axe finds nothing, and nothing sticks out.
 * All four are looked at before the test fails, so one run shows everything.
 */
export async function expectAccessible(page: Page, state: string): Promise<void> {
  await test.step(state, async () => {
    for (const size of SIZES) {
      await page.setViewportSize(size);
      const [content, screen] = await page.evaluate(() => [
        document.documentElement.scrollWidth,
        document.documentElement.clientWidth,
      ]);
      expect.soft(content, `${state}, ${size.width} px: width of the content`).toBe(screen);

      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme });
        const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
        const found = violations.flatMap(({ id, help, nodes }) =>
          nodes.map((node) => `${id} (${help}): ${node.target.join(' ')}`),
        );
        expect.soft(found, `${state}, ${size.width} px, ${colorScheme}`).toEqual([]);
      }
    }
  });
}
