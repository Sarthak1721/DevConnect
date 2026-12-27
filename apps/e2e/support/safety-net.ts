import { readFile } from 'node:fs/promises';
import type { BrowserContext } from '@playwright/test';

const PHOTO = new URL('../fixtures/photo.jpg', import.meta.url);

/** The two places our pages load pictures from (apps/web/src/lib/security-headers.ts). */
const PICTURE_HOSTS = ['res.cloudinary.com', 'avatars.githubusercontent.com'];
const THIS_MACHINE = ['localhost', '127.0.0.1'];

const POLICY_VIOLATION = 'Policy violation:';

/** The browser's own red line about a 4xx answer. Those are normal: a wrong password is a 401. */
const REFUSED_REQUEST = /^Failed to load resource: the server responded with a status of 4\d\d\b/;

/**
 * Firefox's line about a font that was still on its way when the test left the page: 2152398850 is
 * NS_BINDING_ABORTED, "somebody cut it off". A font that is missing or refused has another number.
 */
const FONT_CUT_OFF = /downloadable font: download failed .* status=2152398850 /;

/**
 * Watches every page of a browser context, also the ones that open later. What it writes into `problems`
 * fails the test at its end (fixtures.ts), so no test has to remember to look.
 */
export async function watch(
  context: BrowserContext,
  problems: string[],
  allowed: readonly RegExp[],
): Promise<void> {
  await context.addInitScript((prefix) => {
    // Firefox hands an error object over as "JSHandle@object". Written out here, the test can say what it was.
    const write = console.error.bind(console);
    console.error = (...values: unknown[]) => {
      write(
        ...values.map((value) =>
          value instanceof Error
            ? `${value.name}: ${value.message}\n${value.stack ?? ''}`.trimEnd()
            : value,
        ),
      );
    };
    document.addEventListener('securitypolicyviolation', (event) => {
      console.error(`${prefix} ${event.violatedDirective} refused ${event.blockedURI}`);
    });
  }, POLICY_VIOLATION);

  context.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (REFUSED_REQUEST.test(text) || FONT_CUT_OFF.test(text)) return;
    // Allowing a network error must not hide a policy violation.
    if (!text.startsWith(POLICY_VIOLATION) && allowed.some((pattern) => pattern.test(text))) return;
    problems.push(`Console, on ${message.page()?.url() ?? 'a page'}: ${text}`);
  });

  context.on('weberror', (error) => {
    problems.push(`Uncaught, on ${error.page()?.url() ?? 'a page'}: ${error.error().message}`);
  });

  await context.route(
    // WebKit also reports the preview of a chosen picture (blob:), which never leaves the page.
    (url) => url.protocol !== 'blob:' && !THIS_MACHINE.includes(url.hostname),
    async (route) => {
      const url = new URL(route.request().url());
      if (PICTURE_HOSTS.includes(url.hostname) && route.request().resourceType() === 'image') {
        await route.fulfill({ contentType: 'image/jpeg', body: await readFile(PHOTO) });
        return;
      }
      problems.push(`A request left this machine: ${url.origin}${url.pathname}`);
      await route.abort();
    },
  );
}
