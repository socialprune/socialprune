import type { Item } from '@socialprune/core';
import { normalize, ownerName } from './plan.ts';
import { postOwnerCheck } from './selectors.ts';
import type { ConfirmationResult, PostProjection } from './selectors.ts';

/**
 * B2.1 (the maintainer's decision of 2026-11-24 13:44 local, "Das solltest
 * du auch hinzufügen accordingly"): a comment the post did not show
 * confirms its post through the filtered list when exactly one candidate row
 * carries the exact normalized text under the person's username and the
 * post's own owner links name one account the first profile link names. With
 * an exported owner that account must equal it (IG-8); without one the list
 * confirmation is `not-in-export`. A differing account never confirms
 * through the list.
 */
export function listConfirmation(input: {
  result: ConfirmationResult;
  candidates: readonly { username: string; text: string }[];
  handle: string;
  item: Item;
  post: Pick<PostProjection, 'owner' | 'ownerCount' | 'ownerMatchesProfile'>;
}): 'matched-export' | 'not-in-export' | null {
  const { result, candidates, handle, item, post } = input;
  if (
    result.state !== 'unconfirmed' ||
    result.code !== 'not-shown' ||
    candidates.length !== 1 ||
    ownerName(candidates[0]!.username) !== ownerName(handle) ||
    normalize(candidates[0]!.text) !== normalize(item.text)
  )
    return null;
  const check = postOwnerCheck(post, item);
  return check === 'matched-export' || check === 'not-in-export' ? check : null;
}

/** B2.3: closed element classes of one text-less list row. */
export const TEXTLESS_ROW_CLASSES = [
  'image',
  'emoji-only',
  'sticker-or-gif',
  'empty',
  'other',
] as const;
export type TextlessRowClass = (typeof TEXTLESS_ROW_CLASSES)[number];
export interface TextlessRowShape {
  rowClass: TextlessRowClass;
  hasTimeLabel: boolean;
  hasAltText: boolean;
  images: number;
}
/** B2.3: count-only summary of one day's text-less rows; no matching. */
export function textlessDiagnostic(rows: readonly TextlessRowShape[]) {
  const classes = Object.fromEntries(
    TEXTLESS_ROW_CLASSES.map((value) => [value, 0]),
  ) as Record<TextlessRowClass, number>;
  let withTimeLabel = 0,
    withAltText = 0,
    images = 0;
  for (const row of rows) {
    classes[row.rowClass]++;
    if (row.hasTimeLabel) withTimeLabel++;
    if (row.hasAltText) withAltText++;
    images += Math.max(0, Math.trunc(row.images));
  }
  return { rows: rows.length, classes, withTimeLabel, withAltText, images };
}
/** Closed text class of a list row's visible text, never the text itself. */
export function textlessClass(text: string, images: number): TextlessRowClass {
  const value = normalize(text);
  if (!value) return images > 0 ? 'image' : 'empty';
  if (
    /^[\p{Extended_Pictographic}\p{Emoji_Component}\s\u200d\ufe0f]+$/u.test(
      value,
    )
  )
    return 'emoji-only';
  return 'other';
}

/**
 * B2.3: the shape of one list row as the driver reads it through locators,
 * never a page script; `text` stays in memory and never enters a report.
 */
export interface ListRowRead {
  text: string;
  images: number;
  hasAltText: boolean;
  hasTimeElement: boolean;
}
const ROW_AGE =
  /^\d+\s*(?:y|w|d|h|m|s|years?|weeks?|days?|hours?|minutes?|seconds?)$/u;
/**
 * B2.3: which rows of a read are text-less. A row without any text, a row of
 * only the person's username and an age, and a row of the person whose
 * comment is emoji only, each as a closed shape. Every other row is left out.
 */
export function textlessShapes(
  rows: readonly ListRowRead[],
  handle: string,
): TextlessRowShape[] {
  const own = ownerName(handle);
  return rows.flatMap((row) => {
    const lines = row.text
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter(Boolean);
    const age = lines.length > 0 && ROW_AGE.test(lines.at(-1)!);
    let comment: string | null = null;
    if (!lines.length) comment = '';
    else if (lines.length === 2 && ownerName(lines[0]!) === own && age)
      comment = '';
    else if (lines.length >= 3 && ownerName(lines[0]!) === own && age)
      comment = lines.slice(1, -1).join(' ');
    if (comment === null) return [];
    const rowClass = textlessClass(comment, row.images);
    if (rowClass === 'other') return [];
    return [
      {
        rowClass,
        hasTimeLabel: age || row.hasTimeElement,
        hasAltText: row.hasAltText,
        images: row.images,
      },
    ];
  });
}

/**
 * B2.4 (the maintainer's decision of 2026-11-24 13:44 local): a `no-row`
 * comment gets one more read with the reading filter widened by one more day
 * on each side. The list shows only relative ages, so rows cannot be
 * attributed to single days; the evidence counts the rows of each read.
 */
export const NO_ROW_WIDEN_DAYS = 1;
export interface NoRowReads {
  first: { readbackMatched: boolean; rows: number };
  widened: {
    readbackMatched: boolean;
    rows: number;
    candidates: number;
  } | null;
}
export type NoRowDecision =
  | {
      kind: 'not-visible';
      evidence: {
        readbackMatched: true;
        widenedDays: typeof NO_ROW_WIDEN_DAYS;
        rows: { first: number; widened: number };
      };
    }
  | { kind: 'candidates' }
  | { kind: 'no-row' };
/**
 * B2.4: candidates on the widened read continue as a normal read. Both
 * filters read back as chosen and still no candidate settle `not-visible`;
 * anything else, including no widened read, keeps today's `no-row`.
 */
export function noRowDecision(reads: NoRowReads): NoRowDecision {
  const { first, widened } = reads;
  if (!widened) return { kind: 'no-row' };
  if (widened.candidates > 0) return { kind: 'candidates' };
  if (!first.readbackMatched || !widened.readbackMatched)
    return { kind: 'no-row' };
  const count = (value: number) =>
    Number.isSafeInteger(value) && value >= 0 ? value : null;
  const rows = { first: count(first.rows), widened: count(widened.rows) };
  if (rows.first === null || rows.widened === null) return { kind: 'no-row' };
  return {
    kind: 'not-visible',
    evidence: {
      readbackMatched: true,
      widenedDays: NO_ROW_WIDEN_DAYS,
      rows: { first: rows.first, widened: rows.widened },
    },
  };
}
/**
 * B2.4: whether a step's result starts the comment's single widened re-read.
 * Only a main run's first no-row read with pace and caps left does; a canary,
 * a refresh, a diagnostic and the re-read itself settle as they do today.
 */
export function noRowNext(input: {
  noRow: boolean;
  pending: boolean;
  main: boolean;
  budgetLeft: boolean;
}): 'reread' | 'settle' {
  return input.noRow && !input.pending && input.main && input.budgetLeft
    ? 'reread'
    : 'settle';
}
/** A filter window of calendar days, widened by `days` on each side. */
export function widenedDates(
  window: readonly [string, string],
  days: number,
): [string, string] {
  const shift = (day: string, by: number) => {
    const at = Date.parse(`${day}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(day) || Number.isNaN(at))
      throw new Error('Generated day is not a calendar day');
    return new Date(at + by * 86_400_000).toISOString().slice(0, 10);
  };
  if (!Number.isSafeInteger(days) || days < 0)
    throw new Error('Generated widening is not a day count');
  return [shift(window[0], -days), shift(window[1], days)];
}

/**
 * B4.2: the post a reading step opened for a comment it could not confirm
 * there; kept on the settlement for the click-list link.
 */
export function observedPost(
  code: string,
  post: { kind: 'p' | 'reel'; code: string } | null,
): { kind: 'p' | 'reel'; code: string } | undefined {
  return post &&
    ['not-shown', 'several', 'text'].includes(code) &&
    /^[A-Za-z0-9_-]{1,64}$/u.test(post.code)
    ? { kind: post.kind, code: post.code }
    : undefined;
}
