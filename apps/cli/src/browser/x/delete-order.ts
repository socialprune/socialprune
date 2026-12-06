import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Item } from '@socialprune/core';
import { CliError } from '../../cli/errors.ts';

/**
 * X-OHNEKLICK-1 (the maintainer's words of 2026-12-03 00:42 local): an
 * opt-in written order for `delete x`. It stands in for the person's Start
 * click and lets an automatic check replace the Continue click after each of
 * the two canaries. It can only lower the daily cap; interval, batch and
 * pause have no field, so a strict schema refuses them.
 */
export const DeleteOrderSchema = z.strictObject({
  scope: z.literal('delete-x'),
  account: z.string().regex(/^[A-Za-z0-9_]{1,50}$/),
  givenAt: z.iso.datetime({ offset: true }),
  statement: z.string().trim().min(1).max(10000),
  source: z.string().trim().min(1).max(500),
  acceptCanary: z.literal(true),
  perDay: z.number().int().min(1).max(200).optional(),
});
export interface DeleteOrder {
  value: z.infer<typeof DeleteOrderSchema>;
  sha256: string;
}
/** Reads and checks an order file; any defect is DELETE_ORDER_INVALID. */
export async function readDeleteOrder(
  path: string,
  account: string,
): Promise<DeleteOrder> {
  let bytes: Buffer;
  try {
    bytes = await readFile(path);
  } catch {
    throw new CliError('DELETE_ORDER_INVALID');
  }
  if (bytes.length > 65536) throw new CliError('DELETE_ORDER_INVALID');
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new CliError('DELETE_ORDER_INVALID');
  }
  const parsed = DeleteOrderSchema.safeParse(raw);
  if (
    !parsed.success ||
    parsed.data.account.toLowerCase() !== account.toLowerCase()
  )
    throw new CliError('DELETE_ORDER_INVALID');
  return {
    value: parsed.data,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}
/** The cap an order allows: the lower of the flag and the order, never more. */
export function orderPerDay(
  flag: number | undefined,
  order: DeleteOrder | undefined,
): number | undefined {
  const values = [flag, order?.value.perDay].filter(
    (value): value is number => value !== undefined,
  );
  return values.length ? Math.min(...values) : undefined;
}

/** Closed reasons of a failed automatic canary check. */
export const CANARY_CHECK_REASONS = [
  'canary-present',
  'repost-still-on',
  'repost-state-unknown',
  'original-gone',
  'neighbour-gone',
  'neighbour-other-author',
] as const;
export type CanaryCheckReason = (typeof CANARY_CHECK_REASONS)[number];
export class CanaryCheckFailed extends CliError {
  readonly canaryReason: CanaryCheckReason;
  constructor(reason: CanaryCheckReason) {
    super('X_CANARY_CHECK_FAILED');
    this.canaryReason = reason;
  }
}
/**
 * Up to two own entries next to the canary that this run leaves alone: the
 * nearest older and the nearest newer by creation time. Reposts show another
 * author's post and are left out, as are planned entries, entries with any
 * recorded outcome other than unknown or skipped and entries the journal has
 * already touched.
 */
export function pickNeighbours(
  canary: Item,
  candidates: readonly {
    item: Item;
    outcome: string;
  }[],
  excluded: ReadonlySet<string>,
): Item[] {
  const own = candidates
    .filter(
      ({ item, outcome }) =>
        item.platform === 'x' &&
        item.account.key === canary.account.key &&
        item.id !== canary.id &&
        item.kind !== 'repost' &&
        /^x:\d{1,40}$/.test(item.id) &&
        !excluded.has(item.id) &&
        (outcome === 'unknown' || outcome === 'skipped'),
    )
    .map(({ item }) => item);
  const key = (item: Item) => `${item.createdAt}|${item.id}`;
  const at = key(canary);
  const older = own
    .filter((item) => key(item) < at)
    .sort((a, b) => key(b).localeCompare(key(a)))[0];
  const newer = own
    .filter((item) => key(item) > at)
    .sort((a, b) => key(a).localeCompare(key(b)))[0];
  return [older, newer].filter((item): item is Item => item !== undefined);
}
/** What the page showed for a neighbour: its author, or gone. */
export type NeighbourRead =
  { state: 'gone' } | { state: 'present'; author: string | null };
/** What the page showed for the canary after its settlement. */
export type CanaryRead =
  | { action: 'delete-post'; state: 'gone' | 'present' }
  | {
      action: 'undo-repost';
      state: 'gone' | 'present';
      repost: 'on' | 'off' | 'unknown';
    };
/**
 * The automatic check that replaces the person's Continue. A deleted post
 * must be gone on its own status page; an undone repost must leave the
 * original present with its repost state off; every recorded neighbour must
 * still be present and by the account. Returns the first failed reason.
 */
export function canaryVerdict(input: {
  handle: string;
  canary: CanaryRead;
  neighboursBefore: readonly NeighbourRead[];
  neighboursAfter: readonly NeighbourRead[];
}): CanaryCheckReason | null {
  const own = (read: NeighbourRead | undefined) =>
    read?.state === 'present' &&
    read.author !== null &&
    read.author.toLowerCase() === input.handle.toLowerCase();
  if (input.canary.action === 'delete-post') {
    if (input.canary.state !== 'gone') return 'canary-present';
  } else if (input.canary.state !== 'gone') {
    // REV1: after an undo, the repost's own status page may read gone (the
    // strict gone classification of a deleted post), or still show the post
    // with its repost control off. Nothing else passes. (Before REV1 a gone
    // page stopped as original-gone; the token stays in the closed list.)
    if (input.canary.repost === 'on') return 'repost-still-on';
    if (input.canary.repost !== 'off') return 'repost-state-unknown';
  }
  if (input.neighboursAfter.length !== input.neighboursBefore.length)
    return 'neighbour-gone';
  for (const [index, after] of input.neighboursAfter.entries()) {
    if (after.state !== 'present') return 'neighbour-gone';
    if (!own(after) || !own(input.neighboursBefore[index]))
      return 'neighbour-other-author';
  }
  return null;
}
/**
 * X-NEIGHBOUR-1: a neighbour's BEFORE read, which may also be a page whose
 * focal post stayed unreadable after the settle (focal-count or focal-time).
 */
export type NeighbourBefore =
  NeighbourRead | { state: 'unreadable'; reason: 'focal-count' | 'focal-time' };
/**
 * X-NEIGHBOUR-1: which neighbours the check keeps. A neighbour that is gone,
 * by another author or unreadable before the canary is left out; when an
 * unreadable one was left out and none is kept, the run stops with that
 * reason, as it did before. Without an unreadable neighbour the result is
 * the former rule's.
 */
export function keptNeighbours<T extends string>(
  reads: readonly { id: T; before: NeighbourBefore }[],
  handle: string,
): {
  kept: { id: T; before: NeighbourRead }[];
  stop: 'focal-count' | 'focal-time' | null;
} {
  const kept: { id: T; before: NeighbourRead }[] = [];
  let unreadable: 'focal-count' | 'focal-time' | null = null;
  for (const { id, before } of reads) {
    if (before.state === 'unreadable') unreadable = before.reason;
    else if (!neighbourBeforeReason(before, handle)) kept.push({ id, before });
  }
  return { kept, stop: unreadable && kept.length === 0 ? unreadable : null };
}
/** A neighbour must be present and by the account before the canary runs. */
export function neighbourBeforeReason(
  read: NeighbourRead,
  handle: string,
): CanaryCheckReason | null {
  if (read.state !== 'present') return 'neighbour-gone';
  return read.author?.toLowerCase() === handle.toLowerCase()
    ? null
    : 'neighbour-other-author';
}
