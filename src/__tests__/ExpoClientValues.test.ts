import { expect, test } from 'bun:test';

test.each([
  [undefined, 'https://exp.host'],
  ['', 'https://exp.host'],
  ['http://localhost:3000', 'http://localhost:3000'],
])('builds the endpoint URLs when EXPO_BASE_URL is %p', async (baseUrl, expected) => {
  const script = `
    import { getReceiptsApiUrl, sendApiUrl } from ${JSON.stringify(`${import.meta.dir}/../ExpoClientValues.ts`)};
    console.log(JSON.stringify([sendApiUrl, getReceiptsApiUrl]));`;
  // Read once when the module loads, so each value needs its own process
  const child = Bun.spawn([process.execPath, '-e', script], {
    env: { ...process.env, EXPO_BASE_URL: baseUrl },
  });
  expect(await new Response(child.stdout).json()).toEqual([
    `${expected}/--/api/v2/push/send`,
    `${expected}/--/api/v2/push/getReceipts`,
  ]);
});
