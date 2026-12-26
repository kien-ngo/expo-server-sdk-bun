/**
 * Retries failed operations with exponential backoff.
 *
 * Ported from node-retry (MIT, Tim Koschützki and Felix Geisendörfer), commit 05e9050 of
 * 2026-11-26: https://github.com/tim-kos/node-retry
 */
import { RetryOperation, type RetryOperationOptions } from './retry-operation.ts';

export type TimeoutsOptions = {
  /** How many times to retry. `Infinity` is the same as `forever`. Default: 10. */
  retries?: number | null;
  /** The exponential factor. Default: 2. */
  factor?: number;
  /** Milliseconds before the first retry. Default: 1000. */
  minTimeout?: number;
  /** The most milliseconds between two retries. Default: `Infinity`. */
  maxTimeout?: number;
  /** Multiplies each timeout by a random factor between 1 and 2. Default: false. */
  randomize?: boolean;
};

export type OperationOptions = TimeoutsOptions & RetryOperationOptions;

const defaultTimeouts = {
  retries: 10,
  factor: 2,
  minTimeout: 1000,
  maxTimeout: Infinity,
  randomize: false,
};

/** Creates a retry operation from backoff options, or from a list of timeouts in milliseconds. */
export function operation(options: OperationOptions | readonly number[] = {}): RetryOperation {
  if (isTimeoutList(options)) {
    return new RetryOperation(timeouts(options));
  }
  const { forever, retries, unref, maxRetryTime, consistentOperationTimeouts } = options;
  return new RetryOperation(timeouts(options), {
    forever: forever || retries === Infinity,
    unref,
    maxRetryTime,
    consistentOperationTimeouts,
  });
}

/** Returns the milliseconds to wait before each retry, in ascending order. */
export function timeouts(options: OperationOptions | readonly number[] = {}): number[] {
  if (isTimeoutList(options)) {
    return [...options];
  }

  const resolved = { ...defaultTimeouts, ...options };
  if (resolved.minTimeout > resolved.maxTimeout) {
    throw new Error('minTimeout is greater than maxTimeout');
  }

  // The last timeout repeats when retrying forever, so infinite retries need only a finite list.
  // (node-retry loops until it runs out of memory here.)
  const count = resolved.retries === Infinity ? defaultTimeouts.retries : (resolved.retries ?? 0);

  const result: number[] = [];
  for (let attempt = 0; attempt < count; attempt++) {
    result.push(createTimeout(attempt, resolved));
  }
  if (options.forever && !result.length) {
    result.push(createTimeout(0, resolved));
  }

  return result.sort((a, b) => a - b);
}

/** Returns the milliseconds to wait before the retry with this index. */
export function createTimeout(
  attempt: number,
  options: Required<Omit<TimeoutsOptions, 'retries'>>,
): number {
  const random = options.randomize ? Math.random() + 1 : 1;
  const timeout = Math.round(
    random * Math.max(options.minTimeout, 1) * Math.pow(options.factor, attempt),
  );
  return Math.min(timeout, options.maxTimeout);
}

type Method = (...args: any[]) => unknown;

/**
 * Replaces methods that take a Node-style callback as their last argument with versions that retry.
 * Wraps every method of `obj` unless `methods` names the ones to wrap.
 */
export function wrap(obj: object, methods?: readonly string[]): void;
export function wrap(
  obj: object,
  options: OperationOptions | undefined,
  methods?: readonly string[],
): void;
export function wrap(
  obj: object,
  optionsOrMethods?: OperationOptions | readonly string[],
  methodNames?: readonly string[],
): void {
  const target = obj as Record<string, Method>;
  const [options, names] = isMethodList(optionsOrMethods)
    ? [undefined, optionsOrMethods]
    : [optionsOrMethods, methodNames];

  // Object.keys would leave out inherited methods
  const allNames: string[] = [];
  for (const name in target) {
    allNames.push(name);
  }

  for (const name of names ?? allNames) {
    const original = target[name];
    if (typeof original !== 'function') {
      continue;
    }

    function retryWrapper(...args: any[]): void {
      const op = operation(options);
      const callback: Method = args.pop();

      op.attempt(() => {
        original!.call(target, ...args, function (this: unknown, err?: Error, ...results: any[]) {
          if (op.retry(err)) {
            return;
          }
          callback.call(this, err ? op.mainError() : err, ...results);
        });
      });
    }
    target[name] = Object.assign(retryWrapper, { options });
  }
}

function isTimeoutList(
  options: OperationOptions | readonly number[],
): options is readonly number[] {
  return Array.isArray(options);
}

function isMethodList(
  options: OperationOptions | readonly string[] | undefined,
): options is readonly string[] {
  return Array.isArray(options);
}
