// Ported from https://github.com/IndigoUnited/node-promise-retry/blob/master/test/test.js
import { describe, expect, it } from 'bun:test';
import { promiseRetry } from './promise-retry.ts';

// The original suite waits for the default timeout of one second between attempts
const fast = { factor: 1, minTimeout: 1 };

describe('promise-retry', () => {
  it('should call fn again if retry was called', async () => {
    let count = 0;
    const value = await promiseRetry(async (retry) => {
      count += 1;
      await Bun.sleep(1);
      if (count <= 2) {
        retry(new Error('foo'));
      }
      return 'final';
    }, fast);

    expect(value).toBe('final');
    expect(count).toBe(3);
  });

  it('should call fn with the attempt number', async () => {
    const attempts: number[] = [];
    const value = await promiseRetry(async (retry, attempt) => {
      attempts.push(attempt);
      await Bun.sleep(1);
      if (attempt <= 2) {
        retry(new Error('foo'));
      }
      return 'final';
    }, fast);

    expect(value).toBe('final');
    expect(attempts).toEqual([1, 2, 3]);
  });

  it('should not retry on fulfillment if retry was not called', async () => {
    let count = 0;
    const value = await promiseRetry(async () => {
      count += 1;
      await Bun.sleep(1);
      return 'final';
    });

    expect(value).toBe('final');
    expect(count).toBe(1);
  });

  it('should not retry on rejection if retry was not called', async () => {
    let count = 0;
    const promise = promiseRetry(async () => {
      count += 1;
      await Bun.sleep(1);
      throw new Error('foo');
    });

    await expect(promise).rejects.toThrow('foo');
    expect(count).toBe(1);
  });

  it('should not retry on rejection if nr of retries is 0', async () => {
    let count = 0;
    const promise = promiseRetry(
      (retry) => {
        count += 1;
        return Promise.reject(new Error('foo')).catch(retry);
      },
      { retries: 0 },
    );

    await expect(promise).rejects.toThrow('foo');
    expect(count).toBe(1);
  });

  it('should reject the promise if the retries were exceeded', async () => {
    let count = 0;
    const promise = promiseRetry(
      (retry) => {
        count += 1;
        return Promise.reject(new Error('foo')).catch(retry);
      },
      { ...fast, retries: 2 },
    );

    await expect(promise).rejects.toThrow('foo');
    expect(count).toBe(3);
  });

  it('should pass options to the underlying retry module', async () => {
    let count = 0;
    const promise = promiseRetry(
      async (retry) => {
        if (count < 2) {
          count += 1;
          retry(new Error('foo'));
        }
        return 'final';
      },
      { ...fast, retries: 1 },
    );

    await expect(promise).rejects.toThrow('foo');
  });

  it('should convert direct fulfillments into promises', async () => {
    expect(await promiseRetry(() => 'final', fast)).toBe('final');
  });

  it('should convert direct rejections into promises', async () => {
    const promise = promiseRetry(() => {
      throw new Error('foo');
    }, fast);
    await expect(promise).rejects.toThrow('foo');
  });

  it('should not crash on undefined rejections', async () => {
    const rejectionOf = (promise: Promise<unknown>) =>
      promise.then(
        () => 'should not succeed',
        (error: unknown) => ({ error }),
      );

    const thrown = promiseRetry(
      () => {
        throw undefined;
      },
      { ...fast, retries: 1 },
    );
    expect(await rejectionOf(thrown)).toEqual({ error: undefined });

    const retried = promiseRetry((retry) => retry(), { ...fast, retries: 1 });
    expect(await rejectionOf(retried)).toEqual({ error: undefined });
  });

  it('should retry if retry() was called with undefined', async () => {
    let count = 0;
    const value = await promiseRetry(async (retry) => {
      count += 1;
      if (count <= 2) {
        retry();
      }
      return 'final';
    }, fast);

    expect(value).toBe('final');
    expect(count).toBe(3);
  });

  it('should work with several retries in the same chain', async () => {
    let count = 0;
    const promise = promiseRetry(
      async (retry) => {
        count += 1;
        try {
          return retry(new Error('foo'));
        } catch (error) {
          return retry(error);
        }
      },
      { ...fast, retries: 1 },
    );

    await expect(promise).rejects.toThrow('foo');
    expect(count).toBe(2);
  });

  it('should allow options to be passed first', async () => {
    let count = 0;
    const value = await promiseRetry(fast, async (retry) => {
      count += 1;
      if (count <= 2) {
        retry(new Error('foo'));
      }
      return 'final';
    });

    expect(value).toBe('final');
    expect(count).toBe(3);
  });
});
