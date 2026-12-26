/**
 * Retries a function that returns a promise, with exponential backoff.
 *
 * Ported from promise-retry 2.0.1 (MIT, IndigoUnited):
 * https://github.com/IndigoUnited/node-promise-retry
 */
import { errCode } from './err-code.ts';
import { operation as createOperation, type OperationOptions } from './retry.ts';

/** Throws, to make `promiseRetry` try again. `error` is the reason if no retries are left. */
export type Retry = (error?: unknown) => never;

export type RetryableFunction<T> = (retry: Retry, attempt: number) => T | Promise<T>;

/**
 * Calls `fn` until it settles without calling `retry`, or until the retries are used up, in which
 * case the promise rejects with the error last given to `retry`.
 */
export function promiseRetry<T>(fn: RetryableFunction<T>, options?: OperationOptions): Promise<T>;
export function promiseRetry<T>(options: OperationOptions, fn: RetryableFunction<T>): Promise<T>;
export function promiseRetry<T>(
  first: RetryableFunction<T> | OperationOptions,
  second?: RetryableFunction<T> | OperationOptions,
): Promise<T> {
  const [fn, options] = (typeof first === 'function' ? [first, second] : [second, first]) as [
    RetryableFunction<T>,
    OperationOptions | undefined,
  ];
  const operation = createOperation(options);

  return new Promise<T>((resolve, reject) => {
    operation.attempt(async (attempt) => {
      try {
        resolve(await fn(retry, attempt));
      } catch (error) {
        if (!isRetryError(error)) {
          reject(error);
        } else if (!operation.retry(toError(error.retried))) {
          reject(error.retried);
        }
      }
    });
  });
}

function retry(error?: unknown): never {
  throw errCode(new Error('Retrying'), 'EPROMISERETRY', {
    // `retry` can be called again with the error that it threw itself
    retried: isRetryError(error) ? error.retried : error,
  });
}

function isRetryError(error: unknown): error is { retried: unknown } {
  return (
    error instanceof Error &&
    'code' in error &&
    error.code === 'EPROMISERETRY' &&
    Object.hasOwn(error, 'retried')
  );
}

/** The retry operation takes a missing error as success, so it always needs one. */
function toError(error: unknown): Error {
  return (error as Error) || new Error();
}
