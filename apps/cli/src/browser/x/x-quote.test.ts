import { expect, test } from 'vitest';
import * as markup from './markup.ts';
import { repostOriginal } from './markup.ts';

/**
 * X-QUOTE-1 (runs 00cb5d0a, 8b25f40f; X-READ-12): the undo canary's own page
 * held three articles: a wrapper (article 0), the reposted post with its
 * repost control (article 1) and, nested in it, the post it quotes
 * (article 2, no controls). The innermost article held no control, so the
 * repost focal counted 0 and the run stopped focal-count. Counts only.
 */
// own = controls not inside a nested article; nested = inside one.
test('X-QUOTE-1 the measured three-article shape gives article 1', () => {
  expect(
    markup.repostFocalIndex([
      { own: 0, nested: 1 },
      { own: 1, nested: 0 },
      { own: 0, nested: 0 },
    ]),
  ).toBe(1);
});
test('X-QUOTE-1 the former innermost shape gives the same article as before', () => {
  // X-REPOST-1, X-UNDO-1 and video-credit: outer "you reposted" article,
  // inner original with the control.
  expect(
    markup.repostFocalIndex([
      { own: 0, nested: 1 },
      { own: 1, nested: 0 },
    ]),
  ).toBe(1);
});
test.each([
  [
    'a quote in the original plus a second own article with a control',
    [
      { own: 0, nested: 1 },
      { own: 1, nested: 0 },
      { own: 0, nested: 0 },
      { own: 1, nested: 0 },
    ],
  ],
  ['no article with a control', [{ own: 0, nested: 0 }]],
  ['an article with two own controls', [{ own: 2, nested: 0 }]],
  [
    'an own control with another control in its quote',
    [
      { own: 1, nested: 1 },
      { own: 1, nested: 0 },
    ],
  ],
  ['no articles', []],
])('X-QUOTE-1 %s stays focal-count', (_name, articles) => {
  expect(markup.repostFocalIndex(articles)).toBeNull();
});
test('X-QUOTE-1 a quoted post status link never counts for the original', () => {
  const all = [
    '/generated_other',
    '/generated_other/status/71004',
    '/generated_other/status/71004/analytics',
    '/generated_quoted/status/61004',
  ];
  const nested = ['/generated_quoted/status/61004'];
  const own = markup.ownHrefs(all, nested);
  expect(own).toEqual(all.slice(0, 3));
  expect(repostOriginal(own, '1004')).toBe('71004');
  // Without the subtraction two exact ids stand; only the analytics rule
  // saves it, and a quote carrying its own analytics link would stop.
  expect(repostOriginal(all, '1004')).toBe('71004');
  expect(
    repostOriginal(
      [...all, '/generated_quoted/status/61004/analytics'],
      '1004',
    ),
  ).toBeNull();
  expect(
    repostOriginal(
      markup.ownHrefs(
        [...all, '/generated_quoted/status/61004/analytics'],
        [...nested, '/generated_quoted/status/61004/analytics'],
      ),
      '1004',
    ),
  ).toBe('71004');
});
test('X-QUOTE-1 the quoted link is removed as many times as it is nested', () => {
  expect(
    markup.ownHrefs(
      ['/a/status/1', '/a/status/1', '/b/status/2'],
      ['/a/status/1'],
    ),
  ).toEqual(['/a/status/1', '/b/status/2']);
});
