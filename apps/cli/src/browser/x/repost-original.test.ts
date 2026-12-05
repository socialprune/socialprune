import { expect, test } from 'vitest';
import { repostOriginal } from './markup.ts';

/**
 * X-REPOST-1 REV1 (run 6c0edf6e, X-READ-10): the third repost's focal
 * article held two exact status links under two names (the post and the
 * account its video is credited to) and one /analytics link of the post, so
 * repostOriginal returned null and the undo stopped focal-count before any
 * click. Generated names and ids only.
 */
const repost = '1004';
const original = '71004';
const credited = '81004';
const exact = (name: string, id: string) => `/${name}/status/${id}`;
const analytics = (name: string, id: string) => `${exact(name, id)}/analytics`;
test('X-REPOST-1 REV1 the measured shape: two exact ids under two names and one analytics link give that id', () => {
  expect(
    repostOriginal(
      [
        exact('generated_author', original),
        exact('generated_credit', credited),
        analytics('generated_author', original),
      ],
      repost,
    ),
  ).toBe(original);
});
test.each([
  [
    'two exact ids and no analytics link',
    [exact('generated_author', original), exact('generated_credit', credited)],
  ],
  [
    'an analytics id that is not among the exact ids',
    [
      exact('generated_author', original),
      exact('generated_credit', credited),
      analytics('generated_author', '91004'),
    ],
  ],
  [
    'an analytics id equal to the repost id',
    [
      exact('generated_author', repost),
      exact('generated_credit', credited),
      analytics('generated_author', repost),
    ],
  ],
  [
    'two analytics links',
    [
      exact('generated_author', original),
      exact('generated_credit', credited),
      analytics('generated_author', original),
      analytics('generated_credit', credited),
    ],
  ],
  [
    'the same analytics link twice',
    [
      exact('generated_author', original),
      exact('generated_credit', credited),
      analytics('generated_author', original),
      analytics('generated_author', original),
    ],
  ],
  ['only an analytics link', [analytics('generated_author', original)]],
  ['no link', []],
])('X-REPOST-1 REV1 %s stays null', (_name, hrefs) => {
  expect(repostOriginal(hrefs, repost)).toBeNull();
});
test.each([
  ['without analytics', [exact('generated_author', original)]],
  [
    'with its analytics link',
    [
      exact('generated_author', original),
      analytics('generated_author', original),
    ],
  ],
  [
    'with an analytics link of another id',
    [
      exact('generated_author', original),
      analytics('generated_credit', credited),
    ],
  ],
])('X-REPOST-1 REV1 one exact id %s is unchanged', (_name, hrefs) => {
  expect(repostOriginal(hrefs, repost)).toBe(original);
});
test('X-REPOST-1 REV1 one exact id equal to the repost id stays null, as before', () => {
  expect(
    repostOriginal([exact('generated_author', repost)], repost),
  ).toBeNull();
});
