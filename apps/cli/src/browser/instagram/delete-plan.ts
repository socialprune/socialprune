import { createHash } from 'node:crypto';
import type {
  BrowserAttempt,
  BrowserRun,
  DecisionEvent,
  InstagramContext,
  Item,
} from '@socialprune/core';
import {
  repliesObserved,
  validateInstagramContextItem,
} from '@socialprune/core';
import type { WorkspaceStore } from '@socialprune/core/workspace/store';
import type { PlannedEntry } from '../../workspace/browser-journal.ts';
import { CliError } from '../../cli/errors.ts';
import { dateInZone } from '../pace.ts';
import { instagramHandle, normalize, ownerName } from './plan.ts';
import { LIST_DELETE_MANUAL, listDeleteBlock } from './list-delete.ts';
import type { ListDeleteManual } from './list-delete.ts';

export type InstagramDeleteRow = PlannedEntry & {
  action: 'delete-comment';
  context: InstagramContext & { confirmedBy: 'post' };
};
/** B1: a list-confirmed comment, deleted through the comments list. */
export type InstagramListDeleteRow = PlannedEntry & {
  action: 'delete-comment';
  context: InstagramContext & { confirmedBy: 'list' };
};
/**
 * B3.1: closed eligibility classes of every marked Instagram comment; counts
 * only, no content.
 */
export interface InstagramEligibility {
  post: { matchedExport: number; notInExport: number; accountDiffers: number };
  list: number;
  listManual: Record<ListDeleteManual, number>;
  /** B1.6: list deletions whose likes and replies cannot be read on the post. */
  listArchiveNotReadable: number;
}
export interface InstagramDeletePlan {
  accountKey: string;
  handle: string;
  timeZone: string;
  day: string;
  rows: InstagramDeleteRow[];
  /** B1: planned list deletions, bound into `hash` beside the post rows. */
  listRows: InstagramListDeleteRow[];
  eligibility: InstagramEligibility;
  hash: string;
  canary: boolean;
  /** B1: the list mode's own watched-canary requirement. */
  listCanary: boolean;
  archiveMissing: { likes: number; replies: number; both: number };
  archiveCapped: number;
  manual: {
    noContext: number;
    list: number;
    noOwner: number;
    identity: number;
    unresolved: number;
  };
}
export const INSTAGRAM_DELETE_WARNING = {
  en: "Instagram's rules do not allow this kind of automation. Instagram can lock or suspend your account, even at this pace. This run deletes only your marked, uniquely identified comments, through your signed-in browser. SocialPrune does not hide program control. A comment on a reel shared to Facebook can be removed there too. Use it only for your own account and only if you accept this.",
  de: 'Die Regeln von Instagram erlauben diese Art von Automatisierung nicht. Instagram kann dein Konto dafür sperren oder einschränken, auch bei diesem Tempo. Dieser Lauf löscht nur deine markierten, eindeutig identifizierten Kommentare in deinem angemeldeten Browser. SocialPrune verbirgt die Programmsteuerung nicht. Ein Kommentar zu einem auf Facebook geteilten Reel kann auch dort entfernt werden. Nutze es nur für dein eigenes Konto und nur, wenn du das in Kauf nimmst.',
};
export const INSTAGRAM_DELETION_PROTOCOL = 'ig-del-v1-a-1';
/**
 * Presence is the read receipt: a null count and an empty reply list qualify.
 * An incomplete reply set (REPLY-SET-2) still counts as replies missing.
 */
export function instagramArchiveMissing(context: InstagramContext) {
  const likes = context.likes === undefined,
    replies = !repliesObserved(context.replies);
  return likes && replies
    ? 'both'
    : likes
      ? 'likes'
      : replies
        ? 'replies'
        : null;
}
/** Re-read current evidence, not just the context snapshot in a dry-run plan. */
export async function requireInstagramArchive(
  store: WorkspaceStore,
  row: InstagramDeleteRow,
): Promise<void> {
  await store.read(async (tx) => {
    const current = await tx.instagramContext.get(row.item.id);
    if (
      !current ||
      instagramArchiveMissing(current) !== null ||
      JSON.stringify(current) !== JSON.stringify(row.context)
    )
      throw new CliError('RUN_STOPPED');
  });
}
/**
 * Whether the next run must be a watched canary, per route. A canary counts
 * for the route its watched attempt took (B1: a list canary for the list
 * mode, a post canary for the post mode). Every historical ambiguous or
 * unsettled attempt and every shape-changed stop requires a new one on both.
 */
export function instagramCanaryState(
  accountKey: string,
  runs: readonly BrowserRun[],
  attempts: readonly BrowserAttempt[],
): { canary: boolean; listCanary: boolean } {
  let acceptedAt = 0,
    acceptedListAt = 0,
    invalidatedAt = 0;
  const deletionRuns = new Set<string>();
  for (const run of runs)
    if (
      run.accountKey === accountKey &&
      run.platform === 'instagram' &&
      run.mode === 'delete'
    ) {
      deletionRuns.add(run.runId);
      if (
        run.endReason === 'canary' &&
        run.canaryAcceptedAt &&
        run.bodyShapes['deletion-protocol']?.join(',') ===
          INSTAGRAM_DELETION_PROTOCOL
      ) {
        const list = attempts.some(
          (a) =>
            a.runId === run.runId &&
            a.action === 'delete-comment' &&
            a.route === 'list',
        );
        const at = Date.parse(run.canaryAcceptedAt);
        if (list) acceptedListAt = Math.max(acceptedListAt, at);
        else acceptedAt = Math.max(acceptedAt, at);
      }
      if (
        run.bodyShapes['stop']?.some((code) =>
          ['INSTAGRAM_SHAPE_CHANGED', 'SHAPE_CHANGED'].includes(code),
        )
      )
        invalidatedAt = Math.max(
          invalidatedAt,
          Date.parse(run.endedAt ?? run.startedAt),
        );
    }
  for (const attempt of attempts)
    if (
      deletionRuns.has(attempt.runId) &&
      attempt.action === 'delete-comment' &&
      (attempt.state === 'ambiguous' ||
        (attempt.state === 'sending' &&
          !attempts.some(
            (settlement) => settlement.settles === attempt.attemptId,
          )))
    )
      invalidatedAt = Math.max(invalidatedAt, Date.parse(attempt.at));
  return {
    canary: acceptedAt === 0 || invalidatedAt >= acceptedAt,
    listCanary: acceptedListAt === 0 || invalidatedAt >= acceptedListAt,
  };
}
export async function planInstagramDeletion(
  store: WorkspaceStore,
  accountKey: string,
  now = new Date(),
): Promise<InstagramDeletePlan> {
  return store.read(async (tx) => {
    const meta = await tx.meta.get();
    const timeZone =
      meta.settings.timeZone ??
      Intl.DateTimeFormat().resolvedOptions().timeZone;
    let handle = '',
      found = false;
    for await (const imported of tx.imports.iterate()) {
      const account =
        imported.platform === 'instagram' && imported.status === 'complete'
          ? imported.accounts.find((a) => a.key === accountKey)
          : undefined;
      if (account) {
        found = true;
        handle = account.handle ?? '';
      }
    }
    if (!found) throw new CliError('ACCOUNT_REQUIRED');
    if (handle) instagramHandle(handle);
    const decisions = new Map<string, DecisionEvent>();
    for await (const event of tx.decisionEvents.iterate())
      decisions.set(event.itemId, event);
    const attempts = [];
    for await (const attempt of tx.browserAttempts.iterate())
      attempts.push(attempt);
    const runs = [];
    for await (const run of tx.browserRuns.iterate()) runs.push(run);
    const { canary, listCanary } = instagramCanaryState(
      accountKey,
      runs,
      attempts,
    );
    const manual = {
      noContext: 0,
      list: 0,
      noOwner: 0,
      identity: 0,
      unresolved: 0,
    };
    const rows: InstagramDeleteRow[] = [],
      listRows: InstagramListDeleteRow[] = [],
      items: Item[] = [];
    const eligibility: InstagramEligibility = {
      post: { matchedExport: 0, notInExport: 0, accountDiffers: 0 },
      list: 0,
      listManual: Object.fromEntries(
        LIST_DELETE_MANUAL.map((cause) => [cause, 0]),
      ) as Record<ListDeleteManual, number>,
      listArchiveNotReadable: 0,
    };
    const archiveMissing = { likes: 0, replies: 0, both: 0 };
    let archiveCapped = 0;
    // The account's latest exported Instagram item of any kind (export edge).
    let latestAt = Number.NEGATIVE_INFINITY;
    for await (const stored of tx.items.iterate())
      if (
        stored.item.platform === 'instagram' &&
        stored.item.account.key === accountKey &&
        (await tx.imports.get(stored.importId))?.status === 'complete'
      ) {
        const at = Date.parse(stored.item.createdAt);
        if (at > latestAt) latestAt = at;
        if (stored.item.kind === 'comment') items.push(stored.item);
      }
    for (const item of items) {
      const state = await tx.state.get(item.id),
        decision = decisions.get(item.id);
      if (
        state?.decision !== 'delete' ||
        state.outcome !== 'unknown' ||
        decision?.value !== 'delete' ||
        decision.source.kind !== 'human'
      )
        continue;
      const context = await tx.instagramContext.get(item.id);
      if (!context) {
        manual.noContext++;
        continue;
      }
      try {
        validateInstagramContextItem(context, item);
      } catch {
        manual.identity++;
        continue;
      }
      const own = attempts.filter(
        (a) => a.itemId === item.id && a.action !== 'confirm-comment',
      );
      const unresolved = own.some(
        (a) =>
          ['sending', 'ambiguous'].includes(a.state) &&
          !own.some((b) => b.settles === a.attemptId),
      );
      // B1 and B3.1 (2026-11-24 13:44 local): a list confirmation deletes
      // through the comments list, guarded against a wrong comment.
      if (context.confirmedBy === 'list') {
        manual.list++;
        const block = unresolved
          ? 'unresolved'
          : listDeleteBlock(item, items, latestAt);
        if (block) {
          eligibility.listManual[block]++;
          continue;
        }
        eligibility.list++;
        eligibility.listArchiveNotReadable++;
        listRows.push({
          item,
          decision,
          context: context,
          action: 'delete-comment',
        });
        continue;
      }
      // B3.1: noOwner no longer holds a comment back; it stays 0 for readers
      // of the version-13 dry-run shape. `manual.list` counts list
      // confirmations, which B1 now plans in listRows.
      if (
        !normalize(item.text) ||
        context.post.ownerCount !== 1 ||
        items.some(
          (other) =>
            other.id !== item.id &&
            normalize(other.text) === normalize(item.text) &&
            (!other.reference.ownerHandle ||
              ownerName(other.reference.ownerHandle) ===
                ownerName(item.reference.ownerHandle ?? '')) &&
            Math.abs(
              Date.parse(other.createdAt) - Date.parse(item.createdAt),
            ) <= 120000,
        )
      ) {
        manual.identity++;
        continue;
      }
      if (unresolved) {
        manual.unresolved++;
        continue;
      }
      const missing = instagramArchiveMissing(context);
      if (missing) {
        archiveMissing[missing]++;
        continue;
      }
      if (context.replies!.capped) archiveCapped++;
      eligibility.post[
        context.ownerCheck === 'matched-export'
          ? 'matchedExport'
          : context.ownerCheck === 'not-in-export'
            ? 'notInExport'
            : 'accountDiffers'
      ]++;
      rows.push({
        item,
        decision,
        context: context,
        action: 'delete-comment',
      });
    }
    const order = (a: { item: Item }, b: { item: Item }) =>
      a.item.createdAt.localeCompare(b.item.createdAt) ||
      a.item.id.localeCompare(b.item.id);
    rows.sort(order);
    listRows.sort(order);
    const day = dateInZone(now, timeZone);
    const hash = createHash('sha256')
      .update(
        JSON.stringify({
          accountKey,
          protocol: INSTAGRAM_DELETION_PROTOCOL,
          archivePolicy: 'del-archiv-1-a',
          day,
          timeZone,
          canary,
          rows: rows.map(({ item, decision, context }) => ({
            item,
            decision: decision.eventId,
            context,
          })),
          // Parent review of 2026-11-29: list deletions are bound to the
          // reviewed plan like post rows, so a run re-derives and compares
          // them before acting. Without list rows the hash stays as before.
          ...(listRows.length
            ? {
                listCanary,
                listRows: listRows.map(({ item, decision, context }) => ({
                  item,
                  decision: decision.eventId,
                  context,
                })),
              }
            : {}),
        }),
      )
      .digest('hex');
    return {
      accountKey,
      handle,
      timeZone,
      day,
      rows,
      listRows,
      eligibility,
      hash,
      canary,
      listCanary,
      manual,
      archiveMissing,
      archiveCapped,
    };
  });
}
export type InstagramDeleteStep =
  | { route: 'post'; row: InstagramDeleteRow }
  | { route: 'list'; row: InstagramListDeleteRow };
/** B1: list rows a list canary may try before one reaches the final click. */
export const LIST_CANARY_TRIES = 5;
/**
 * B1: what a deletion run acts on. A required canary with rows to act on is
 * the whole run: the post canary is the first post row; the list canary is
 * the first list row that is still found as one row on its day, at most
 * LIST_CANARY_TRIES, and the run ends after its one deletion. A post canary
 * never accepts the list mode and a list canary never the post mode. Without
 * a required canary the post rows run first, then the list rows.
 */
export function instagramDeleteSelection(
  plan: Pick<
    InstagramDeletePlan,
    'rows' | 'listRows' | 'canary' | 'listCanary'
  >,
): { canary: 'post' | 'list' | null; steps: InstagramDeleteStep[] } {
  if (plan.canary && plan.rows.length)
    return { canary: 'post', steps: [{ route: 'post', row: plan.rows[0]! }] };
  if (plan.listCanary && plan.listRows.length)
    return {
      canary: 'list',
      steps: plan.listRows
        .slice(0, LIST_CANARY_TRIES)
        .map((row) => ({ route: 'list' as const, row })),
    };
  return {
    canary: null,
    steps: [
      ...(plan.canary
        ? []
        : plan.rows.map((row) => ({ route: 'post' as const, row }))),
      ...(plan.listCanary
        ? []
        : plan.listRows.map((row) => ({ route: 'list' as const, row }))),
    ],
  };
}
export function instagramDeleteSummary(
  plan: InstagramDeletePlan,
  lang: 'en' | 'de',
) {
  return {
    dryRun: true,
    planned: plan.rows.length,
    // B3.1: counts by closed eligibility class. B1: list deletions run
    // through the list mode, with their own watched canary.
    eligibility: plan.eligibility,
    listPlanned: plan.listRows.length,
    listCanary: plan.listCanary,
    // B1: the watched first comment of the next run and its route.
    watched: (() => {
      const selection = instagramDeleteSelection(plan);
      return selection.canary
        ? {
            route: selection.canary,
            itemId: selection.steps[0]!.row.item.id,
          }
        : null;
    })(),
    manual: plan.manual,
    archiveMissing: plan.archiveMissing,
    archiveCapped: plan.archiveCapped,
    canary: plan.canary,
    canaryItemId: plan.canary ? (plan.rows[0]?.item.id ?? null) : null,
    planHash: plan.hash,
    timeZone: plan.timeZone,
    secondsPerStep: 30,
    attemptsPerBatch: 10,
    batchPauseSeconds: 900,
    attemptsPerDay: 50,
    warning: INSTAGRAM_DELETE_WARNING[lang],
  };
}
export function instagramArchiveWaitText(
  plan: InstagramDeletePlan,
  lang: 'en' | 'de',
) {
  const likes = plan.archiveMissing.likes + plan.archiveMissing.both;
  const replies = plan.archiveMissing.replies + plan.archiveMissing.both;
  return lang === 'de'
    ? `${likes} Kommentare warten auf gelesene Likes, ${replies} auf gelesene Antworten; ${plan.archiveMissing.both} fehlen beide. Sie bleiben stehen. ${plan.archiveCapped} geplante Kommentare haben begrenzt gelesene Antworten.`
    : `Likes still need to be read for ${likes} comments, replies for ${replies}; ${plan.archiveMissing.both} lack both. They stay on Instagram. ${plan.archiveCapped} planned comments have capped replies observations.`;
}
