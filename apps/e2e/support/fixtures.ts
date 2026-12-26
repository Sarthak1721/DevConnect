import {
  type APIRequestContext,
  type BrowserContext,
  type BrowserContextOptions,
  expect,
  type Page,
  test as base,
} from '@playwright/test';
import { ADDRESS_HEADER } from '../servers/addresses.ts';
import { type Person, register, signIn, somebody, someAddress } from './people.ts';
import { watch } from './safety-net.ts';

export type Visit = { page: Page; context: BrowserContext; address: string };
type OpenVisit = (options?: BrowserContextOptions) => Promise<Visit>;
type AllowConsole = (pattern: RegExp) => void;

type Fixtures = {
  /** Requests without a browser, from an address of their own. */
  newRequests: () => Promise<APIRequestContext>;
  /** Somebody with an account, made through the real API. */
  newPerson: (firstName?: string) => Promise<Person>;
  /** Every browser of the test, and what they complained about. */
  browsers: { open: OpenVisit; allowConsole: AllowConsole };
  /** A browser of its own (cookies, address), signed out, watched by the safety net. */
  visit: OpenVisit;
  /** The same, signed in. */
  signedIn: (person: Person, options?: BrowserContextOptions) => Promise<Visit>;
  /** Lets a red console line pass. Only for a test that causes that error on purpose. */
  allowConsole: AllowConsole;
};

export const test = base.extend<Fixtures>({
  newRequests: async ({ playwright }, use) => {
    const opened: APIRequestContext[] = [];
    await use(async () => {
      const request = await playwright.request.newContext({
        extraHTTPHeaders: { [ADDRESS_HEADER]: someAddress() },
      });
      opened.push(request);
      return request;
    });
    await Promise.all(opened.map((request) => request.dispose()));
  },

  newPerson: async ({ newRequests }, use) => {
    await use(async (firstName) => {
      const person = somebody(firstName);
      await register(await newRequests(), person);
      return person;
    });
  },

  browsers: async ({ browser }, use) => {
    const problems: string[] = [];
    const allowed: RegExp[] = [];
    const opened: BrowserContext[] = [];
    await use({
      allowConsole: (pattern) => void allowed.push(pattern),
      open: async (options) => {
        const address = someAddress();
        // Playwright adds what the config says about the browser: size, address of the site, …
        const context = await browser.newContext({
          ...options,
          extraHTTPHeaders: { [ADDRESS_HEADER]: address },
        });
        opened.push(context);
        await watch(context, problems, allowed);
        return { page: await context.newPage(), context, address };
      },
    });
    await Promise.all(opened.map((context) => context.close()));
    expect(problems, 'what the browser complained about').toEqual([]);
  },

  visit: async ({ browsers }, use) => use(browsers.open),
  allowConsole: async ({ browsers }, use) => use(browsers.allowConsole),

  signedIn: async ({ visit }, use) => {
    await use(async (person, options) => {
      const visited = await visit(options);
      // The login's cookies land in the browser context: it is signed in from its first page on.
      await signIn(visited.context.request, person);
      return visited;
    });
  },
});

export { expect };
