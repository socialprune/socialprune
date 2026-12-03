import { expect, test } from 'vitest';
import {
  accountFromProfileLinks,
  authorFromHref,
  confirmed,
  focalArticle,
  GONE_TEXT,
  goneState,
  repostFrom,
} from './markup.ts';

/**
 * X-UMBAU-1 (card C-1929 A): the decisions behind the X selectors for the
 * former testid markup and the new markup measured on 2026-12-03.
 */
const old = (idTimeLinks = 1) => ({
  tweetTestId: true,
  idLinks: idTimeLinks,
  idTimeLinks,
});
const fresh = (idLinks = 1) => ({
  tweetTestId: false,
  idLinks,
  idTimeLinks: 0,
});
const none = { tweetTestId: false, idLinks: 0, idTimeLinks: 0 };

test('X-UMBAU-1 the former markup keeps its focal rule', () => {
  expect(focalArticle([none, old()])).toEqual({ index: 1 });
  expect(focalArticle([old(), old()])).toEqual({ reason: 'focal-count' });
  expect(focalArticle([old(2)])).toEqual({ reason: 'focal-time' });
  // A testid-less article beside a former focal post does not change it.
  expect(focalArticle([fresh(), old()])).toEqual({ index: 1 });
});
test('X-UMBAU-1 the new markup: exactly one article with exactly one link to the id', () => {
  expect(focalArticle([none, fresh(), none])).toEqual({ index: 1 });
  expect(focalArticle([fresh(), fresh()])).toEqual({ reason: 'focal-count' });
  expect(focalArticle([none, none])).toEqual({ reason: 'focal-count' });
  expect(focalArticle([])).toEqual({ reason: 'focal-count' });
  expect(focalArticle([fresh(2)])).toEqual({ reason: 'focal-time' });
  // A testid article without a timed link counts as new markup.
  expect(
    focalArticle([{ tweetTestId: true, idLinks: 1, idTimeLinks: 0 }]),
  ).toEqual({ index: 0 });
});
test('X-UMBAU-1 a gone page: former error-detail rule kept, new rule needs no article and one exact text', () => {
  expect(goneState({ errorDetail: 1, goneTexts: 1, idArticles: 0 })).toBe(true);
  expect(goneState({ errorDetail: 1, goneTexts: 0, idArticles: 0 })).toBe(
    false,
  );
  expect(goneState({ errorDetail: 0, goneTexts: 1, idArticles: 0 })).toBe(true);
  expect(goneState({ errorDetail: 0, goneTexts: 1, idArticles: 1 })).toBe(
    false,
  );
  expect(goneState({ errorDetail: 0, goneTexts: 2, idArticles: 0 })).toBe(
    false,
  );
  expect(goneState({ errorDetail: 0, goneTexts: 0, idArticles: 0 })).toBe(
    false,
  );
  expect(goneState({ errorDetail: 2, goneTexts: 1, idArticles: 0 })).toBe(
    false,
  );
  expect(GONE_TEXT.test("This Post doesn't exist.")).toBe(true);
  expect(GONE_TEXT.test('Dieser Post existiert nicht.')).toBe(true);
  expect(GONE_TEXT.test('Something went wrong. Try reloading.')).toBe(false);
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
test('X-UMBAU-1 repost state: former testids kept, new exact labels, else unknown', () => {
  expect(repostFrom({ unretweet: 1, retweet: 0, labels: [] })).toBe('on');
  expect(repostFrom({ unretweet: 0, retweet: 1, labels: [] })).toBe('off');
  expect(repostFrom({ unretweet: 1, retweet: 1, labels: [] })).toBe('unknown');
  // A testid decides even when labels disagree.
  expect(repostFrom({ unretweet: 1, retweet: 0, labels: ['Repost'] })).toBe(
    'on',
  );
  expect(
    repostFrom({ unretweet: 0, retweet: 0, labels: ['More', 'Reposted'] }),
  ).toBe('on');
  expect(
    repostFrom({ unretweet: 0, retweet: 0, labels: ['More', 'Repost'] }),
  ).toBe('off');
  expect(repostFrom({ unretweet: 0, retweet: 0, labels: ['Repostet'] })).toBe(
    'on',
  );
  for (const labels of [
    [],
    ['Repost', 'Reposted'],
    ['Repost', 'Repost'],
    ['12 reposts. Repost'],
    ['repost'],
  ])
    expect(repostFrom({ unretweet: 0, retweet: 0, labels })).toBe('unknown');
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
