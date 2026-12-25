import type { BrowserContext } from '@playwright/test';
import { PORTS } from '../servers/addresses.ts';

/**
 * What the person does at GitHub: approve as this account, or cancel. Our fake has no page to click on; it
 * reads the choice from the address.
 */
export async function atGithub(
  context: BrowserContext,
  choice: { account: number } | 'cancel',
): Promise<void> {
  await context.route(
    `http://127.0.0.1:${PORTS.github}/login/oauth/authorize?**`,
    async (route) => {
      const url = new URL(route.request().url());
      if (choice === 'cancel') url.searchParams.set('deny', '1');
      else url.searchParams.set('as', String(choice.account));
      await route.continue({ url: url.href });
    },
  );
}
