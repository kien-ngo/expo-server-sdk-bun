/**
 * Adds a `code` and other properties to an error.
 *
 * Ported from err-code 3.0.0 (MIT, IndigoUnited): https://github.com/IndigoUnited/js-err-code
 */

type ErrorProps = Record<string, unknown>;

export function errCode<E extends object, P extends ErrorProps>(err: E, props: P): E & P;
export function errCode<E extends object, C extends string, P extends ErrorProps = {}>(
  err: E,
  code: C,
  props?: P,
): E & P & { code: C };
export function errCode(
  err: { message?: unknown; stack?: unknown },
  code: string | ErrorProps,
  props: ErrorProps = {},
): object {
  if (!err || typeof err === 'string') {
    throw new TypeError('Please pass an Error to err-code');
  }

  const extensions: ErrorProps = typeof code === 'object' ? { ...code } : { ...props };
  if (typeof code === 'string' && code) {
    extensions['code'] = code;
  }

  try {
    return assign(err, extensions);
  } catch {
    // The error is frozen or has read-only fields: carry it over to a new object that shares its
    // prototype chain, so `instanceof` still works
    return assign(Object.create(Object.getPrototypeOf(err)), {
      ...extensions,
      message: err.message,
      stack: err.stack,
    });
  }
}

function assign(target: object, props: ErrorProps): object {
  for (const [key, value] of Object.entries(props)) {
    Object.defineProperty(target, key, { value, enumerable: true, configurable: true });
  }
  return target;
}
