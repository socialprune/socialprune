import { expect, test } from 'vitest';
import { isPostAnswer } from './read.ts';

/**
 * X-LAND-1: the fill's answer reader matched only x.com/i/api/graphql/.../
 * TweetDetail, while X now serves its page calls from api.x.com as well.
 * Generated IDs only.
 */
const focal = '1234567890123456789';
const query = `?variables=${encodeURIComponent(JSON.stringify({ focalTweetId: focal }))}`;
const answer = (url: string) => ({
  method: 'GET',
  url: url + query,
  status: 200,
  contentType: 'application/json; charset=utf-8',
});
test.each([
  'https://api.x.com/graphql/generated/TweetDetail',
  'https://api.x.com/graphql/v2/generated/TweetDetail',
  'https://x.com/i/api/graphql/v2/generated/TweetDetail',
  'https://x.com/i/api/graphql/generated/TweetDetail',
])('X-LAND-1 the fill reads the focal answer from %s', (url) => {
  expect(isPostAnswer(answer(url), focal)).toBe(true);
});
test.each([
  // Other hosts stay outside, also a look-alike of the API host.
  'https://api.x.com.example.org/graphql/generated/TweetDetail',
  'https://abs.twimg.com/graphql/generated/TweetDetail',
  // Only the exact operation, never one hidden behind it.
  'https://api.x.com/graphql/generated/TweetDetail/extra',
  'https://api.x.com/graphql/generated/TweetDetailExtra',
  'https://api.x.com/1.1/TweetDetail',
])('X-LAND-1 the fill does not read %s', (url) => {
  expect(isPostAnswer(answer(url), focal)).toBe(false);
});
test('X-LAND-1 a fake web origin with an injected API origin reads both', () => {
  const origins = ['http://127.0.0.1:4100', 'http://localhost:4100'];
  for (const origin of origins)
    expect(
      isPostAnswer(
        answer(`${origin}/graphql/generated/TweetDetail`),
        focal,
        origins,
      ),
    ).toBe(true);
  expect(
    isPostAnswer(
      answer('http://127.0.0.1:4100/graphql/generated/TweetDetail'),
      focal,
      'http://127.0.0.1:4100',
    ),
  ).toBe(true);
  expect(
    isPostAnswer(
      answer('http://localhost:4100/graphql/generated/TweetDetail'),
      focal,
      'http://127.0.0.1:4100',
    ),
  ).toBe(false);
});
