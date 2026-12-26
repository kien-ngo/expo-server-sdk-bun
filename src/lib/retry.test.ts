// Ported from https://github.com/tim-kos/node-retry/tree/master/test/integration
import { describe, expect, jest, spyOn, test } from 'bun:test';
import { RetryOperation, type RetryOperationOptions } from './retry-operation.ts';
import { operation, timeouts, wrap, type OperationOptions } from './retry.ts';

/** Attempts until `stopAt`, or until no retries are left, and returns the attempt numbers. */
function attemptAll(op: RetryOperation, error: Error, stopAt = Infinity): Promise<number[]> {
  const attempts: number[] = [];
  return new Promise((resolve) => {
    op.attempt((attempt) => {
      attempts.push(attempt);
      if (attempt >= stopAt || !op.retry(error)) {
        resolve(attempts);
      }
    });
  });
}

/** Replaces timers with ones that `fn` can inspect and fire by hand. */
function withTimers(fn: (timers: FakeTimer[]) => void): void {
  const timers: FakeTimer[] = [];
  const setTimeoutSpy = spyOn(globalThis, 'setTimeout').mockImplementation(((
    callback: () => void,
    delay: number,
  ) => {
    const timer: FakeTimer = { callback, delay, unref: jest.fn() };
    timers.push(timer);
    return timer;
  }) as any);
  const clearTimeoutSpy = spyOn(globalThis, 'clearTimeout').mockImplementation(((
    timer?: FakeTimer,
  ) => {
    if (timer) {
      timer.cleared = true;
    }
  }) as any);

  try {
    fn(timers);
  } finally {
    setTimeoutSpy.mockRestore();
    clearTimeoutSpy.mockRestore();
  }
}

type FakeTimer = {
  callback: () => void;
  delay: number;
  unref: ReturnType<typeof jest.fn>;
  cleared?: boolean;
};

describe('timeouts', () => {
  test('default values', () => {
    const result = timeouts();
    expect(result).toHaveLength(10);
    expect(result.slice(0, 3)).toEqual([1000, 2000, 4000]);
  });

  test('default values with randomize', () => {
    const minTimeout = 5000;
    const result = timeouts({ minTimeout, randomize: true });
    expect(result).toHaveLength(10);
    expect(result[0]).toBeGreaterThanOrEqual(minTimeout);
    expect(result).toEqual(result.toSorted((a, b) => a - b));
  });

  test('passed timeouts are used', () => {
    const list = [1000, 2000, 3000];
    expect(timeouts(list)).toEqual(list);
    expect(timeouts(list)).not.toBe(list);
  });

  test('timeouts are within boundaries', () => {
    for (const timeout of timeouts({ minTimeout: 1000, maxTimeout: 10_000 })) {
      expect(timeout).toBeWithin(1000, 10_001);
    }
  });

  test('timeouts are incremental', () => {
    const result = timeouts();
    expect(result.every((timeout, i) => i === 0 || timeout > result[i - 1]!)).toBe(true);
  });

  test('timeouts are incremental for factors less than one', () => {
    expect(timeouts({ retries: 3, factor: 0.5 })).toEqual([250, 500, 1000]);
  });

  test('retries', () => {
    expect(timeouts({ retries: 2 })).toHaveLength(2);
  });

  // Not in the original suite
  test('minTimeout cannot be greater than maxTimeout', () => {
    expect(() => timeouts({ minTimeout: 2, maxTimeout: 1 })).toThrow(
      'minTimeout is greater than maxTimeout',
    );
  });

  test('a minTimeout of 0 still backs off', () => {
    expect(timeouts({ minTimeout: 0, retries: 3 })).toEqual([1, 2, 4]);
  });

  test('infinite retries make a finite list', () => {
    expect(timeouts({ retries: Infinity })).toEqual(timeouts());
  });
});

describe('retrying forever', () => {
  const modes: RetryOperationOptions[] = [
    { forever: true },
    { forever: true, consistentOperationTimeouts: false },
    { forever: true, consistentOperationTimeouts: true },
  ];

  function expectDelays(op: RetryOperation, delays: number[]): void {
    withTimers((timers) => {
      const attempts: number[] = [];
      op.attempt((attempt) => attempts.push(attempt));
      for (let i = 0; i < 4; i++) {
        expect(op.retry(new Error('foo'))).toBe(true);
        timers[i]!.callback();
      }
      op.stop();

      expect(timers.map(({ delay }) => delay)).toEqual(delays);
      expect(attempts).toEqual([1, 2, 3, 4, 5]);
    });
  }

  test.each(modes)('repeats the last timeout with %j', (options) => {
    expectDelays(new RetryOperation([1, 2], options), [1, 2, 2, 2]);
    expectDelays(operation({ ...options, retries: 2, minTimeout: 1 }), [1, 2, 2, 2]);
  });

  test('supports the legacy boolean signature', () => {
    expectDelays(new RetryOperation([1, 2], true), [1, 2, 2, 2]);
  });

  // Not in the original suite
  test('infinite retries are the same as forever', () => {
    expectDelays(operation({ retries: Infinity, minTimeout: 5, maxTimeout: 5 }), [5, 5, 5, 5]);
  });

  test('retries at once when there are no timeouts', () => {
    expectDelays(new RetryOperation([], { forever: true }), [0, 0, 0, 0]);
  });

  test('uses the first timeout, until it is stopped', async () => {
    const op = operation({ retries: 0, minTimeout: 1, maxTimeout: 1, forever: true });
    const attempts = await new Promise<number>((resolve) => {
      op.attempt((attempt) => {
        if (attempt === 10) {
          op.stop();
        }
        if (!op.retry(new Error('foo'))) {
          resolve(attempt);
        }
      });
    });
    expect(attempts).toBe(10);
  });

  test('keeps only the last error', async () => {
    const error = new Error('some error');
    const op = operation({ retries: 3, minTimeout: 1, forever: true });
    expect(await attemptAll(op, error, 6)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(op.attempts()).toBe(6);
    expect(op.mainError()).toBe(error);
    expect(op.errors()).toEqual([error]);
  });

  test('waits for the timeout when there are no retries', async () => {
    const delay = 20;
    const op = operation({ retries: null, forever: true, minTimeout: delay, maxTimeout: delay });
    const start = performance.now();
    await attemptAll(op, new Error('some error'), 4);
    // Timers count in whole milliseconds
    expect(performance.now() - start).toBeGreaterThanOrEqual(delay * 3 - 3);
  });
});

describe('operation timeout', () => {
  const factories: [string, (options: OperationOptions) => RetryOperation][] = [
    ['operation()', (options) => operation(options)],
    ['new RetryOperation()', (options) => new RetryOperation([1], options)],
  ];
  const cases = factories.flatMap(([name, create]) =>
    [undefined, false, true].flatMap((consistent) =>
      [false, true].map((unref) => ({ name, create, consistent, unref })),
    ),
  );

  test.each(cases)(
    '$name with consistentOperationTimeouts $consistent and unref $unref',
    ({ create, consistent, unref }) => {
      withTimers((timers) => {
        const op = create({
          retries: 1,
          minTimeout: 1,
          unref,
          consistentOperationTimeouts: consistent,
        });
        const attempts: number[] = [];
        const timeoutArguments: unknown[][] = [];
        const timeoutReceivers: unknown[] = [];
        const retryResults: boolean[] = [];

        op.attempt((attempt) => attempts.push(attempt), {
          timeout: 10,
          cb(...args) {
            timeoutArguments.push(args);
            timeoutReceivers.push(this);
            retryResults.push(op.retry(new Error('timeout')));
          },
        });

        expect(timers[0]!.delay).toBe(10);
        timers[0]!.callback();
        expect(timers[0]!.cleared).toBe(true);
        expect(timers[1]!.delay).toBe(1);
        timers[1]!.callback();
        expect(timers[2]!.delay).toBe(10);
        timers[2]!.callback();

        expect(attempts).toEqual([1, 2]);
        expect(timeoutArguments).toEqual(consistent ? [[1], [2]] : [[], [2]]);
        expect(timeoutReceivers).toEqual([op, op]);
        expect(retryResults).toEqual([true, false]);
        expect(timers.map((timer) => timer.unref.mock.calls.length)).toEqual(
          unref ? [consistent ? 1 : 0, 1, 1] : [0, 0, 0],
        );
      });
    },
  );

  test.each([
    { consistent: false, unref: false, output: 'timeout\n' },
    { consistent: false, unref: true, output: 'timeout\n' },
    { consistent: true, unref: false, output: 'timeout\n' },
    { consistent: true, unref: true, output: '' },
  ])(
    'process lifetime with consistentOperationTimeouts $consistent and unref $unref',
    async ({ consistent, unref, output }) => {
      const script = `
        import { operation } from ${JSON.stringify(`${import.meta.dir}/retry.ts`)};
        operation({ unref: ${unref}, consistentOperationTimeouts: ${consistent} })
          .attempt(() => {}, { timeout: 20, cb: () => console.log('timeout') });`;
      const child = Bun.spawn([process.execPath, '-e', script], { timeout: 5000 });
      expect(await new Response(child.stdout).text()).toBe(output);
      expect(await child.exited).toBe(0);
    },
  );
});

describe('retry operation', () => {
  const error = new Error('some error');
  const otherError = new Error('some other error');

  /** An operation to which `errors` have been given. */
  function failedOperation(errors: Error[]): RetryOperation {
    const op = new RetryOperation([]);
    errors.forEach((e) => op.retry(e));
    return op;
  }

  test('retry', async () => {
    const op = operation([1, 2, 3]);
    expect(await attemptAll(op, error)).toEqual([1, 2, 3, 4]);
    expect(op.attempts()).toBe(4);
    expect(op.mainError()).toBe(error);
  });

  test('reset', async () => {
    const op = operation([1, 2, 3]);
    for (let run = 0; run < 3; run++) {
      expect(await attemptAll(op, error)).toEqual([1, 2, 3, 4]);
      expect(op.attempts()).toBe(4);
      op.reset();
    }
  });

  test('errors', () => {
    expect(failedOperation([error, otherError]).errors()).toEqual([error, otherError]);
  });

  test('mainError returns the most frequent error', () => {
    expect(failedOperation([error, otherError, error]).mainError()).toBe(error);
  });

  test('mainError returns the last error on equal count', () => {
    expect(failedOperation([error, otherError]).mainError()).toBe(otherError);
  });

  test('stop', async () => {
    const op = operation([1, 2, 3]);
    const attempts = await new Promise<number>((resolve) => {
      op.attempt((attempt) => {
        if (attempt === 2) {
          op.stop();
        }
        if (!op.retry(error)) {
          resolve(attempt);
        }
      });
    });
    expect(attempts).toBe(2);
    expect(op.mainError()).toBe(error);
  });

  test('errors are preserved when maxRetryTime is exceeded', async () => {
    const op = operation({ minTimeout: 1, maxRetryTime: 30 });
    op.attempt(() => {});
    expect(op.retry(error)).toBe(true);
    await Bun.sleep(35);
    expect(op.retry(error)).toBe(false);
    expect(op.mainError()).toBe(error);
    expect(op.errors().map(({ message }) => message)).toEqual([
      'RetryOperation timeout occurred',
      'some error',
      'some error',
    ]);
  });

  // Not in the original suite
  test('has no main error before anything fails', () => {
    expect(operation().mainError()).toBeNull();
  });

  test('does not retry without an error', () => {
    expect(operation().retry()).toBe(false);
  });

  test('stop cancels a retry that is already scheduled', async () => {
    const op = operation([1]);
    const fn = jest.fn(() => {});
    op.attempt(fn);
    expect(op.retry(error)).toBe(true);
    op.stop();
    await Bun.sleep(10);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('wrap', () => {
  const getLib = (): Record<string, any> => ({ fn1() {}, fn2() {}, fn3() {}, notAFunction: 1 });
  const wrappedNames = (lib: Record<string, any>) =>
    Object.keys(lib).filter((name) => lib[name].name === 'retryWrapper');

  test('wraps all methods', () => {
    const lib = getLib();
    wrap(lib);
    expect(wrappedNames(lib)).toEqual(['fn1', 'fn2', 'fn3']);
    expect(lib['notAFunction']).toBe(1);
  });

  test('wraps inherited methods', () => {
    const lib: Record<string, any> = Object.create(getLib());
    wrap(lib);
    expect(Object.keys(lib)).toEqual(['fn1', 'fn2', 'fn3']);
  });

  test('wraps all methods with options', () => {
    const lib = getLib();
    wrap(lib, { retries: 2 });
    expect(wrappedNames(lib)).toEqual(['fn1', 'fn2', 'fn3']);
    expect(lib['fn1'].options.retries).toBe(2);
    expect(lib['fn2'].options.retries).toBe(2);
    expect(lib['fn3'].options.retries).toBe(2);
  });

  test('wraps the named methods', () => {
    const lib = getLib();
    wrap(lib, ['fn2', 'fn3']);
    expect(wrappedNames(lib)).toEqual(['fn2', 'fn3']);
  });

  test('wraps the named methods with options', () => {
    const lib = getLib();
    wrap(lib, { retries: 2 }, ['fn2', 'fn3']);
    expect(wrappedNames(lib)).toEqual(['fn2', 'fn3']);
    expect(lib['fn2'].options.retries).toBe(2);
    expect(lib['fn3'].options.retries).toBe(2);
  });

  test('runs a wrapped method without error', () => {
    const method = jest.fn((_a: number, _b: number, callback: Function) => callback());
    const lib: Record<string, any> = { method };
    wrap(lib);
    const callback = jest.fn();
    lib['method'](1, 2, callback);
    expect(method).toHaveBeenCalledWith(1, 2, expect.any(Function));
    expect(callback).toHaveBeenCalledTimes(1);
  });

  test('runs several wrapped methods, each with its own implementation', () => {
    const fn1 = jest.fn((_a: number, callback: Function) => callback(null, 'one'));
    const fn2 = jest.fn((_a: number, callback: Function) => callback(null, 'two'));
    const lib: Record<string, any> = { fn1, fn2 };
    wrap(lib, {}, ['fn1', 'fn2']);
    const callback = jest.fn();
    lib['fn1'](1, callback);
    lib['fn2'](2, callback);
    expect(fn1).toHaveBeenCalledWith(1, expect.any(Function));
    expect(fn2).toHaveBeenCalledWith(2, expect.any(Function));
    expect(callback.mock.calls).toEqual([
      [null, 'one'],
      [null, 'two'],
    ]);
  });

  test('runs a wrapped method with an error', async () => {
    const method = jest.fn((callback: Function) => callback(new Error('Some error')));
    const lib: Record<string, any> = { method };
    wrap(lib, { retries: 1, minTimeout: 1 });
    const called = Promise.withResolvers<Error>();
    const callback = jest.fn(called.resolve);
    lib['method'](callback);
    expect(callback).not.toHaveBeenCalled();
    expect(await called.promise).toEqual(new Error('Some error'));
    expect(method).toHaveBeenCalledTimes(2);
  });
});
