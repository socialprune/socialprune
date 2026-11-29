import type { Item } from '@socialprune/core';
import { INSTAGRAM_LIST_DELETE_PATH } from '@socialprune/core';
import { normalize, ownerName } from './plan.ts';

/**
 * B1 (the maintainer's decision of 2026-11-24 13:44 local: "Sie sollten auch
 * gelöscht werden, wenn der Beitrag halt nicht gefunden worden ist"): a
 * comment confirmed only through the comments list is deleted through
 * Instagram's own Your activity > Comments > Select > Delete route, with
 * guards against deleting a wrong comment. These are the pure decisions; the
 * driver only reads the page and acts on their answers.
 */
export const LIST_DELETE_MANUAL = [
  'textless',
  'twin-36h',
  'no-row',
  'several-rows',
  'unresolved',
  'export-edge',
] as const;
export type ListDeleteManual = (typeof LIST_DELETE_MANUAL)[number];

/**
 * Parent review of 2026-11-29 (W3): a same-text comment written after the
 * export on the export's last days is not in the export, so the twin check
 * cannot see it. A list-confirmed comment whose export time lies within 48
 * hours before the account's latest exported Instagram item stays manual.
 */
export const LIST_EDGE_MS = 48 * 3_600_000;
export function listExportEdge(item: Item, latestAt: number): boolean {
  const at = Date.parse(item.createdAt);
  return Number.isFinite(latestAt) && latestAt - at <= LIST_EDGE_MS;
}

/** B1.1: another comment of his with the same text within 36 hours. */
export const LIST_TWIN_MS = 36 * 3_600_000;
/** Normalized text; a missing text reads as empty. */
function textOf(item: Pick<Item, 'text'>): string {
  return normalize(item.text ?? '');
}
export function listTwin(item: Item, items: readonly Item[]): boolean {
  const text = textOf(item),
    at = Date.parse(item.createdAt);
  if (!text) return false;
  return items.some(
    (other) =>
      other.id !== item.id &&
      other.account.key === item.account.key &&
      textOf(other) === text &&
      Math.abs(Date.parse(other.createdAt) - at) <= LIST_TWIN_MS,
  );
}
/**
 * B1.1, B1.4 and the export edge: what keeps a list-confirmed comment out of
 * list deletion. `latestAt` is the account's latest exported Instagram item
 * time in milliseconds; an unknown one (not finite) keeps every comment out.
 */
export function listDeleteBlock(
  item: Item,
  items: readonly Item[],
  latestAt: number,
): ListDeleteManual | null {
  if (!textOf(item)) return 'textless';
  if (listTwin(item, items)) return 'twin-36h';
  if (!Number.isFinite(latestAt) || listExportEdge(item, latestAt))
    return 'export-edge';
  return null;
}
/**
 * B1.1: on the day-filtered list, exactly one row carries exactly the
 * exported normalized text under his username. Rows without text never
 * qualify (B1.4).
 */
export function listTargetRow(
  rows: readonly { username: string; text: string }[],
  item: Item,
  handle: string,
):
  | { kind: 'row'; index: number }
  | { kind: 'manual'; cause: 'no-row' | 'several-rows' } {
  const text = textOf(item);
  if (!text) return { kind: 'manual', cause: 'no-row' };
  const matches = rows
    .map((row, index) => ({ row, index }))
    .filter(
      ({ row }) =>
        normalize(row.text) !== '' &&
        ownerName(row.username) === ownerName(handle) &&
        normalize(row.text) === text,
    );
  if (matches.length === 1) return { kind: 'row', index: matches[0]!.index };
  return {
    kind: 'manual',
    cause: matches.length ? 'several-rows' : 'no-row',
  };
}
/**
 * B1.2: after selecting the row, the page must report exactly one selected
 * row, and the confirmation must name exactly one comment. Anything else
 * cancels before Delete and stops.
 */
export function selectionAllowsDelete(input: {
  selected: number;
  confirmationNames: number | null;
}): boolean {
  return input.selected === 1 && input.confirmationNames === 1;
}
/**
 * The number a confirmation dialog names, from its closed English or German
 * wording; null for any other wording.
 */
export function confirmationCount(text: string): number | null {
  const value = normalize(text);
  const match =
    /^Delete (\d+) comments?\?/u.exec(value) ??
    /^(\d+) Kommentare? löschen\?/u.exec(value);
  return match ? Number(match[1]) : null;
}
/**
 * B1.3: the same day filtered again must show the target gone and exactly
 * one row fewer; only then the attempt settles as deleted. Anything else is
 * ambiguous: the run stops and a resend stays blocked.
 */
export function listDeleteReadBack(input: {
  before: readonly { username: string; text: string }[];
  after: readonly { username: string; text: string }[] | null;
  readbackMatched: boolean;
  item: Item;
  handle: string;
}): 'deleted' | 'ambiguous' {
  const { before, after, item, handle } = input;
  if (!after || !input.readbackMatched) return 'ambiguous';
  if (after.length !== before.length - 1) return 'ambiguous';
  if (listTargetRow(before, item, handle).kind !== 'row') return 'ambiguous';
  const remaining = listTargetRow(after, item, handle);
  return remaining.kind === 'manual' && remaining.cause === 'no-row'
    ? 'deleted'
    : 'ambiguous';
}
/**
 * B1.3: a list attempt settles deleted only when the one admitted request got
 * an accepted answer and the re-read day lost exactly the target; anything
 * else after the final click is ambiguous and stops the run.
 */
export function listDeleteSettlement(input: {
  receiptAccepted: boolean;
  outcome: 'deleted' | 'ambiguous';
}): 'deleted' | 'ambiguous' {
  return input.receiptAccepted && input.outcome === 'deleted'
    ? 'deleted'
    : 'ambiguous';
}
/**
 * B1.2: the only page controls a list deletion may press, by closed role.
 * The request guard admits only Instagram's comment delete operation.
 */
export const LIST_DELETE_CONTROLS = [
  'select',
  'row-select',
  'delete',
  'confirm-delete',
  // B1.2: "else cancel and stop"; Cancel only closes the confirmation.
  'cancel',
] as const;
export type ListDeleteControl = (typeof LIST_DELETE_CONTROLS)[number];

/**
 * B1.2: the one request a list deletion may let through. This is the
 * generated fake's model of Instagram's list delete operation; the real
 * operation, its fields and its answer are unmeasured, so a real run needs a
 * watched canary that confirms them before this constant is trusted.
 */
export const LIST_DELETE_REQUEST = {
  method: 'POST',
  // A `delete` path segment, so the reading guard's existing rule aborts it
  // unless this capability admits it. Core validates receipts against it.
  path: INSTAGRAM_LIST_DELETE_PATH,
} as const;
export type ListDeleteAdmission = 'admit' | 'abort' | 'pass';
/**
 * B1.2: a single-use capability. Before it is armed every request to the
 * delete operation aborts; once armed exactly one passes and the capability
 * is spent. Other requests are left to the reading guard (`pass`), which
 * already aborts every state-changing one.
 */
export function listDeleteCapability() {
  let armed = false,
    spent = false;
  return {
    arm() {
      if (spent) throw new Error('A list deletion capability is single-use.');
      armed = true;
    },
    get spent() {
      return spent;
    },
    admit(request: { method: string; path: string }): ListDeleteAdmission {
      if (
        request.method.toUpperCase() !== LIST_DELETE_REQUEST.method ||
        request.path !== LIST_DELETE_REQUEST.path
      )
        return 'pass';
      if (!armed || spent) return 'abort';
      armed = false;
      spent = true;
      return 'admit';
    },
  };
}
