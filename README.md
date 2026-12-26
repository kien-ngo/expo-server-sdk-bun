# expo-server-sdk-bun

Server-side library for working with the Expo push service using Bun. This is an opinionated fork of [expo-server-sdk-node](https://github.com/expo/expo-server-sdk-node), up to date with its version 8.1.0.

Used in production at [Filum.ai](https://filum.ai).

Notable changes:

- No dependencies. The few small libraries that the original uses are part of the source, as typed and tested code
- Built, tested, linted and formatted with Bun
- ESM-only
- Request bodies over 1 KiB are always compressed with zstd
- `proxy` replaces the `httpAgent` option, which Bun's `fetch` ignores

## Usage

Requires Bun 1.3.4 or later.

```bash
bun add expo-server-sdk-bun
```

Request payload format is documented [here](https://docs.expo.dev/push-notifications/sending-notifications/#message-request-format).

```ts
import { Expo, type ExpoPushMessage, type ExpoPushTicket } from 'expo-server-sdk-bun';

// Create a new Expo SDK client
// optionally provide an access token if you have enabled push security.
// Bun loads .env files by itself, so Bun.env has their variables too
const expo = new Expo({
  accessToken: Bun.env.EXPO_ACCESS_TOKEN,
});

const pushTokens = ['ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]'];

// Create the messages that you want to send to clients
const messages: ExpoPushMessage[] = [];
for (const pushToken of pushTokens) {
  // Skip anything that is not an Expo push token
  if (!Expo.isExpoPushToken(pushToken)) {
    console.error(`Push token ${pushToken} is not a valid Expo push token`);
    continue;
  }
  messages.push({
    to: pushToken,
    body: 'This is a test notification',
    badge: 2,
    data: { withSome: 'data' },
    richContent: {
      image: 'https://example.com/statics/some-image-here-if-you-want.jpg',
    },
  });
}

// The Expo push notification service accepts batches of notifications so
// that you don't need to send 1000 requests to send 1000 notifications. We
// recommend you batch your notifications to reduce the number of requests
// and to compress them (notifications with similar content will get
// compressed).
const chunks = expo.chunkPushNotifications(messages);
const tickets: ExpoPushTicket[] = [];
// Send the chunks to the Expo push notification service. There are
// different strategies you could use. A simple one is to send one chunk at a
// time, which nicely spreads the load out over time:
for (const chunk of chunks) {
  try {
    const ticketChunk = await expo.sendPushNotificationsAsync(chunk);
    console.log('result of sending push messages to Expo:', ticketChunk);
    tickets.push(...ticketChunk);
    // NOTE: If a ticket contains an error code in ticket.details.error, you
    // must handle it appropriately. The error codes are listed in the Expo
    // documentation:
    // https://docs.expo.dev/push-notifications/sending-notifications/#individual-errors
  } catch (error) {
    console.error(error);
  }
}
```

Later, after the Expo push notification service has delivered the
notifications to Apple or Google (usually quickly, but allow the service
up to 30 minutes when under load), a "receipt" for each notification is
created. The receipts will be available for at least a day; stale receipts
are deleted.

The ID of each receipt is sent back in the response "ticket" for each
notification. In summary, sending a notification produces a ticket, which
contains a receipt ID you later use to get the receipt.

The receipts may contain error codes to which you must respond. In
particular, Apple or Google may block apps that continue to send
notifications to devices that have blocked notifications or have uninstalled
your app. Expo does not control this policy and sends back the feedback from
Apple and Google so you can handle it appropriately.

```ts
// NOTE: Not all tickets have IDs; for example, tickets for notifications
// that could not be enqueued will have error information and no receipt ID.
const receiptIds = tickets.filter((ticket) => ticket.status === 'ok').map((ticket) => ticket.id);

const receiptIdChunks = expo.chunkPushNotificationReceiptIds(receiptIds);

// Like sending notifications, there are different strategies you could use
// to retrieve batches of receipts from the Expo service.
for (const chunk of receiptIdChunks) {
  try {
    const receipts = await expo.getPushNotificationReceiptsAsync(chunk);
    console.log({ chunk, receipts });

    // The receipts specify whether Apple or Google successfully received the
    // notification and information about an error, if one occurred.
    const failedReceipts = Object.values(receipts).filter((receipt) => receipt.status !== 'ok');

    failedReceipts.forEach(({ message, details }) => {
      console.error(`There was an error sending a notification: ${message}`);
      if (details?.error) {
        // The error codes are listed in the Expo documentation:
        // https://docs.expo.dev/push-notifications/sending-notifications/#individual-errors
        // You must handle the errors appropriately.
        console.error(`The error code is ${details.error}`);
      }
    });
  } catch (error) {
    console.error(error);
  }
}
```

### Options

All options of `new Expo()` are optional:

- `accessToken`: the access token to send, if you have enabled push security
- `maxConcurrentRequests`: how many requests may send notifications at the same time. Default: 6
- `retryMinTimeout`: milliseconds to wait before the first of two retries when Expo answers with 429 Too Many Requests. The second waits twice as long. Default: 1000
- `proxy`: the HTTP proxy to send requests through, as a URL or as `{ url, headers }`. Without it, Bun follows the `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY` environment variables

## Developing

The source code is in the `src/` directory and the build output is emitted in the `build/` directory.

- `bun run build` builds the package
- `bun run test` runs the tests. Coverage must stay at 100%
- `bun run typecheck` checks the types with TypeScript 7
- `bun run lint` and `bun run format:fix` lint and format the code

The code in `src/lib/` is ported from [promise-limit](https://github.com/featurist/promise-limit), [promise-retry](https://github.com/IndigoUnited/node-promise-retry), [err-code](https://github.com/IndigoUnited/js-err-code) and [retry](https://github.com/tim-kos/node-retry), together with their tests. See [THIRD_PARTY_LICENSES](./THIRD_PARTY_LICENSES).

## See Also

- https://github.com/expo/expo-server-sdk-node
- https://github.com/expo-community/expo-server-sdk-ruby
- https://github.com/expo-community/expo-server-sdk-python
- https://github.com/katayama8000/expo-push-notification-client-rust
