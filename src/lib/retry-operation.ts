/**
 * A single operation that is retried after each of a list of timeouts.
 *
 * Ported from node-retry (MIT, Tim Koschützki and Felix Geisendörfer), commit 05e9050 of
 * 2026-11-26: https://github.com/tim-kos/node-retry
 */

export type RetryOperationOptions = {
  /** Keeps retrying with the last timeout once all of them are used. Default: false. */
  forever?: boolean | undefined;
  /** Lets the process exit while a retry is pending. Default: false. */
  unref?: boolean | undefined;
  /** The most milliseconds that all attempts may take together. Default: `Infinity`. */
  maxRetryTime?: number | undefined;
  /**
   * Treats the operation timeout of the first attempt like those of the retries: its callback gets
   * the attempt number, and `unref` applies to it. Default: false.
   */
  consistentOperationTimeouts?: boolean | undefined;
};

type AttemptFunction = (attempt: number) => unknown;

export type OperationTimeout = {
  /** Milliseconds after which `cb` is called if the attempt is still running. */
  timeout?: number;
  cb?: (this: RetryOperation, attempt?: number) => void;
};

export class RetryOperation {
  private readonly originalTimeouts: readonly number[];
  private timeouts: number[];
  private readonly options: RetryOperationOptions;
  private repeatedTimeout: number | undefined;
  private fn: AttemptFunction | undefined;
  private errorList: Error[] = [];
  private attemptCount = 1;
  private operationStart = 0;
  private operationTimeout: OperationTimeout = {};
  private operationTimer: NodeJS.Timeout | undefined;
  private retryTimer: NodeJS.Timeout | undefined;

  /** `options` can also be a boolean that stands for `forever`. */
  constructor(timeouts: readonly number[], options: RetryOperationOptions | boolean = {}) {
    this.originalTimeouts = [...timeouts];
    this.timeouts = [...timeouts];
    this.options = typeof options === 'boolean' ? { forever: options } : options;
    if (this.options.forever) {
      this.repeatedTimeout = timeouts.at(-1) ?? 0;
    }
  }

  /** Makes the operation ready to be attempted again from the start. */
  reset(): void {
    this.attemptCount = 1;
    this.timeouts = [...this.originalTimeouts];
  }

  /** Cancels a pending retry and allows no more of them. */
  stop(): void {
    clearTimeout(this.operationTimer);
    clearTimeout(this.retryTimer);
    this.timeouts = [];
    this.repeatedTimeout = undefined;
  }

  /**
   * Schedules another attempt if there is an error and retries are left, and returns whether it
   * did.
   */
  retry(error?: Error | null): boolean {
    clearTimeout(this.operationTimer);

    if (!error) {
      return false;
    }

    this.errorList.push(error);
    if (Date.now() - this.operationStart >= (this.options.maxRetryTime || Infinity)) {
      this.errorList.unshift(new Error('RetryOperation timeout occurred'));
      return false;
    }

    let timeout = this.timeouts.shift();
    if (timeout === undefined) {
      if (this.repeatedTimeout === undefined) {
        return false;
      }
      // Only keep the last error, or the list would grow forever
      this.errorList = [error];
      timeout = this.repeatedTimeout;
    }

    this.retryTimer = setTimeout(() => {
      this.attemptCount++;
      this.startOperationTimer(this.attemptCount, this.options.unref);
      this.fn?.(this.attemptCount);
    }, timeout);
    if (this.options.unref) {
      this.retryTimer.unref();
    }

    return true;
  }

  /** Calls `fn` now, and again after each successful call to `retry`. */
  attempt(fn: AttemptFunction, operationTimeout: OperationTimeout = {}): void {
    this.fn = fn;
    this.operationTimeout = { ...this.operationTimeout, ...operationTimeout };

    if (this.options.consistentOperationTimeouts) {
      this.startOperationTimer(this.attemptCount, this.options.unref);
    } else {
      this.startOperationTimer(undefined, false);
    }

    this.operationStart = Date.now();
    fn(this.attemptCount);
  }

  /** The errors given to `retry`, in order. */
  errors(): Error[] {
    return this.errorList;
  }

  /** The number of the current attempt, starting at 1. */
  attempts(): number {
    return this.attemptCount;
  }

  /** The most frequent error by message, or the later one of several that are equally frequent. */
  mainError(): Error | null {
    const counts = new Map<string, number>();
    let mainError: Error | null = null;
    let mainErrorCount = 0;

    for (const error of this.errorList) {
      const count = (counts.get(error.message) ?? 0) + 1;
      counts.set(error.message, count);

      if (count >= mainErrorCount) {
        mainError = error;
        mainErrorCount = count;
      }
    }

    return mainError;
  }

  private startOperationTimer(attempt: number | undefined, unref: boolean | undefined): void {
    const { cb, timeout } = this.operationTimeout;
    if (!cb) {
      return;
    }
    this.operationTimer = setTimeout(() => {
      if (attempt === undefined) {
        cb.call(this);
      } else {
        cb.call(this, attempt);
      }
    }, timeout);
    if (unref) {
      this.operationTimer.unref();
    }
  }
}
