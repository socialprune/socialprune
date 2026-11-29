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

/** B2.4: what a no-row comment's widened day-before/day/day-after read saw. */
export interface WidenedRead {
  readbackMatched: boolean;
  rows: { dayBefore: number; day: number; dayAfter: number } | null;
  candidates: number;
}
export type NoRowDecision =
  | {
      kind: 'not-visible';
      evidence: {
        readbackMatched: true;
        rows: { dayBefore: 0; day: 0; dayAfter: 0 };
      };
    }
  | { kind: 'candidates' }
  | { kind: 'no-row' };
/**
 * B2.4: one widened re-read after `no-row`. Only a read-back filter that
 * matched and zero rows on all three days settle `not-visible`; candidates
 * continue as a normal read; anything else keeps today's `no-row`.
 */
export function noRowDecision(read: WidenedRead | null): NoRowDecision {
  if (!read || !read.readbackMatched || !read.rows) return { kind: 'no-row' };
  if (read.candidates > 0) return { kind: 'candidates' };
  const { dayBefore, day, dayAfter } = read.rows;
  if (dayBefore === 0 && day === 0 && dayAfter === 0)
    return {
      kind: 'not-visible',
      evidence: {
        readbackMatched: true,
        rows: { dayBefore: 0, day: 0, dayAfter: 0 },
      },
    };
  return { kind: 'no-row' };
}
/** The widened filter's start and end, one calendar day either side. */
export function widenedWindow(day: string): { start: string; end: string } {
  const at = Date.parse(`${day}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day) || Number.isNaN(at))
    throw new Error('Generated day is not a calendar day');
  const shift = (days: number) =>
    new Date(at + days * 86_400_000).toISOString().slice(0, 10);
  return { start: shift(-1), end: shift(1) };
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
