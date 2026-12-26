import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import packageJson from '../../package.json' with { type: 'json' };
import ExpoClient, {
  Expo,
  type ExpoClientOptions,
  type ExpoPushMessage,
  type ExpoPushTicket,
} from '../ExpoClient.ts';
import { getReceiptsApiUrl, sendApiUrl } from '../ExpoClientValues.ts';
import { MockExpoServer } from './mockExpoServer.ts';

const accessToken = 'foobar';
const mockTickets: ExpoPushTicket[] = [{ status: 'ok', id: crypto.randomUUID() }];
const mockReceipts = { [crypto.randomUUID()]: { status: 'ok' } };

let server: MockExpoServer;

beforeEach(() => {
  server = new MockExpoServer();
});

afterEach(() => {
  server[Symbol.dispose]();
});

function client(options: Partial<ExpoClientOptions> = {}): Expo {
  return new ExpoClient({ accessToken, ...options });
}

/** Returns what a promise rejects with, so that a test can check more than one property. */
async function rejectionOf(promise: Promise<unknown>): Promise<any> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('Expected the promise to reject');
}

test('exports the client by name and as the default', () => {
  expect(ExpoClient).toBe(Expo);
});

describe('sending push notification messages', () => {
  test('resolves with the data from the server response', async () => {
    server.reply(200, { data: mockTickets });
    expect(await client().sendPushNotificationsAsync([{ to: 'one' }])).toEqual(mockTickets);
  });

  test('sends the messages as JSON to the push service', async () => {
    server.reply(200, { data: mockTickets });
    const messages = [{ to: 'one', title: 'Xin chào 🚀', data: { nested: [1, null] } }];
    await client().sendPushNotificationsAsync(messages);

    const { method, url, headers, body } = server.lastRequest;
    expect(method).toBe('POST');
    expect(url).toBe(sendApiUrl);
    expect(url).toBe('https://exp.host/--/api/v2/push/send');
    expect(body).toEqual(messages);
    expect(headers.get('Accept')).toBe('application/json');
    expect(headers.get('Accept-Encoding')).toBe('gzip, deflate');
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(headers.get('Authorization')).toBe(`Bearer ${accessToken}`);
  });

  test('sends the SDK version in the User-Agent header', async () => {
    server.reply(200, { data: mockTickets });
    await client().sendPushNotificationsAsync([{ to: 'one' }]);
    expect(server.lastRequest.headers.get('User-Agent')).toBe(
      `expo-server-sdk-node/${packageJson.version}`,
    );
  });

  test('sends no Authorization header without an access token', async () => {
    server.reply(200, { data: mockTickets });
    await new ExpoClient().sendPushNotificationsAsync([{ to: 'one' }]);
    expect(server.lastRequest.headers.has('Authorization')).toBe(false);
  });

  test('throws an error if the bearer token is invalid', async () => {
    const reply = { error: 'invalid_token', error_description: 'The bearer token is invalid' };
    server.reply(401, reply);
    const error = await rejectionOf(client().sendPushNotificationsAsync([{ to: 'one' }]));
    expect(error.message).toContain('The bearer token is invalid');
    expect(error.statusCode).toBe(401);
    expect(error.errorData).toEqual(reply);
  });

  test('compresses request bodies over 1 KiB with zstd', async () => {
    const messages = [{ to: 'a', body: '🚀 ' + '?'.repeat(1500) }];
    server.reply(200, { data: mockTickets });
    expect(await client().sendPushNotificationsAsync(messages)).toEqual(mockTickets);

    const { headers, rawBody, body } = server.lastRequest;
    expect(headers.get('Content-Encoding')).toBe('zstd');
    expect(body).toEqual(messages);
    expect(rawBody.length).toBeLessThan(JSON.stringify(messages).length);
  });

  test('does not compress request bodies at 1024 characters', async () => {
    const baseLength = JSON.stringify([{ to: 'a', body: '' }]).length;
    const messages = [{ to: 'a', body: '?'.repeat(1024 - baseLength) }];
    expect(JSON.stringify(messages)).toHaveLength(1024);

    server.reply(200, { data: mockTickets });
    await client().sendPushNotificationsAsync(messages);
    expect(server.lastRequest.headers.has('Content-Encoding')).toBe(false);
    expect(server.lastRequest.rawBody.toString()).toBe(JSON.stringify(messages));
  });

  test('sends requests through the proxy when provided', async () => {
    const proxied: { url: string; authorization: string | null }[] = [];
    using proxy = Bun.serve({
      port: 0,
      fetch(request) {
        proxied.push({
          url: request.url,
          authorization: request.headers.get('Proxy-Authorization'),
        });
        return Response.json({ data: mockTickets });
      },
    });

    const viaUrl = client({ proxy: proxy.url.href });
    expect(await viaUrl.sendPushNotificationsAsync([{ to: 'one' }])).toEqual(mockTickets);

    const viaObject = client({
      proxy: { url: proxy.url.href, headers: { 'Proxy-Authorization': 'Bearer secret' } },
    });
    await viaObject.getPushNotificationReceiptsAsync([]).catch(() => {});

    expect(proxied).toEqual([
      { url: expect.stringContaining('/--/api/v2/push/send'), authorization: null },
      { url: expect.stringContaining('/push/getReceipts'), authorization: 'Bearer secret' },
    ]);
    // Nothing went to the push service directly
    expect(server.requests).toBeEmpty();
  });

  test('leaves the proxy to the environment when none is provided', async () => {
    server.reply(200, { data: mockTickets });
    await client().sendPushNotificationsAsync([{ to: 'one' }]);
    expect(server.lastFetchOptions).not.toHaveProperty('proxy');
  });

  test("throws an error when the number of tickets doesn't match the number of messages", async () => {
    server.reply(200, { data: [{}, {}] });
    const error = await rejectionOf(client().sendPushNotificationsAsync([{ to: 'a' }]));
    expect(error.message).toBe('Expected Expo to respond with 1 ticket but got 2');
    expect(error.data).toEqual([{}, {}]);

    server.reply(200, { data: [{}, {}] });
    await expect(client().sendPushNotificationsAsync(Array(3).fill({ to: 'a' }))).rejects.toThrow(
      'Expected Expo to respond with 3 tickets but got 2',
    );
  });

  test('counts every recipient of a message', async () => {
    const data = [{ status: 'ok' }, { status: 'ok' }, { status: 'ok' }];
    server.reply(200, { data });
    const messages = [{ to: ['a', 'b'] }, { to: 'c' }];
    expect(await client().sendPushNotificationsAsync(messages)).toEqual(data as any);
  });

  test.each([{}, { data: null }, { data: { status: 'ok' } }])(
    'throws an error when the response has no list of tickets: %j',
    async (reply) => {
      server.reply(200, reply);
      const error = await rejectionOf(client().sendPushNotificationsAsync([{ to: 'a' }]));
      expect(error.message).toBe(
        'Expected Expo to respond with 1 ticket but received data of another type',
      );
      expect(error.data).toEqual((reply as any).data);
    },
  );

  test('rejects when the push service cannot be reached', async () => {
    server[Symbol.dispose]();
    const fetchSpy = spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unable to connect'));
    try {
      await expect(client().sendPushNotificationsAsync([{ to: 'a' }])).rejects.toThrow(
        'Unable to connect',
      );
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  describe.each([200, 400])('%d response with well-formed API errors', (status) => {
    test('rejects with the error message, code and status code', async () => {
      const code = 'TEST_API_ERROR';
      const message = 'This is a test error';
      server.reply(status, { errors: [{ code, message }] });
      const error = await rejectionOf(client().sendPushNotificationsAsync([]));
      expect(error).toBeInstanceOf(Error);
      expect(error).toMatchObject({ message, code, statusCode: status });
      expect(error).not.toHaveProperty('details');
      expect(error).not.toHaveProperty('serverStack');
      expect(error).not.toHaveProperty('others');
    });
  });

  test('throws an error when a 200 response has an empty list of errors', async () => {
    server.reply(200, { errors: [] });
    await expect(client().sendPushNotificationsAsync([])).rejects.toThrow(
      'Expected at least one error from Expo',
    );
  });

  test.each([
    [200, '<!DOCTYPE html><body>Not JSON</body>'],
    [400, '<!DOCTYPE html><body>Not JSON</body>'],
    [502, ''],
  ])('handles %d HTTP responses that are not JSON: %j', async (statusCode, errorText) => {
    server.reply(statusCode, errorText);
    const error = await rejectionOf(client().sendPushNotificationsAsync([]));
    expect(error.message).toBe(
      `Expo responded with an error with status code ${statusCode}: ${errorText}`,
    );
    expect(error).toMatchObject({ statusCode, errorText });
  });

  test.each([{ clowntown: true }, { errors: [] }, { errors: 'oops' }, null])(
    'handles non-200 HTTP responses with arbitrary JSON: %j',
    async (reply) => {
      server.reply(400, reply);
      const error = await rejectionOf(client().sendPushNotificationsAsync([]));
      expect(error.message).toStartWith('Expo responded with an error with status code 400');
      expect(error.statusCode).toBe(400);
      expect(error.errorData).toEqual(reply);
    },
  );

  test('handles well-formed API responses with multiple errors and extra details', async () => {
    const errors = [
      {
        code: 'TEST_API_ERROR',
        message: 'This is a test error',
        details: { __debug: 'test debug information' },
        stack:
          'Error: This is a test error\n' +
          '    at SomeServerModule.method (SomeServerModule.js:131:20)',
      },
      { code: 'SYSTEM_ERROR', message: 'This is another error' },
    ];
    server.reply(400, { errors });

    const error = await rejectionOf(client().sendPushNotificationsAsync([]));
    expect(error).toMatchObject({
      message: errors[0]!.message,
      code: errors[0]!.code,
      details: errors[0]!.details,
      serverStack: errors[0]!.stack,
      statusCode: 400,
    });
    expect(error.others).toHaveLength(1);
    expect(error.others[0]).toBeInstanceOf(Error);
    expect(error.others[0]).toMatchObject({
      message: 'This is another error',
      code: 'SYSTEM_ERROR',
    });
  });

  describe('429 Too Many Requests', () => {
    const code = 'RATE_LIMIT_ERROR';
    const message = 'Rate limit exceeded';
    const errors = [{ code, message }];

    test('rejects with the API error when all retries fail', async () => {
      server.reply(429, { errors }).reply(429, { errors }).reply(429, { errors });
      const error = await rejectionOf(
        client({ retryMinTimeout: 1 }).sendPushNotificationsAsync([]),
      );
      expect(error).toMatchObject({ message, code, statusCode: 429 });
      expect(server.requests).toHaveLength(3);
    });

    test('resolves with the data response when the second try succeeds', async () => {
      const data = [{ status: 'ok' }, { status: 'ok' }] as ExpoPushTicket[];
      server.reply(429, { errors }).reply(200, { data });
      const messages = [{ to: 'a' }, { to: 'b' }];
      expect(await client({ retryMinTimeout: 1 }).sendPushNotificationsAsync(messages)).toEqual(
        data,
      );
      expect(server.requests.map(({ body }) => body)).toEqual([messages, messages]);
    });

    test('waits for retryMinTimeout, then twice as long', async () => {
      server.reply(429, { errors }).reply(429, { errors }).reply(200, { data: [] });
      const start = performance.now();
      await client({ retryMinTimeout: 30 }).sendPushNotificationsAsync([]);
      // Timers count in whole milliseconds
      expect(performance.now() - start).toBeGreaterThanOrEqual(30 + 60 - 2);
    });

    test('does not retry other errors', async () => {
      server.reply(500, { errors });
      await rejectionOf(client({ retryMinTimeout: 1 }).sendPushNotificationsAsync([]));
      expect(server.requests).toHaveLength(1);
    });
  });

  describe('concurrent requests', () => {
    async function send(options: Partial<ExpoClientOptions>, count: number): Promise<void> {
      const expo = client(options);
      for (let i = 0; i < count; i++) {
        server.reply(200, { data: mockTickets }, { delay: 20 });
      }
      await Promise.all(
        Array.from({ length: count }, () => expo.sendPushNotificationsAsync([{ to: 'a' }])),
      );
      expect(server.requests).toHaveLength(count);
    }

    test('are limited to 6 by default', async () => {
      await send({}, 10);
      expect(server.maxConcurrentRequests).toBe(6);
    });

    test('are limited to maxConcurrentRequests', async () => {
      await send({ maxConcurrentRequests: 2 }, 5);
      expect(server.maxConcurrentRequests).toBe(2);
    });

    test('free their place when they fail', async () => {
      const expo = client({ maxConcurrentRequests: 1 });
      server.reply(500, 'oops').reply(200, { data: mockTickets });
      const results = await Promise.allSettled([
        expo.sendPushNotificationsAsync([{ to: 'a' }]),
        expo.sendPushNotificationsAsync([{ to: 'b' }]),
      ]);
      expect(results.map(({ status }) => status)).toEqual(['rejected', 'fulfilled']);
    });
  });
});

describe('retrieving push notification receipts', () => {
  test('resolves with the data response from the Expo API server', async () => {
    const ids = Object.keys(mockReceipts);
    server.reply(200, { data: mockReceipts });
    expect(await client().getPushNotificationReceiptsAsync(ids)).toEqual(mockReceipts as any);
    expect(server.lastRequest.url).toBe(getReceiptsApiUrl);
    expect(server.lastRequest.url).toBe('https://exp.host/--/api/v2/push/getReceipts');
    expect(server.lastRequest.body).toEqual({ ids });
  });

  test('compresses receipt request bodies over 1 KiB with zstd', async () => {
    const ids = Array.from({ length: 40 }, () => crypto.randomUUID());
    server.reply(200, { data: mockReceipts });
    expect(await client().getPushNotificationReceiptsAsync(ids)).toEqual(mockReceipts as any);
    expect(server.lastRequest.headers.get('Content-Encoding')).toBe('zstd');
    expect(server.lastRequest.body).toEqual({ ids });
  });

  test.each([{ data: [{ status: 'ok' }] }, { data: null }, { data: 'receipts' }, {}, null])(
    'throws an error if the response is not a map: %j',
    async (reply) => {
      server.reply(200, reply);
      const error = await rejectionOf(client().getPushNotificationReceiptsAsync([]));
      expect(error.message).toContain('Expected Expo to respond with a map');
      expect(error.data).toEqual((reply as any)?.data);
    },
  );
});

describe('chunking push notification messages', () => {
  test('defines the push notification chunk size', () => {
    expect(ExpoClient.pushNotificationChunkSizeLimit).toBe(100);
  });

  test('chunks lists of push notification messages', () => {
    const messages = Array.from({ length: 999 }, (_, i) => ({ to: `${i}` }));
    const chunks = client().chunkPushNotifications(messages);
    expect(chunks.map((chunk) => chunk.length)).toEqual([...Array(9).fill(100), 99]);
    expect(chunks.flat()).toEqual(messages);
  });

  test('can chunk small lists of push notification messages', () => {
    const messages = Array(10).fill({ to: '?' });
    expect(client().chunkPushNotifications(messages)).toEqual([messages]);
  });

  test('chunks single push notification message with lists of recipients', () => {
    const to = Array.from({ length: 999 }, (_, i) => `${i}`);
    const chunks = client().chunkPushNotifications([{ to, title: 'Hello' }]);
    // Each chunk should only contain a single message, with everything but the recipients kept
    expect(chunks).toHaveLength(10);
    expect(chunks.every(([message, ...others]) => message && !others.length)).toBe(true);
    expect(chunks.flat().every(({ title }) => title === 'Hello')).toBe(true);
    expect(chunks.flat().flatMap((message) => message.to)).toEqual(to);
    expect(countAndValidateMessages(chunks)).toBe(999);
  });

  test('can chunk single push notification message with small lists of recipients', () => {
    const messages = [{ to: Array(10).fill('?') }];
    expect(client().chunkPushNotifications(messages)).toEqual([messages]);
  });

  test('chunks push notification messages mixed with lists of recipients and single recipient', () => {
    const chunks = client().chunkPushNotifications([
      { to: Array(888).fill('?') },
      ...Array(999).fill({ to: '?' }),
      { to: Array(90).fill('?') },
      ...Array(10).fill({ to: '?' }),
    ]);
    expect(countAndValidateMessages(chunks)).toBe(888 + 999 + 90 + 10);
  });

  // Each case lists the number of recipients per message. 1 stands for a single, unlisted recipient.
  test.each([
    { name: 'one message with 100 recipients', messages: [100], chunks: [[100]] },
    { name: 'one message with 101 recipients', messages: [101], chunks: [[100], [1]] },
    {
      name: 'one message with 99 recipients and two additional messages',
      messages: [99, 1, 1],
      chunks: [[99, 1], [1]],
    },
    {
      name: 'one message with 100 recipients and two additional messages',
      messages: [100, 1, 1],
      chunks: [[100], [1, 1]],
    },
    {
      name: '99 messages and one additional message with two recipients',
      messages: [...Array(99).fill(1), 2],
      chunks: [Array(100).fill(1), [1]],
    },
    { name: 'no message', messages: [], chunks: [] },
    { name: 'one message with no recipient', messages: [0], chunks: [] },
    {
      name: 'two messages and one additional message with no recipient',
      messages: [1, 1, 0],
      chunks: [[1, 1]],
    },
  ] as { name: string; messages: number[]; chunks: number[][] }[])(
    '$name',
    ({ messages, chunks }) => {
      const result = client().chunkPushNotifications(
        messages.map((count) => ({ to: count === 1 ? '?' : Array(count).fill('?') })),
      );
      expect<number[][]>(
        result.map((chunk) => chunk.map((m) => ExpoClient._getActualMessageCount([m]))),
      ).toEqual(chunks);
    },
  );
});

describe('chunking push notification receipt IDs', () => {
  test('defines the push notification receipt ID chunk size', () => {
    expect(ExpoClient.pushNotificationReceiptChunkSizeLimit).toBe(300);
  });

  test('chunks lists of push notification receipt IDs', () => {
    const receiptIds = Array.from({ length: 2999 }, (_, i) => `${i}`);
    const chunks = client().chunkPushNotificationReceiptIds(receiptIds);
    expect(chunks.map((chunk) => chunk.length)).toEqual([...Array(9).fill(300), 299]);
    expect(chunks.flat()).toEqual(receiptIds);
  });

  test('makes no empty chunks', () => {
    expect(client().chunkPushNotificationReceiptIds([])).toEqual([]);
    expect(client().chunkPushNotificationReceiptIds(Array(300).fill('?'))).toHaveLength(1);
  });
});

describe('.isExpoPushToken', () => {
  test.each([
    'ExpoPushToken[xxxxxxxxxxxxxxxxxxxxxx]',
    'ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]',
    'F5741A13-BCDA-434B-A316-5DC0E6FFA94F',
  ])('returns true for %s', (token) => {
    expect(ExpoClient.isExpoPushToken(token)).toBe(true);
  });

  test.each([
    [
      'FCM tokens',
      'dOKpuo4qbsM:APA91bHkSmF84ROx7Y-2eMGxc0lmpQeN33ZwDMG763dkjd8yjKK-rhPtiR1OoIWNG5ZshlL8oyxsTnQ5XtahyBNS9mJAvfeE6aHzv_mOF_Ve4vL2po4clMIYYV2-Iea_sZVJF7xFLXih4Y0y88JNYULxFfz-XXXXX',
    ],
    ['APNS tokens', '5fa729c6e535eb568g18fdabd35785fc60f41c161d9d7cf4b0bbb0d92437fda0'],
    ['unclosed tokens', 'ExpoPushToken[xxxxxxxxxxxxxxxxxxxxxx'],
    ['empty strings', ''],
    ['undefined', undefined],
    ['numbers', 42],
  ])('returns false for %s', (_name, token) => {
    expect(ExpoClient.isExpoPushToken(token)).toBe(false);
  });
});

function countAndValidateMessages(chunks: ExpoPushMessage[][]): number {
  const counts = chunks.map((chunk) => ExpoClient._getActualMessageCount(chunk));
  expect(Math.max(...counts)).toBeLessThanOrEqual(ExpoClient.pushNotificationChunkSizeLimit);
  return counts.reduce((total, count) => total + count, 0);
}
