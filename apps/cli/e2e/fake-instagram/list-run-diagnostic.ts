import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Item } from '@socialprune/core';
import type { SQLiteStore } from '../../src/workspace/sqlite-store.ts';
import { LIST_DELETE_REQUEST } from '../../src/browser/instagram/list-delete.ts';
import { listDeletionAnswer } from './list-delete-page.ts';
import type { ListDeleteCase } from './list-delete-page.ts';

/**
 * DIAG-1 (hidden runs 2868 and 2889): the list success cases ended
 * PLATFORM_CHECK with no deletion and their failure message named no cause.
 * This builds the message from closed tokens and numbers only: no entry
 * text, IDs, handles, hosts or paths. Test-only; it changes no behavior.
 */
const TOKEN = /^[A-Za-z0-9_.-]{1,64}$/u;
const token = (value: unknown): string | null =>
  typeof value === 'string' && TOKEN.test(value) ? value : null;
const tokens = (value: unknown): string[] | null =>
  Array.isArray(value) ? value.map(token).filter((t) => t !== null) : null;
const count = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

export interface ListRunFacts {
  notices: readonly string[];
  runs: readonly {
    mode: string;
    endReason: string | null;
    bodyShapes: Record<string, unknown>;
    pageOpens?: unknown;
    instagramWarning?: { kind?: unknown } | null;
    profileReport?: {
      unexpectedRequests?: readonly { method?: unknown; status?: unknown }[];
    } | null;
  }[];
  attempts: readonly {
    action: string;
    state: string;
    code: string | null;
    settles?: string | null;
    route?: string;
    receipt?: {
      method?: unknown;
      path?: unknown;
      status?: unknown;
      shape?: unknown;
    };
  }[];
  report: Record<string, unknown> | null;
  requests: readonly (readonly number[])[];
  removed: readonly number[];
  answerStatuses: readonly number[];
  targetIndex: number | null;
}
/** The closed diagnostic of one list run, as a one-line JSON message. */
export function summarizeListRun(facts: ListRunFacts): string {
  const notice = (pattern: RegExp) => {
    for (const text of facts.notices) {
      const match = pattern.exec(text);
      if (match) return token(match[1]);
    }
    return null;
  };
  const run = [...facts.runs].reverse().find((r) => r.mode === 'delete');
  const deletions = facts.attempts.filter((a) => a.action === 'delete-comment');
  const list = deletions.filter((a) => a.route === 'list');
  const sent = facts.requests.length;
  const removedTarget =
    facts.targetIndex === null
      ? null
      : facts.removed.includes(facts.targetIndex);
  const phase = !list.some((a) => a.state === 'sending')
    ? 'before-sending'
    : sent === 0
      ? 'sending-without-request'
      : list.some((a) => a.settles && a.state !== 'sending')
        ? 'settled'
        : 'request-sent-unsettled';
  const report = facts.report ?? {};
  return JSON.stringify({
    stopDetail: notice(/^Stop detail: (\S+)\s*$/mu),
    runEnded: notice(/^Run ended: ([a-z-]+)\./mu),
    phase,
    report: {
      stop: token(report['stop']),
      endReason: token(report['endReason']),
      warning: token(report['warning']),
      watchedRoute: token(report['watchedRoute']),
      completed: count(report['completed']),
      accepted:
        typeof report['accepted'] === 'boolean' ? report['accepted'] : null,
    },
    run: run
      ? {
          endReason: token(run.endReason),
          stop: tokens(run.bodyShapes['stop']),
          bodyShapeKeys: Object.keys(run.bodyShapes).map(token),
          listReceiptShape: tokens(run.bodyShapes['delete-comment-list']),
          pageOpens: count(run.pageOpens),
          warning: token(run.instagramWarning?.kind),
          unexpectedRequests: (run.profileReport?.unexpectedRequests ?? []).map(
            (r) => [token(r.method), count(r.status)],
          ),
        }
      : null,
    journal: deletions.map((a) => ({
      state: token(a.state),
      route: token(a.route) ?? 'post',
      code: token(a.code),
      receipt: a.receipt
        ? {
            method: token(a.receipt.method),
            status: count(a.receipt.status),
            shape: tokens(a.receipt.shape),
            listPath: a.receipt.path === LIST_DELETE_REQUEST.path,
          }
        : null,
    })),
    listRequests: {
      sent,
      indicesPerRequest: facts.requests.map((r) => r.length),
      answerStatus: facts.answerStatuses,
      removedCount: facts.removed.length,
      removedTarget,
    },
  });
}
/** Reads the facts of the latest list run of a generated test workspace. */
export async function listRunDiagnostic(input: {
  notices: readonly string[];
  store: SQLiteStore;
  root: string;
  server: { listDeleteAttempts: number[][]; listRemoved: Set<number> };
  items: readonly Item[];
  targetId: string | null;
  scenario: ListDeleteCase;
}): Promise<string> {
  try {
    const journal = await input.store.browserJournal();
    let report: Record<string, unknown> | null = null;
    const reports = join(input.root, 'context', 'instagram');
    const file = (await readdir(reports).catch(() => []))
      .filter((name) => name.startsWith('delete-'))
      .sort()
      .at(-1);
    if (file)
      report = JSON.parse(
        await readFile(join(reports, file), 'utf8'),
      ) as Record<string, unknown>;
    const targetIndex = input.targetId
      ? input.items.findIndex((item) => item.id === input.targetId)
      : -1;
    return summarizeListRun({
      notices: input.notices,
      runs: journal.runs,
      attempts: journal.attempts,
      report,
      requests: input.server.listDeleteAttempts,
      removed: [...input.server.listRemoved],
      answerStatuses: input.server.listDeleteAttempts.map(
        (indices) =>
          listDeletionAnswer(input.scenario, indices, input.items.length)
            .status,
      ),
      targetIndex: targetIndex < 0 ? null : targetIndex,
    });
  } catch (error) {
    return JSON.stringify({
      diagnosticFailed:
        error instanceof Error ? (token(error.name) ?? 'Error') : 'unknown',
    });
  }
}
