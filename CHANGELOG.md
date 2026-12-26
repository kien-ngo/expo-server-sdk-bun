# Changelog

## 5.0.0

Brings over the changes of [expo-server-sdk-node](https://github.com/expo/expo-server-sdk-node) from 5.0.0 to 8.1.0.

### ⚠ BREAKING CHANGES

- The package is ESM-only
- Requires Bun 1.3.4 or later. Older versions ignore a `proxy` that is an object
- `proxy` replaces the `httpAgent` option, which had no effect because Bun's `fetch` ignores it

### Features

- Compress request bodies with zstd instead of gzip
- Add `threadId`, `targetContentId`, `relevanceScore`, `filterCriteria` and `contentAvailable` to `ExpoPushMessage`, and deprecate `_contentAvailable`

### Bug Fixes

- Report a response without a list of tickets, or with `null` as its body, as an API error instead of a `TypeError`
- Report an empty list of errors as a plain `Error` instead of an `AssertionError`
- Accept `undefined` as `accessToken` and `proxy` in the types, so that `Bun.env` values fit under `exactOptionalPropertyTypes`
- Leave the tests out of the published package

## [4.0.0](https://github.com/expo/expo-server-sdk-node/compare/v3.15.0...v4.0.0) (2025-08-18)

### ⚠ BREAKING CHANGES

- Drop support for Node v18.x ([#197](https://github.com/expo/expo-server-sdk-node/issues/197))

### Bug Fixes

- `yarn build` ([c953efb](https://github.com/expo/expo-server-sdk-node/commit/c953efbd19d2f7a5d0c3ed3c22087231042b6c66))

### Miscellaneous Chores

- Drop support for Node v18.x ([#197](https://github.com/expo/expo-server-sdk-node/issues/197)) ([dacf8fd](https://github.com/expo/expo-server-sdk-node/commit/dacf8fd973d6d6845982be6ce17580d6f3b4f1f5))

## [3.15.0](https://github.com/expo/expo-server-sdk-node/compare/v3.14.0...v3.15.0) (2025-04-23)

### Features

- add typings for icon and image support ([#147](https://github.com/expo/expo-server-sdk-node/issues/147)) ([dfa7156](https://github.com/expo/expo-server-sdk-node/commit/dfa7156c7239d43d040698fe15e1a90f98fda187))
