import { expect, test } from 'vitest';
import {
  deletionLike,
  deniedCall,
  keyPaths,
  mutationBinding,
  normalizeOperation,
  xApiCall,
  xApiOrigins,
} from './api.ts';

/**
 * X-API-1 (run 53255956): X sent POST api.x.com/graphql/<id>/deleteTweetMutation
 * and served REST under /1.1/ on api.x.com. Generated URLs and bodies only.
 */
const X = xApiOrigins('https://x.com');
test('X-API-1 production reads x.com and api.x.com; a fake its own origins', () => {
  expect(X).toEqual(['https://x.com', 'https://api.x.com']);
  expect(xApiOrigins('http://127.0.0.1:1')).toEqual(['http://127.0.0.1:1']);
  expect(xApiOrigins('http://127.0.0.1:1', 'http://localhost:1')).toEqual([
    'http://127.0.0.1:1',
    'http://localhost:1',
  ]);
});
test.each([
  ['https://x.com/i/api/graphql/abc/DeleteTweet', 'deletetweet'],
  ['https://api.x.com/graphql/abc/deleteTweetMutation', 'deletetweet'],
  ['https://api.x.com/i/api/graphql/abc/DeleteTweet', 'deletetweet'],
  ['https://x.com/graphql/abc/deleteTweetMutation?x=1', 'deletetweet'],
  ['https://api.x.com/graphql/abc/deleteRetweetMutation', 'deleteretweet'],
  ['https://api.x.com/graphql/abc/HomeTimeline', 'hometimeline'],
])('X-API-1 %s is the GraphQL operation %s', (url, operation) => {
  expect(xApiCall(url, X)).toMatchObject({ kind: 'graphql', operation });
});
test('X-API-1 REST under /1.1/ and /i/api/1.1/ on both hosts', () => {
  for (const url of [
    'https://api.x.com/1.1/friendships/create.json',
    'https://x.com/i/api/1.1/friendships/create.json',
  ])
    expect(xApiCall(url, X)).toEqual({
      kind: 'rest',
      path: 'friendships/create.json',
    });
});
test('X-API-1 other hosts and paths are no API call', () => {
  expect(
    xApiCall('https://evil.example/graphql/a/deleteTweetMutation', X),
  ).toBe(null);
  expect(xApiCall('https://x.com/home', X)).toBe(null);
  expect(xApiCall('not a url', X)).toBe(null);
});
test('X-API-1 the name forms normalize to one operation', () => {
  expect(normalizeOperation('deleteTweetMutation')).toBe('deletetweet');
  expect(normalizeOperation('DeleteTweet')).toBe('deletetweet');
  expect(normalizeOperation('usePremiumPaywallOnLoadMutation')).toBe(
    'usepremiumpaywallonload',
  );
});
test.each([
  'https://api.x.com/graphql/a/deleteTweetMutation',
  'https://api.x.com/graphql/a/DeleteRetweet',
  'https://api.x.com/graphql/a/unretweetMutation',
  'https://api.x.com/graphql/a/deleteTweetWithReasonMutation',
  'https://api.x.com/graphql/a/UndoRetweet',
  'https://api.x.com/1.1/statuses/destroy/1234567890123456789.json',
  'https://api.x.com/1.1/statuses/unretweet/1234567890123456789.json',
  'https://x.com/i/api/2/deleteTweet',
])('X-API-1 %s reads as a deletion', (url) => {
  expect(deletionLike('POST', url, X)).toBe(true);
});
test.each([
  'https://api.x.com/graphql/a/usePremiumPaywallOnLoadMutation',
  'https://api.x.com/graphql/a/HomeTimeline',
  'https://api.x.com/1.1/graphql/viewer_context.json',
  'https://api.x.com/1.1/jot/client_event.json',
  'https://api.x.com/1.1/live_pipeline/update_subscriptions',
  'https://api.x.com/graphql/a/CreateRetweet',
])('X-API-1 %s is no deletion', (url) => {
  expect(deletionLike('POST', url, X)).toBe(false);
});
test('X-API-1 a GET never reads as a deletion', () => {
  expect(
    deletionLike('GET', 'https://api.x.com/graphql/a/deleteTweetMutation', X),
  ).toBe(false);
});
test('X-API-1 the deny-list holds on both hosts and both forms', () => {
  for (const url of [
    'https://api.x.com/graphql/a/createTweetMutation',
    'https://api.x.com/graphql/a/favoriteTweetMutation',
    'https://x.com/i/api/graphql/a/FavoriteTweet',
    'https://api.x.com/1.1/friendships/create.json',
    'https://x.com/i/api/1.1/blocks/create.json',
  ])
    expect(deniedCall(xApiCall(url, X))).toBe(true);
  expect(
    deniedCall(
      xApiCall(
        'https://api.x.com/graphql/a/usePremiumPaywallOnLoadMutation',
        X,
      ),
    ),
  ).toBe(false);
});
const body = (variables: unknown) =>
  JSON.stringify({ variables, queryId: 'generated' });
const planned = '1234567890123456789';
const other = '1234567890123456780';
test.each([
  ['an unmeasured key naming the planned ID', { tweetId: planned }, true],
  ['the REV2 key', { tweet_id: planned, dark_request: false }, true],
  ['the planned ID nested', { input: { target: [planned] } }, true],
  ['another ID beside it', { tweetId: planned, reply: other }, false],
  ['another ID as a number beside it', { tweetId: planned, n: 1e18 }, false],
  ['only another ID', { tweetId: other }, false],
  ['the ID missing', { dark_request: false }, false],
  ['the ID as a number', { tweetId: Number(planned) }, false],
  ['the REV2 key of an undo', { source_tweet_id: planned }, false],
])('X-API-1 a deletion body with %s: %s', (_name, variables, ok) => {
  expect(mutationBinding('deletetweet', body(variables), planned).ok).toBe(ok);
});
test('X-API-1 not JSON, no variables or no body is never the target', () => {
  for (const text of ['not json', JSON.stringify({ id: planned }), null])
    expect(mutationBinding('deletetweet', text, planned).ok).toBe(false);
});
test('X-API-1 key paths carry no values and no ID-shaped keys', () => {
  const paths = keyPaths({
    tweetId: planned,
    dark_request: false,
    [planned]: { text: 'Generated private text' },
    list: [{ id: other }],
  });
  expect(paths).toEqual([
    'tweetId',
    'dark_request',
    '?',
    '?.text',
    'list',
    'list[].id',
  ]);
  expect(JSON.stringify(paths)).not.toMatch(/\d{4}|Generated/);
});
