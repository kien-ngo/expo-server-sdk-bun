import { spyOn } from 'bun:test';

const expoOrigin = 'https://exp.host';

export type RecordedRequest = {
  method: string;
  /** The URL that the client asked for. */
  url: string;
  headers: Headers;
  /** The body as it was sent, before any decompression. */
  rawBody: Buffer;
  /** The parsed body, after the decompression that `Content-Encoding` calls for. */
  body: any;
};

type Reply = { status: number; body: string; delay: number };

/**
 * A local HTTP server that stands in for the Expo push service, so the tests cover what really goes
 * over the wire. Requests to https://exp.host are sent to it instead; any other request fails.
 */
export class MockExpoServer implements Disposable {
  readonly requests: RecordedRequest[] = [];
  /** The largest number of requests that were being handled at the same time. */
  maxConcurrentRequests = 0;

  private concurrentRequests = 0;
  private readonly replies: Reply[] = [];
  private readonly server = Bun.serve({ port: 0, fetch: (request) => this.handle(request) });
  private readonly fetchSpy;

  constructor() {
    const originalFetch = globalThis.fetch;
    this.fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(((
      input: string,
      init?: RequestInit,
    ) => {
      if (!input.startsWith(`${expoOrigin}/`)) {
        throw new Error(`Unexpected request to ${input}`);
      }
      return originalFetch(input.replace(expoOrigin, this.server.url.origin), init);
    }) as typeof fetch);
  }

  /** The options that the client passed to its last call to `fetch`. */
  get lastFetchOptions(): BunFetchRequestInit | undefined {
    return this.fetchSpy.mock.lastCall?.[1] as BunFetchRequestInit | undefined;
  }

  get lastRequest(): RecordedRequest {
    const request = this.requests.at(-1);
    if (!request) {
      throw new Error('The server has not received a request');
    }
    return request;
  }

  /** Queues the response to one request. A body that is not a string is sent as JSON. */
  reply(status: number, body: unknown, { delay = 0 } = {}): this {
    this.replies.push({
      status,
      body: typeof body === 'string' ? body : JSON.stringify(body),
      delay,
    });
    return this;
  }

  [Symbol.dispose](): void {
    this.fetchSpy.mockRestore();
    void this.server.stop(true);
  }

  private async handle(request: Request): Promise<Response> {
    this.concurrentRequests++;
    this.maxConcurrentRequests = Math.max(this.maxConcurrentRequests, this.concurrentRequests);
    try {
      const rawBody = Buffer.from(await request.arrayBuffer());
      this.requests.push({
        method: request.method,
        url: expoOrigin + new URL(request.url).pathname,
        headers: request.headers,
        rawBody,
        body: JSON.parse(decompress(rawBody, request.headers.get('Content-Encoding'))),
      });

      const reply = this.replies.shift();
      if (!reply) {
        return new Response('The test did not queue a reply for this request', { status: 500 });
      }
      await Bun.sleep(reply.delay);
      return new Response(reply.body, { status: reply.status });
    } finally {
      this.concurrentRequests--;
    }
  }
}

function decompress(body: Buffer<ArrayBuffer>, encoding: string | null): string {
  switch (encoding) {
    case null:
      return body.toString();
    case 'zstd':
      return Bun.zstdDecompressSync(body).toString();
    default:
      throw new Error(`Unexpected Content-Encoding: ${encoding}`);
  }
}
