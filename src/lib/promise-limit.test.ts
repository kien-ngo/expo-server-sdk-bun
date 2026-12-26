// Ported from https://github.com/featurist/promise-limit/blob/master/test/spec.js
import { beforeEach, describe, expect, it } from 'bun:test';
import { promiseLimit, type Limit } from './promise-limit.ts';

const times = <T>(count: number, fn: (index: number) => T): T[] =>
  Array.from({ length: count }, (_, index) => fn(index));

describe('promise-limit', () => {
  let outstanding = 0;
  let maxOutstanding = 0;

  beforeEach(() => {
    outstanding = 0;
    maxOutstanding = 0;
  });

  async function wait(text: string, ms: number): Promise<string> {
    outstanding++;
    maxOutstanding = Math.max(maxOutstanding, outstanding);
    await Bun.sleep(ms);
    outstanding--;
    return text;
  }

  const runJobs = (limit: Limit, count: number) =>
    Promise.all(times(count, (i) => limit(() => wait(`job ${i + 1}`, 10))));

  it('limits the number of outstanding calls to a function', async () => {
    await runJobs(promiseLimit(5), 9);
    expect(maxOutstanding).toBe(5);
  });

  it("doesn't limit if the number outstanding is the limit", async () => {
    await runJobs(promiseLimit(5), 5);
    expect(maxOutstanding).toBe(5);
  });

  it("doesn't limit if the number outstanding less than the limit", async () => {
    await runJobs(promiseLimit(5), 4);
    expect(maxOutstanding).toBe(4);
  });

  it('returns the results from each job', async () => {
    expect(await runJobs(promiseLimit(5), 9)).toEqual(times(9, (i) => `job ${i + 1}`));
  });

  it('returns a rejected promise if the function throws an error', async () => {
    const promise = promiseLimit(5)(() => {
      throw new Error('uh oh');
    });
    expect(promise).toBeInstanceOf(Promise);
    await expect(promise).rejects.toThrow('uh oh');
  });

  it('should fulfil or reject when the function fulfils or rejects', async () => {
    const limit = promiseLimit(2);

    async function rejectOdd(n: number): Promise<string> {
      if (n % 2 === 0) {
        return `${n} is even`;
      }
      throw new Error(`${n} is odd`);
    }

    const results = await Promise.all(
      [1, 2, 3, 4, 5, 6].map((n) =>
        limit(() => rejectOdd(n)).then(
          (result) => `pass: ${result}`,
          (error: Error) => `fail: ${error.message}`,
        ),
      ),
    );
    expect(results).toEqual([
      'fail: 1 is odd',
      'pass: 2 is even',
      'fail: 3 is odd',
      'pass: 4 is even',
      'fail: 5 is odd',
      'pass: 6 is even',
    ]);
  });

  describe('no limit', () => {
    it.each([0, undefined])("doesn't limit if the limit is %p", async (concurrency) => {
      const limit = promiseLimit(concurrency);
      await runJobs(limit, 9);
      expect(maxOutstanding).toBe(9);

      maxOutstanding = 0;
      await limit.map(
        times(9, (i) => i),
        (i) => wait(`job ${i + 1}`, 10),
      );
      expect(maxOutstanding).toBe(9);
    });
  });

  describe('map', () => {
    async function failsAt1(n: number): Promise<string> {
      if (n === 1) {
        throw new Error(`rejecting number ${n}`);
      }
      return `accepting number ${n}`;
    }
    const resolvesAll = async (n: number) => `accepting number ${n}`;
    const allAccepted = times(4, (i) => `accepting number ${i}`);

    it('returns all results when all are resolved', async () => {
      expect(await promiseLimit(2).map([0, 1, 2, 3], resolvesAll)).toEqual(allAccepted);
    });

    it('returns first failure when one fails', async () => {
      await expect(promiseLimit(2).map([0, 1, 2, 3], failsAt1)).rejects.toThrow(
        'rejecting number 1',
      );
    });

    it('limiter can still be used after map with failure', async () => {
      const limit = promiseLimit(2);
      await expect(limit.map([0, 1, 2, 3], failsAt1)).rejects.toThrow('rejecting number 1');
      expect(await limit.map([0, 1, 2, 3], resolvesAll)).toEqual(allAccepted);
    });

    // Not in the original suite
    it('does not call the mapper again after a failure', async () => {
      const limit = promiseLimit(1);
      const called: number[] = [];
      const result = limit.map([0, 1, 2, 3], async (n) => {
        called.push(n);
        return await failsAt1(n);
      });
      await expect(result).rejects.toThrow('rejecting number 1');
      await limit(() => undefined); // Runs after everything that map queued
      expect(called).toEqual([0, 1]);
    });

    it('passes the item, index and items to the mapper', async () => {
      const items = ['a', 'b'];
      const args = await promiseLimit(1).map(items, (...mapperArgs) => mapperArgs);
      expect(args).toEqual([
        ['a', 0, items],
        ['b', 1, items],
      ]);
    });
  });

  describe('large numbers of tasks failing', () => {
    it("doesn't exceed stack size when an error is thrown", async () => {
      const result = promiseLimit(2).map(
        times(1000, (i) => i),
        (n) => {
          throw new Error(`argh: ${n}`);
        },
      );
      await expect(result).rejects.toThrow('argh: 0');
    });

    it("doesn't exceed stack size when an error is rejected", async () => {
      const result = promiseLimit(2).map(
        times(1000, (i) => i),
        (n) => Promise.reject(new Error(`argh: ${n}`)),
      );
      await expect(result).rejects.toThrow('argh: 0');
    });

    // Not in the original suite: the original never settles here
    it("doesn't exceed stack size when many queued functions throw", async () => {
      const limit = promiseLimit(1);
      const first = limit(() => Bun.sleep(1));
      const failures = times(50_000, (i) =>
        limit(() => {
          throw new Error(`argh: ${i}`);
        }),
      );
      const results = await Promise.allSettled([first, ...failures]);
      expect(results.filter(({ status }) => status === 'rejected')).toHaveLength(50_000);
      expect(results.at(-1)).toMatchObject({ reason: new Error('argh: 49999') });
    });
  });

  describe('queue length', () => {
    it('updates the queue length when there are more jobs than there is concurrency', async () => {
      const limit = promiseLimit(2);

      const one = limit(() => wait('one', 10));
      expect(limit.queue).toBe(0);
      const two = limit(() => wait('two', 30));
      expect(limit.queue).toBe(0);
      const three = limit(() => wait('three', 100));
      expect(limit.queue).toBe(1);
      const four = limit(() => wait('four', 10));
      expect(limit.queue).toBe(2);

      await one;
      expect(limit.queue).toBe(1);
      await two;
      expect(limit.queue).toBe(0);
      await Promise.all([three, four]);
    });
  });

  // From test/memoryUsageSpec.js
  it("doesn't use too much memory", async () => {
    const limit = promiseLimit(5);
    let maxMemory = 0;
    await Promise.all(
      times(1000, () =>
        limit(async () => {
          await Bun.sleep(1);
          const array = new Uint8Array(8 * 1024 * 1024);
          maxMemory = Math.max(maxMemory, process.memoryUsage().heapUsed);
          expect(array).toBeTruthy();
        }),
      ),
    );
    expect(maxMemory).toBeLessThan(2000 * 1024 * 1024);
  }, 20_000);
});
