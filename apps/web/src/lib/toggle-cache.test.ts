import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { idsOfKey, postStateKeys } from './post-states-api';
import { refetchMissingStates } from './toggle-cache';

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const stops: (() => void)[] = [];

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  client.clear();
});

/** A post-states query on screen; waits until its first request has settled. */
async function onScreen(ids: string[], request: () => Promise<string>) {
  const observer = new QueryObserver(client, {
    queryKey: postStateKeys.page('u1', ids),
    queryFn: request,
    staleTime: Infinity,
  });
  stops.push(observer.subscribe(() => undefined));
  await vi.waitFor(() => expect(observer.getCurrentResult().isFetched).toBe(true));
  return observer;
}

const refetchFor = (id: string) =>
  refetchMissingStates(client, postStateKeys.all('u1'), (key) => idsOfKey(key).includes(id));

describe('refetchMissingStates', () => {
  it('asks again for an entry whose request failed, and waits for the answer', async () => {
    const request = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValue('liked');
    const observer = await onScreen(['p1', 'p2'], request);
    expect(observer.getCurrentResult().isError).toBe(true);

    await refetchFor('p1');

    expect(request).toHaveBeenCalledTimes(2);
    expect(observer.getCurrentResult().data).toBe('liked');
  });

  it('keeps reporting isFetched while asking again, so the button stays on screen', async () => {
    const request = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('down'));
    const observer = await onScreen(['p1'], request);
    request.mockReturnValueOnce(new Promise(() => undefined)); // never answers

    void refetchFor('p1');

    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(observer.getCurrentResult()).toMatchObject({ isError: false, isFetched: true });
  });

  it('leaves entries with data alone, and entries of other posts', async () => {
    const answered = vi.fn(() => Promise.resolve('state'));
    const otherFailed = vi.fn(() => Promise.reject(new Error('down')));
    await onScreen(['p1'], answered);
    await onScreen(['p9'], otherFailed);

    await refetchFor('p1');

    expect(answered).toHaveBeenCalledTimes(1);
    expect(otherFailed).toHaveBeenCalledTimes(1);
  });
});
