import { expect, test } from 'vitest';
import {
  accountFromProfileLinks,
  authorFromHref,
  confirmed,
  focalDecision,
  GONE_TEXT,
  goneDecision,
  mutationTarget,
  NOT_FOUND_TEXT,
  REPOST_CONTROL,
  repostFrom,
  repostOriginal,
  statusUrlBound,
} from './markup.ts';

/**
 * X-UMBAU-1 (card C-1929 A) and REV2: the decisions behind the X selectors
 * for the former testid markup and the new markup measured on 2026-12-03.
 */
test('X-UMBAU-1 REV2 any tweet-testid article selects the former focal rule alone', () => {
  expect(
    focalDecision({ tweetArticles: 1, newMatches: 1, newIdLinks: 1 }),
  ).toBe('former');
  // A former page plus a testid-less article linking the id: still former.
  expect(
    focalDecision({ tweetArticles: 14, newMatches: 3, newIdLinks: 3 }),
  ).toBe('former');
});
test('X-UMBAU-1 REV2 the new focal needs exactly one testid-less article with exactly one link to the id', () => {
  expect(
    focalDecision({ tweetArticles: 0, newMatches: 1, newIdLinks: 1 }),
  ).toBe('new');
  // A reply quoting the post adds a second article linking the id.
  expect(
    focalDecision({ tweetArticles: 0, newMatches: 2, newIdLinks: 2 }),
  ).toEqual({ reason: 'focal-count' });
  expect(
    focalDecision({ tweetArticles: 0, newMatches: 0, newIdLinks: 0 }),
  ).toEqual({ reason: 'focal-count' });
  expect(
    focalDecision({ tweetArticles: 0, newMatches: 1, newIdLinks: 2 }),
  ).toEqual({ reason: 'focal-time' });
});
const gone = {
  errorDetail: 0,
  tweetArticles: 0,
  articles: 0,
  goneTexts: 1,
  urlBound: true,
};
test('X-UMBAU-1 REV2 former gone rule alone whenever former markers are present', () => {
  expect(goneDecision({ ...gone, errorDetail: 1 })).toBe('gone-former');
  expect(goneDecision({ ...gone, errorDetail: 1, goneTexts: 0 })).toBe(
    'not-gone',
  );
  expect(goneDecision({ ...gone, errorDetail: 2 })).toBe('not-gone');
  // A tweet-testid article without error-detail: the former rule says present.
  expect(goneDecision({ ...gone, tweetArticles: 1, articles: 1 })).toBe(
    'not-gone',
  );
});
test('X-UMBAU-1 REV2 new gone needs no post at all, one exact text and the URL bound to the id', () => {
  expect(goneDecision(gone)).toBe('gone-new');
  // A deleted parent's tombstone above a live reply: an article is present.
  expect(goneDecision({ ...gone, articles: 1 })).toBe('not-gone');
  // role=article counts as a post too (the caller counts both).
  expect(goneDecision({ ...gone, articles: 2 })).toBe('not-gone');
  // The URL moved away from the id.
  expect(goneDecision({ ...gone, urlBound: false })).toBe('not-gone');
  expect(goneDecision({ ...gone, goneTexts: 2 })).toBe('not-gone');
  expect(goneDecision({ ...gone, goneTexts: 0 })).toBe('not-gone');
  expect(GONE_TEXT.test("This Post doesn't exist.")).toBe(true);
  expect(GONE_TEXT.test('Dieser Post existiert nicht.')).toBe(true);
  expect(GONE_TEXT.test('Something went wrong. Try reloading.')).toBe(false);
});
test('X-UMBAU-1 REV3 the measured page-not-found text is a new-markup gone text only', () => {
  for (const text of [
    'Hmm... Diese Seite gibt es nicht. Probiere es mit einer anderen Suche.',
    'Hmm…Diese Seite gibt es nicht. Probiere es mit einer anderen Suche.',
    'Hmm...this page doesn’t exist. Try searching for something else.',
    "Hmm...this page doesn't exist. Try searching for something else.",
    'Hmm... This page doesn’t exist. Try searching for something else.',
  ])
    expect(NOT_FOUND_TEXT.test(text), text).toBe(true);
  for (const text of [
    'Seite nicht gefunden',
    'Hmm... Diese Seite gibt es nicht.',
    'Hmm... Diese Seite gibt es nicht. Probiere es mit einer anderen Suche. Mehr',
    'Something went wrong. Try reloading.',
  ])
    expect(NOT_FOUND_TEXT.test(text), text).toBe(false);
  const page = { ...gone, goneTexts: 0, notFoundTexts: 1 };
  expect(goneDecision(page)).toBe('gone-new');
  // Not when an article is there (a live reply), the URL moved, or texts add up to two.
  expect(goneDecision({ ...page, articles: 1 })).toBe('not-gone');
  expect(goneDecision({ ...page, urlBound: false })).toBe('not-gone');
  expect(goneDecision({ ...page, goneTexts: 1 })).toBe('not-gone');
  // Former markers keep the former rule; the not-found text does not count.
  expect(goneDecision({ ...page, errorDetail: 1 })).toBe('not-gone');
});
test('X-UMBAU-1 REV3 the original of a repost is the single distinct linked status ID', () => {
  expect(
    repostOriginal(
      [
        '/generated_other',
        '/generated_other/status/7001',
        '/generated_other/status/7001/analytics',
        '/generated_other/status/7001',
        '/hashtag/generated',
      ],
      '1004',
    ),
  ).toBe('7001');
  for (const hrefs of [
    [],
    ['/generated_other/status/7001', '/generated_third/status/7002'],
    ['/generated_person/status/1004'],
    ['/generated_other/status/7001/photo/1'],
    ['https://x.com/generated_other/status/7001'],
  ])
    expect(repostOriginal(hrefs, '1004')).toBeNull();
});
test('X-UMBAU-1 REV2 the URL binding reads the path of the status page itself', () => {
  expect(
    statusUrlBound('https://x.com/generated_person/status/1001', '1001'),
  ).toBe(true);
  expect(statusUrlBound('https://x.com/i/web/status/1001', '1001')).toBe(true);
  expect(
    statusUrlBound('https://x.com/generated_person/status/1001/', '1001'),
  ).toBe(true);
  for (const url of [
    'https://x.com/generated_person/status/10011',
    'https://x.com/generated_person/status/1001/photo/1',
    'https://x.com/home',
    'https://x.com/generated_person/status/2002',
    'not a url',
  ])
    expect(statusUrlBound(url, '1001')).toBe(false);
});
test('X-UMBAU-1 REV2 a deletion request must carry exactly the planned status ID', () => {
  const body = (variables: unknown) =>
    JSON.stringify({ variables, queryId: 'generated' });
  expect(
    mutationTarget(
      'DeleteTweet',
      body({ tweet_id: '1001', dark_request: false }),
      '1001',
    ),
  ).toBe(true);
  expect(
    mutationTarget('DeleteRetweet', body({ source_tweet_id: '1004' }), '1004'),
  ).toBe(true);
  for (const [operation, text] of [
    ['DeleteTweet', body({ tweet_id: '1002' })],
    ['DeleteTweet', body({ source_tweet_id: '1001' })],
    ['DeleteRetweet', body({ tweet_id: '1001' })],
    ['DeleteTweet', body({ tweet_id: 1001 })],
    ['DeleteTweet', body({})],
    ['DeleteTweet', JSON.stringify({ id: '1001' })],
    ['DeleteTweet', 'not json'],
    ['DeleteTweet', null],
  ] as const)
    expect(mutationTarget(operation, text, '1001')).toBe(false);
});
test('X-UMBAU-1 the account comes only from exactly one profile link /<handle>', () => {
  expect(accountFromProfileLinks(['/generated_person'])).toBe(
    'generated_person',
  );
  expect(accountFromProfileLinks(['/generated_person/'])).toBe(
    'generated_person',
  );
  for (const hrefs of [
    [],
    ['/generated_person', '/generated_person'],
    ['/generated_person/status/1'],
    ['https://x.com/generated_person'],
    [null],
    ['/'],
  ])
    expect(accountFromProfileLinks(hrefs)).toBeNull();
});
test('X-UMBAU-1 the author comes from the focal status link bound to the id', () => {
  expect(authorFromHref('/generated_person/status/1001', '1001')).toBe(
    'generated_person',
  );
  expect(authorFromHref('/generated_person/status/1002', '1001')).toBeNull();
  expect(
    authorFromHref('/generated_person/status/1001/photo/1', '1001'),
  ).toBeNull();
  expect(authorFromHref(null, '1001')).toBeNull();
});
const c = (label: string, pressed: string | null = null) => ({
  label,
  pressed,
});
const repost = (...controls: { label: string; pressed: string | null }[]) =>
  repostFrom({ unretweet: 0, retweet: 0, controls });
test('X-UMBAU-1 repost state: former testids kept, new exact labels, else unknown', () => {
  expect(repostFrom({ unretweet: 1, retweet: 0, controls: [] })).toBe('on');
  expect(repostFrom({ unretweet: 0, retweet: 1, controls: [] })).toBe('off');
  expect(repostFrom({ unretweet: 1, retweet: 1, controls: [] })).toBe(
    'unknown',
  );
  // A testid decides even when labels disagree.
  expect(
    repostFrom({ unretweet: 1, retweet: 0, controls: [c('Repost')] }),
  ).toBe('on');
  for (const controls of [
    [],
    // Two repost controls, or one without aria-pressed.
    [c('Repost', 'false'), c('Reposted', 'true')],
    [c('Repost')],
    [c('repost', 'false')],
    [c('Reposts', 'false')],
  ])
    expect(repost(...controls)).toBe('unknown');
});
test('X-UMBAU-1 REV2b the single repost control reads its state from aria-pressed, the label only identifies it', () => {
  // Measured 2026-12-03: a count plus the word, aria-pressed present.
  expect(repost(c('More'), c('12 reposts. Repost', 'false'))).toBe('off');
  expect(repost(c('More'), c('12 reposts. Reposted', 'true'))).toBe('on');
  expect(repost(c('3 Reposts. Reposten', 'false'))).toBe('off');
  expect(repost(c('Repostet', 'true'))).toBe('on');
  // aria-pressed decides, whatever the word says.
  expect(repost(c('Repost', 'true'))).toBe('on');
  expect(repost(c('Reposted', 'false'))).toBe('off');
  expect(repost(c('Repost', 'mixed'))).toBe('unknown');
  expect(repost(c('Like', 'true'), c('Repost', 'false'))).toBe('off');
  expect(REPOST_CONTROL.test('12 reposts. Repost')).toBe(true);
  expect(REPOST_CONTROL.test('Reposts')).toBe(false);
  expect(REPOST_CONTROL.test('Undo repost')).toBe(false);
});
test('X-UMBAU-1 confirmation: former toast kept, new status text exactly once', () => {
  expect(
    confirmed(
      { toast: ['Your post was deleted'], statusTexts: [] },
      'delete-post',
    ),
  ).toBe(true);
  expect(
    confirmed(
      { toast: ['Generated other'], statusTexts: ['Your post was deleted'] },
      'delete-post',
    ),
  ).toBe(false);
  expect(
    confirmed(
      { toast: [], statusTexts: ['', 'Your post was deleted', 'x'] },
      'delete-post',
    ),
  ).toBe(true);
  expect(
    confirmed(
      { toast: [], statusTexts: ['Your repost was undone'] },
      'undo-repost',
    ),
  ).toBe(true);
  expect(
    confirmed(
      {
        toast: [],
        statusTexts: ['Your post was deleted', 'Your post was deleted'],
      },
      'delete-post',
    ),
  ).toBe(false);
  expect(
    confirmed(
      { toast: [], statusTexts: ['Your repost was undone'] },
      'delete-post',
    ),
  ).toBe(false);
  expect(confirmed({ toast: [], statusTexts: [] }, 'delete-post')).toBe(false);
});
