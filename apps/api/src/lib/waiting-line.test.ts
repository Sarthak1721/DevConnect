import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { LineFullError, WaitingLine } from './waiting-line';

describe('WaitingLine', () => {
  it('never runs two tasks at once, keeps the order and survives a failure', async () => {
    const line = new WaitingLine();
    const log: string[] = [];
    let running = 0;
    const task = (name: string, fail = false) =>
      line.run(async () => {
        running += 1;
        expect(running).toBe(1);
        await sleep(5);
        running -= 1;
        log.push(name);
        if (fail) throw new Error(name);
        return name;
      });

    const results = await Promise.allSettled([task('a'), task('b', true), task('c')]);
    expect(log).toEqual(['a', 'b', 'c']);
    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
  });

  it('runs as many at once as it is told', async () => {
    const line = new WaitingLine({ atOnce: 2 });
    let running = 0;
    let most = 0;
    await Promise.all(
      Array.from({ length: 6 }, () =>
        line.run(async () => {
          running += 1;
          most = Math.max(most, running);
          await sleep(5);
          running -= 1;
        }),
      ),
    );
    expect(most).toBe(2);
  });

  it('with room for 50, refuses the 52nd: one runs, 50 wait', async () => {
    const line = new WaitingLine({ maxWaiting: 50 });
    let open = () => {};
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const accepted = Array.from({ length: 51 }, () => line.run(() => gate));

    await expect(line.run(() => gate)).rejects.toBeInstanceOf(LineFullError);
    open();
    await Promise.all(accepted);
    // Everyone is done, so there is room again.
    await expect(line.run(() => Promise.resolve('ok'))).resolves.toBe('ok');
  });

  it('an error frees the place', async () => {
    const line = new WaitingLine({ maxWaiting: 0 });
    await expect(line.run(() => Promise.reject(new Error('no')))).rejects.toThrow('no');
    await expect(line.run(() => Promise.resolve('ok'))).resolves.toBe('ok');
  });
});
