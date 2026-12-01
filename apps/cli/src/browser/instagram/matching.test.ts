import { expect, test } from 'vitest';
import type { Item } from '@socialprune/core';
import { instagramContractItem } from '@socialprune/core/workspace/store-contract';
import { confirmComment, postOwnerCheck } from './selectors.ts';
import type { PostProjection } from './selectors.ts';
import {
  listConfirmation,
  NO_ROW_WIDEN_DAYS,
  noRowDecision,
  noRowNext,
  observedPost,
  textlessClass,
  textlessDiagnostic,
  textlessShapes,
  widenedDates,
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
test('Rev1 C9: since B2.2 a single consistent other account is no owner refusal; an owner refusal with a differing account needs a disagreeing first profile link', () => {
  const exported = item('synth_moss');
  // One owner account, not the exported one, first profile naming it: the
  // former IG-7 owner case [true, false, true] now confirms (2026-11-24).
  expect(postOwnerCheck(post('synth_renamed'), exported)).toBe(
    'account-differs',
  );
  // The revised fake `owner` variant: the first profile link names the
  // exported owner while the owner links name another account.
  expect(
    postOwnerCheck(
      { ...post('synth_renamed'), ownerMatchesProfile: false },
      exported,
    ),
  ).toBeNull();
  expect(
    confirmComment(
      { ...post('synth_renamed', [own(at)]), ownerMatchesProfile: false },
      exported,
      handle,
    ),
  ).toEqual({ state: 'unconfirmed', code: 'owner' });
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
// Superseded on 2026-11-29 (parent review): the first B2.4 rule required no
// row at all on three days, which a filtered list never reports, because an
// empty filtered list ends as list-timeout. Former title: "B2.4 only a
// matched read-back with no row on all three days settles not-visible".
test('B2.4 a widened re-read without a candidate and both filters read back settles not-visible', () => {
  const first = { readbackMatched: true, rows: 4 };
  const widened = { readbackMatched: true, rows: 6, candidates: 0 };
  expect(NO_ROW_WIDEN_DAYS).toBe(1);
  expect(noRowDecision({ first, widened })).toEqual({
    kind: 'not-visible',
    evidence: {
      readbackMatched: true,
      widenedDays: 1,
      rows: { first: 4, widened: 6 },
    },
  });
  expect(
    noRowDecision({ first, widened: { ...widened, candidates: 1 } }),
  ).toEqual({ kind: 'candidates' });
  for (const reads of [
    { first, widened: null },
    { first: { ...first, readbackMatched: false }, widened },
    { first, widened: { ...widened, readbackMatched: false } },
    { first: { ...first, rows: -1 }, widened },
    { first, widened: { ...widened, rows: 1.5 } },
  ])
    expect(noRowDecision(reads)).toEqual({ kind: 'no-row' });
  expect(widenedDates(['2026-02-28', '2026-03-02'], 1)).toEqual([
    '2026-02-27',
    '2026-03-03',
  ]);
  expect(widenedDates(['2024-12-30', '2025-01-01'], 1)).toEqual([
    '2024-12-29',
    '2025-01-02',
  ]);
  expect(widenedDates(['2024-12-30', '2025-01-01'], 0)).toEqual([
    '2024-12-30',
    '2025-01-01',
  ]);
  expect(() => widenedDates(['generated', '2025-01-01'], 1)).toThrow();
  expect(() => widenedDates(['2024-12-30', '2025-01-01'], -1)).toThrow();
});
test('B2.4 only a main run first no-row read with budget left starts the re-read', () => {
  const start = { noRow: true, pending: false, main: true, budgetLeft: true };
  expect(noRowNext(start)).toBe('reread');
  for (const change of [
    { noRow: false },
    { pending: true },
    { main: false },
    { budgetLeft: false },
  ])
    expect(noRowNext({ ...start, ...change })).toBe('settle');
});
test('B2.3 only text-less rows of the person become shapes', () => {
  const read = (text: string, images = 1, alt = false, time = false) => ({
    text,
    images,
    hasAltText: alt,
    hasTimeElement: time,
  });
  expect(
    textlessShapes(
      [
        read(''),
        read('synth_fern\n2w', 0),
        read('synth_fern\n🌿🔥\n1d', 0, false, true),
        read('synth_fern\nGenerated words\n1d'),
        read('generated_other\n🌿\n1d'),
        read('', 0, true),
      ],
      'synth_fern',
    ),
  ).toEqual([
    { rowClass: 'image', hasTimeLabel: false, hasAltText: false, images: 1 },
    { rowClass: 'empty', hasTimeLabel: true, hasAltText: false, images: 0 },
    {
      rowClass: 'emoji-only',
      hasTimeLabel: true,
      hasAltText: false,
      images: 0,
    },
    { rowClass: 'empty', hasTimeLabel: false, hasAltText: true, images: 0 },
  ]);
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
