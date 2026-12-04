import { expect, test } from 'vitest';
import { deletionLike, xApiCall, xApiOrigins } from './api.ts';
import { unexpectedAction } from './fill/read.ts';

/**
 * X-API-1 REV1 (gate on 0966be7): names, methods and paths that a deletion
 * or repost undo could use on today's X and that passed unseen, and X's own
 * page calls that must stay allowed. Generated URLs only.
 */
const X = xApiOrigins('https://x.com');
const graphql = (name: string) => `https://api.x.com/graphql/generated/${name}`;
test.each([
  'removeRetweetMutation',
  'removeTweetMutation',
  'destroyTweetMutation',
  'deletePostMutation',
  'deleteRepostMutation',
  'undoRepostMutation',
  'unrepostMutation',
  'destroyStatusMutation',
  'UndoRetweet',
  'unretweetMutation',
])('X-API-1 REV1 %s is deletion-like and stops the fill too', (name) => {
  expect(deletionLike('POST', graphql(name), X)).toBe(true);
  expect(unexpectedAction('POST', graphql(name))).toBe(true);
});
test.each([
  'https://api.x.com/2/tweets/1234567890123456789',
  'https://api.x.com/graphql/generated/HomeTimeline',
  'https://x.com/i/api/1.1/anything.json',
])(
  'X-API-1 REV1 any HTTP DELETE on an API origin (%s) is deletion-like',
  (url) => {
    expect(deletionLike('DELETE', url, X)).toBe(true);
  },
);
test('X-API-1 REV1 a DELETE on another origin is not an X API call', () => {
  expect(deletionLike('DELETE', 'https://abs.twimg.com/2/tweets/1', X)).toBe(
    false,
  );
});
test('X-API-1 REV1 a segment after the operation is read by the operation', () => {
  const url = graphql('deleteTweetMutation/extra');
  expect(xApiCall(url, X)).toMatchObject({
    kind: 'graphql',
    operation: 'deletetweet',
  });
  expect(deletionLike('POST', url, X)).toBe(true);
  expect(deletionLike('POST', graphql('HomeTimeline/extra'), X)).toBe(false);
});
test('X-API-1 REV1 a GraphQL path whose operation cannot be read is deletion-like', () => {
  for (const url of [
    'https://api.x.com/graphql/generated/',
    'https://api.x.com/graphql/generated/bad-name',
    'https://x.com/i/api/graphql/generated',
  ])
    expect(deletionLike('POST', url, X)).toBe(true);
});
test.each([
  graphql('usePremiumPaywallOnLoadMutation'),
  graphql('HomeTimeline'),
  graphql('useRetweetCountQuery'),
  graphql('AccountRetweetSettings'),
  graphql('RetweetCountUnreadQuery'),
  graphql('CreateRetweet'),
  graphql('DeleteBookmark'),
  'https://api.x.com/1.1/graphql/viewer_context.json',
  'https://api.x.com/1.1/live_pipeline/update_subscriptions',
  'https://api.x.com/1.1/onboarding/flow/timeline.json',
  'https://api.x.com/1.1/jot/client_event.json',
  'https://api.x.com/1.1/friendships/destroy.json',
])('X-API-1 REV1 %s is not deletion-like', (url) => {
  expect(deletionLike('POST', url, X)).toBe(false);
});
