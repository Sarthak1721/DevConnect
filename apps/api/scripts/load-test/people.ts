import { Agent, type IncomingHttpHeaders, request } from 'node:http';
import { text } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  apiSuccessSchema,
  authSessionSchema,
  listMetaSchema,
  postStateSchema,
} from '@devconnect/shared';
import { z } from 'zod';

// What people do on DevConnect, as the API sees it: the requests that the web app sends for each step.

/** The mark on everything the load test stores, so that it can be found and deleted again. */
export const MARK = 'devconnect-load-test';

const REQUEST_TIMEOUT_MS = 30_000;
/** Between two things a person does. */
const PAUSE_MS = { min: 5_000, max: 15_000 };

const SEARCHES = ['postgres query', 'react hooks', 'rust', 'docker', 'typescript', 'redis caching'];

/** What we need from a post, in the feed, on a profile and among search results. */
const postsSchema = apiSuccessSchema(
  z.array(z.object({ id: z.string(), author: z.object({ username: z.string() }) })),
).extend({ meta: listMetaSchema });
const statesSchema = apiSuccessSchema(z.array(postStateSchema));
const sessionSchema = apiSuccessSchema(authSessionSchema);

type ListedPost = z.infer<typeof postsSchema>['data'][number];

export type Person = {
  id: string;
  /** Every person has an address of their own, as the limits per address expect. */
  address: string;
  accessToken: string;
  refreshToken: string;
  posts: ListedPost[];
  nextCursor: string | null;
  /** Not liked by this person, as far as the last list said. */
  unliked: string[];
  /** Liked by this script, so it may take the like back. */
  likedHere: string[];
};

export type Measured = { startedAt: number; ms: number; failure: string | null };

/** The API gave no answer, or the wrong one. It's recorded already; the person carries on. */
class RequestFailed extends Error {}

export class Api {
  readonly #agent = new Agent({ keepAlive: true });
  readonly #origin: string;
  readonly #headers: Record<string, string>;
  readonly #record: (result: Measured) => void;
  readonly #unanswered = new Map<symbol, number>();

  constructor(origin: string, headers: Record<string, string>, record: (result: Measured) => void) {
    this.#origin = origin;
    this.#headers = headers;
    this.#record = record;
  }

  get openConnections(): number {
    return [this.#agent.sockets, this.#agent.freeSockets]
      .flatMap((byHost) => Object.values(byHost))
      .reduce((sum, sockets) => sum + (sockets?.length ?? 0), 0);
  }

  /** Is a request that began before this moment still without its answer? */
  isWaitingFrom(moment: number): boolean {
    return [...this.#unanswered.values()].some((startedAt) => startedAt < moment);
  }

  close(): void {
    this.#agent.destroy();
  }

  /** Sends one request, records how long the whole answer took, and returns it. */
  async send(
    person: Person,
    method: string,
    path: string,
    { body, cookie }: { body?: object; cookie?: string } = {},
  ): Promise<{ headers: IncomingHttpHeaders; json: unknown }> {
    const startedAt = performance.now();
    const key = Symbol();
    this.#unanswered.set(key, startedAt);
    let failure: string | null = null;
    try {
      const { status, headers, content } = await this.#exchange(person, method, path, body, cookie);
      if (status >= 200 && status < 300) {
        return { headers, json: content === '' ? null : JSON.parse(content) };
      }
      failure = `status ${status}`;
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    } finally {
      // Without the query: it isn't needed to find the problem.
      const what = failure && `${method} ${path.split('?')[0]}: ${failure}`;
      this.#record({ startedAt, ms: performance.now() - startedAt, failure: what });
      this.#unanswered.delete(key);
    }
    throw new RequestFailed();
  }

  #exchange(person: Person, method: string, path: string, body?: object, cookie?: string) {
    const payload = body && JSON.stringify(body);
    return new Promise<{ status: number; headers: IncomingHttpHeaders; content: string }>(
      (resolve, reject) => {
        const req = request(`${this.#origin}/api/v1${path}`, {
          method,
          agent: this.#agent,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          headers: {
            ...this.#headers,
            'User-Agent': MARK,
            'X-Forwarded-For': person.address,
            ...(cookie === undefined
              ? { Authorization: `Bearer ${person.accessToken}` }
              : { Cookie: cookie }),
            ...(payload !== undefined && {
              'Content-Type': 'application/json',
              'Content-Length': String(Buffer.byteLength(payload)),
            }),
          },
        });
        req.on('error', reject);
        req.on('response', (res) => {
          text(res).then(
            (content) => resolve({ status: res.statusCode ?? 0, headers: res.headers, content }),
            reject,
          );
        });
        req.end(payload);
      },
    );
  }
}

function pick<T>(list: readonly T[]): T | undefined {
  return list[Math.floor(Math.random() * list.length)];
}

const threeInTen = () => Math.random() < 0.3;

/** The likes and counts of the posts just shown: the lists themselves don't know who is looking. */
async function readStates(api: Api, person: Person, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const { json } = await api.send(person, 'GET', `/users/me/post-states?ids=${ids.join(',')}`);
  const { data } = statesSchema.parse(json);
  person.unliked = data.filter((state) => !state.liked).map((state) => state.postId);
}

async function readPosts(api: Api, person: Person, path: string): Promise<void> {
  const { json } = await api.send(person, 'GET', path);
  const { data, meta } = postsSchema.parse(json);
  person.posts = data;
  person.nextCursor = meta.nextCursor;
}

const statesOfList = (api: Api, person: Person) =>
  readStates(
    api,
    person,
    person.posts.map((post) => post.id),
  );

async function feed(api: Api, person: Person): Promise<void> {
  await readPosts(api, person, '/feed');
  await statesOfList(api, person);
}

async function loadMore(api: Api, person: Person): Promise<void> {
  // Only the feed's cursor: a search leaves none behind (see search).
  if (person.nextCursor === null) return feed(api, person);
  await readPosts(api, person, `/feed?cursor=${person.nextCursor}`);
  await statesOfList(api, person);
}

/** Next.js answers most visits to a post from its cache; every third one or so reaches the API. */
async function openPost(api: Api, person: Person): Promise<void> {
  const post = pick(person.posts);
  if (!post) return feed(api, person);
  if (threeInTen()) {
    await api.send(person, 'GET', `/posts/${post.id}`);
    await api.send(person, 'GET', `/posts/${post.id}/comments`);
  }
  await readStates(api, person, [post.id]);
}

async function openProfile(api: Api, person: Person): Promise<void> {
  const username = pick(person.posts)?.author.username;
  if (username === undefined) return feed(api, person);
  if (threeInTen()) await api.send(person, 'GET', `/users/${username}`);
  await readPosts(api, person, `/users/${username}/posts`);
  person.nextCursor = null;
  await Promise.all([
    api.send(person, 'GET', `/users/me/follow-states?usernames=${username}`),
    statesOfList(api, person),
  ]);
}

async function likeOrUnlike(api: Api, person: Person): Promise<void> {
  const liked = person.likedHere.pop();
  if (liked !== undefined) {
    await api.send(person, 'DELETE', `/posts/${liked}/like`);
    return;
  }
  const postId = pick(person.unliked);
  if (postId === undefined) return feed(api, person);
  await api.send(person, 'PUT', `/posts/${postId}/like`);
  person.likedHere.push(postId);
  person.unliked = person.unliked.filter((id) => id !== postId);
}

async function search(api: Api, person: Person): Promise<void> {
  const q = encodeURIComponent(pick(SEARCHES) ?? '');
  await readPosts(api, person, `/search/posts?q=${q}`);
  person.nextCursor = null;
  await statesOfList(api, person);
}

async function reload(api: Api, person: Person): Promise<void> {
  const cookie = `dc_rt=${person.refreshToken}`;
  const { headers, json } = await api.send(person, 'POST', '/auth/refresh', { cookie });
  person.accessToken = sessionSchema.parse(json).data.accessToken;
  const line = headers['set-cookie']?.find((value) => value.startsWith('dc_rt='));
  if (line !== undefined) person.refreshToken = line.slice('dc_rt='.length).split(';')[0] ?? '';
  await feed(api, person);
}

async function comment(api: Api, person: Person): Promise<void> {
  const post = pick(person.posts);
  if (!post) return feed(api, person);
  await api.send(person, 'POST', `/posts/${post.id}/comments`, { body: { content: MARK } });
}

/** In a hundred things people do. */
const ACTIONS: [number, (api: Api, person: Person) => Promise<void>][] = [
  [30, feed],
  [10, loadMore],
  [20, openPost],
  [12, openProfile],
  [12, likeOrUnlike],
  [8, search],
  [6, reload],
  [2, comment],
];

function nextAction(): (typeof ACTIONS)[number][1] {
  let left = Math.random() * 100;
  for (const [share, action] of ACTIONS) {
    left -= share;
    if (left < 0) return action;
  }
  return feed;
}

/** One person: arrives after `delayMs`, then does one thing every 5 to 15 seconds, until told to leave. */
export async function live(
  api: Api,
  person: Person,
  delayMs: number,
  leave: AbortSignal,
): Promise<void> {
  try {
    await sleep(delayMs, undefined, { signal: leave });
    while (!leave.aborted) {
      try {
        await nextAction()(api, person);
      } catch (error) {
        if (!(error instanceof RequestFailed)) throw error;
      }
      const pause = PAUSE_MS.min + Math.random() * (PAUSE_MS.max - PAUSE_MS.min);
      await sleep(pause, undefined, { signal: leave });
    }
  } catch (error) {
    if (!leave.aborted) throw error;
  }
}
