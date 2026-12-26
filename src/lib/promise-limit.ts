/**
 * Limits how many promise-returning functions run at the same time.
 *
 * Ported from promise-limit 2.7.0 (ISC, Tim Macfarlane): https://github.com/featurist/promise-limit
 */

export interface Limit {
  /**
   * Runs `fn` as soon as fewer than `concurrency` calls are outstanding, and settles the way `fn`
   * does. Functions start in the order in which they were passed.
   */
  <T>(fn: () => T | Promise<T>): Promise<T>;

  /**
   * Maps an array with `mapper` within the limit. When a call to `mapper` rejects, the result
   * rejects with the same reason and `mapper` is not called for the items that have not started.
   */
  map<T, U>(
    items: readonly T[],
    mapper: (value: T, index: number, items: readonly T[]) => U | Promise<U>,
  ): Promise<U[]>;

  /** The number of functions waiting to start. */
  readonly queue: number;
}

/**
 * Returns a function that runs at most `concurrency` calls at a time. `0` or `undefined` means no
 * limit.
 */
export function promiseLimit(concurrency?: number): Limit {
  const limit = concurrency || Infinity;
  const waiting: (() => void)[] = [];
  let outstanding = 0;

  async function run<T>(fn: () => T | Promise<T>): Promise<T> {
    outstanding++;
    try {
      // Promise.try turns a synchronous throw into a rejection, so a long queue of functions that
      // throw is worked off in separate microtasks instead of one deep recursion
      return await Promise.try(fn);
    } finally {
      outstanding--;
      waiting.shift()?.();
    }
  }

  function limited<T>(fn: () => T | Promise<T>): Promise<T> {
    if (outstanding < limit) {
      return run(fn);
    }
    return new Promise<T>((resolve) => {
      waiting.push(() => resolve(run(fn)));
    });
  }

  async function map<T, U>(
    items: readonly T[],
    mapper: (value: T, index: number, items: readonly T[]) => U | Promise<U>,
  ): Promise<U[]> {
    let failed = false;
    return await Promise.all(
      items.map((item, index) =>
        limited(async (): Promise<U> => {
          if (failed) {
            // Promise.all has already rejected, so nobody sees this value
            return undefined as U;
          }
          try {
            return await mapper(item, index, items);
          } catch (error) {
            failed = true;
            throw error;
          }
        }),
      ),
    );
  }

  return Object.defineProperty(Object.assign(limited, { map }), 'queue', {
    get: () => waiting.length,
  }) as Limit;
}
