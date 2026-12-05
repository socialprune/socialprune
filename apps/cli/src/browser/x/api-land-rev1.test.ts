import { expect, test } from 'vitest';
import { XRateWindowSchema } from '@socialprune/core/workspace/desktop-protocol';
import * as api from './api.ts';
import { deniedCall, deletionLike, xApiCall, xApiOrigins } from './api.ts';
import { unexpectedAction } from './fill/read.ts';
import { rateWindow } from '../confirmation-state.ts';

/**
 * X-LAND-1 REV1 (gate on 15f6cc6): the version skip read
 * /graphql/v2/CreateTweet/extra as "extra", so a listed account action passed
 * the deny-list that aborted it before. Generated URLs only.
 */
const X = xApiOrigins('https://x.com');
const shapes = [
  '/graphql/v2/CreateTweet/extra',
  '/i/api/graphql/v7/FavoriteTweet/x',
  '/graphql/v2/CreateRetweet/q',
];
test.each(
  shapes.flatMap((path) =>
    ['https://x.com', 'https://api.x.com'].map((host) => host + path),
  ),
)('X-LAND-1 REV1 %s stays on the deny-list and stops the fill', (url) => {
  expect(deniedCall(xApiCall(url, X))).toBe(true);
  expect(unexpectedAction('POST', url)).toBe(true);
  // A listed action, not a deletion: UNEXPECTED_ACTION, as before.
  expect(deletionLike('POST', url, X)).toBe(false);
});
test.each([
  'https://api.x.com/graphql/generated/CreateTweet',
  'https://x.com/i/api/graphql/generated/FavoriteTweet',
  'https://api.x.com/1.1/friendships/create.json',
])('X-LAND-1 REV1 the former form %s is still denied', (url) => {
  expect(deniedCall(xApiCall(url, X))).toBe(true);
});
test.each([
  'https://api.x.com/graphql/generated/HomeTimeline',
  'https://api.x.com/graphql/v2/generated/TweetDetail',
  'https://api.x.com/graphql/v2/generated/HomeTimeline/extra',
])("X-LAND-1 REV1 X's page call %s stays allowed", (url) => {
  expect(deniedCall(xApiCall(url, X))).toBe(false);
  expect(unexpectedAction('POST', url)).toBe(false);
});
const long = (n: number) => 'G'.repeat(n);
test('X-LAND-1 REV1 a desktop window takes an operation name of at most 64 characters', () => {
  const name = (pathname: string) => api.desktopWindowName(pathname);
  expect(name(`/i/api/graphql/q1/${long(64)}`)).toBe(long(64));
  expect(name(`/i/api/graphql/q1/${long(65)}`)).toBeNull();
  expect(name(`/graphql/q1/${long(80)}`)).toBeNull();
  // The api.x.com deletion and the v2 form are named for the desktop too.
  expect(name('/graphql/q1/deleteTweetMutation')).toBe('deleteTweetMutation');
  expect(name('/graphql/v2/q1/deleteTweetMutation')).toBe(
    'deleteTweetMutation',
  );
  expect(name('/1.1/jot/client_event.json')).toBeNull();
  // Every name it gives fits the desktop schema.
  for (const operation of [long(64), 'deleteTweetMutation'])
    expect(
      XRateWindowSchema.safeParse(rateWindow(operation, 50, 49, 1_000_000))
        .success,
    ).toBe(true);
});
