import { expect, test } from 'vitest';
import type { Item } from '@socialprune/core';
import { instagramContractItem } from '@socialprune/core/workspace/store-contract';
import { confirmComment, postOwnerCheck } from './selectors.ts';
import type { PostProjection } from './selectors.ts';
import {
  listConfirmation,
  noRowDecision,
  observedPost,
  textlessClass,
  textlessDiagnostic,
  widenedWindow,
} from './matching.ts';

const handle = 'synth_fern';
function item(owner: string | null): Item {
  const base = instagramContractItem();
  return { ...base, reference: { ...base.reference, ownerHandle: owner } };
}
function post(owner: string, comments: PostProjection['comments'] = []) {
  return {
    owner,
    ownerCount: 1,
    ownerMatchesProfile: true,
    comments,
  } as unknown as PostProjection;
}
const own = (createdAt: string, text = 'Invented fern photo comment.') => ({
  id: '910001',
  createdAt,
  expandClicks: 0,
  username: handle,
  text,
});
const at = instagramContractItem().createdAt;

test('B2.2 owner classes: matched, not in export, differing account, structural refusal', () => {
  expect(postOwnerCheck(post('synth_moss'), item('synth_moss'))).toBe(
    'matched-export',
  );
  expect(postOwnerCheck(post('synth_moss'), item('Synth_Moss'))).toBe(
    'matched-export',
  );
  expect(postOwnerCheck(post('synth_moss'), item(null))).toBe('not-in-export');
  expect(postOwnerCheck(post('synth_renamed'), item('synth_moss'))).toBe(
    'account-differs',
  );
  expect(
    postOwnerCheck(
      { ...post('synth_moss'), ownerCount: 2 },
      item('synth_moss'),
    ),
  ).toBeNull();
  expect(
    postOwnerCheck(
      { ...post('synth_moss'), ownerMatchesProfile: false },
      item(null),
    ),
  ).toBeNull();
});
test('B2.2 a renamed account confirms on the post only with text, username, time within 60 s and exactly one match', () => {
  const renamed = item('synth_moss');
  expect(
    confirmComment(post('synth_renamed', [own(at)]), renamed, handle),
  ).toMatchObject({ state: 'confirmed', ownerCheck: 'account-differs' });
  for (const comments of [
    [],
    [own('2025-07-31T00:01:01.000Z')],
    [own(at, 'Generated other text')],
    [own(at), { ...own(at), id: '910002' }],
    [{ ...own(at), username: 'generated_other' }],
  ])
    expect(
      confirmComment(post('synth_renamed', comments), renamed, handle),
    ).toEqual({ state: 'unconfirmed', code: 'owner' });
  expect(
    confirmComment(post('synth_moss', [own(at)]), renamed, handle),
  ).toMatchObject({ state: 'confirmed', ownerCheck: 'matched-export' });
  expect(
    confirmComment(post('synth_moss', [own(at)]), item(null), handle),
  ).toMatchObject({ state: 'confirmed', ownerCheck: 'not-in-export' });
});
test('B2.1 list confirmation accepts a missing exported owner and refuses a differing one', () => {
  const notShown = { state: 'unconfirmed', code: 'not-shown' } as const;
  const row = { username: handle, text: 'Invented  fern photo comment.' };
  const base = {
    result: notShown,
    candidates: [row],
    handle,
    post: post('synth_moss'),
  };
  expect(listConfirmation({ ...base, item: item('synth_moss') })).toBe(
    'matched-export',
  );
  expect(listConfirmation({ ...base, item: item(null) })).toBe('not-in-export');
  expect(
    listConfirmation({
      ...base,
      item: item('synth_moss'),
      post: post('synth_renamed'),
    }),
  ).toBeNull();
  for (const change of [
    { candidates: [] },
    { candidates: [row, row] },
    { candidates: [{ ...row, username: 'generated_other' }] },
    { candidates: [{ ...row, text: 'Generated other text' }] },
    { result: { state: 'unconfirmed', code: 'time' } as const },
    { post: { ...post('synth_moss'), ownerCount: 2 } },
  ])
    expect(
      listConfirmation({ ...base, item: item(null), ...change }),
    ).toBeNull();
});
test('B2.3 text-less rows are counted by closed class only', () => {
  expect(textlessClass('', 1)).toBe('image');
  expect(textlessClass('  ', 0)).toBe('empty');
  expect(textlessClass('🌿🔥', 0)).toBe('emoji-only');
  expect(textlessClass('Generated words', 0)).toBe('other');
  const summary = textlessDiagnostic([
    { rowClass: 'image', hasTimeLabel: true, hasAltText: true, images: 1 },
    {
      rowClass: 'emoji-only',
      hasTimeLabel: true,
      hasAltText: false,
      images: 0,
    },
    { rowClass: 'image', hasTimeLabel: false, hasAltText: false, images: 2 },
  ]);
  expect(summary).toEqual({
    rows: 3,
    classes: {
      image: 2,
      'emoji-only': 1,
      'sticker-or-gif': 0,
      empty: 0,
      other: 0,
    },
    withTimeLabel: 2,
    withAltText: 1,
    images: 3,
  });
  expect(JSON.stringify(summary)).not.toMatch(/Generated|🌿/u);
});
test('B2.4 only a matched read-back with no row on all three days settles not-visible', () => {
  const rows = { dayBefore: 0, day: 0, dayAfter: 0 };
  expect(noRowDecision({ readbackMatched: true, rows, candidates: 0 })).toEqual(
    {
      kind: 'not-visible',
      evidence: { readbackMatched: true, rows },
    },
  );
  expect(
    noRowDecision({
      readbackMatched: true,
      rows: { ...rows, dayAfter: 2 },
      candidates: 1,
    }),
  ).toEqual({ kind: 'candidates' });
  for (const read of [
    null,
    { readbackMatched: false, rows, candidates: 0 },
    { readbackMatched: true, rows: null, candidates: 0 },
    { readbackMatched: true, rows: { ...rows, dayBefore: 3 }, candidates: 0 },
  ])
    expect(noRowDecision(read)).toEqual({ kind: 'no-row' });
  expect(widenedWindow('2026-03-01')).toEqual({
    start: '2026-02-28',
    end: '2026-03-02',
  });
  expect(widenedWindow('2024-12-31')).toEqual({
    start: '2024-12-30',
    end: '2025-01-01',
  });
  expect(() => widenedWindow('generated')).toThrow();
});
test('B4.2 the opened post is kept only for not-shown, several and text', () => {
  const opened = { kind: 'p' as const, code: 'Generated_Aa-1' };
  for (const code of ['not-shown', 'several', 'text'])
    expect(observedPost(code, opened)).toEqual(opened);
  for (const code of ['time', 'owner'])
    expect(observedPost(code, opened)).toBeUndefined();
  expect(observedPost('text', null)).toBeUndefined();
  expect(observedPost('text', { kind: 'p', code: 'bad/code' })).toBeUndefined();
});
