import { expect, test } from 'vitest';
import { summarizeListRun } from '../../../e2e/fake-instagram/list-run-diagnostic.ts';
import type { ListRunFacts } from '../../../e2e/fake-instagram/list-run-diagnostic.ts';
import { LIST_DELETE_REQUEST } from './list-delete.ts';

/**
 * DIAG-1: the list success cases' failure message carries closed tokens and
 * numbers only. These cases pin its fields and that entry text, IDs, hosts
 * and paths cannot reach it.
 */
const secret =
  'generated-secret-text https://127.0.0.1:4875/p/Code/ instagram:generated-9';
const facts: ListRunFacts = {
  notices: [
    `Watched comment: ${secret}\n`,
    'Run ended: platform-check. Close the Instagram window.\n',
    'Stop detail: receipt-unconfirmed\n',
  ],
  runs: [
    {
      mode: 'delete',
      endReason: 'platform-check',
      bodyShapes: { 'deletion-protocol': ['v'], stop: ['PLATFORM_CHECK'] },
      pageOpens: 2,
      instagramWarning: null,
      profileReport: {
        unexpectedRequests: [
          { method: 'POST', status: 200, path: secret } as never,
        ],
      },
    },
  ],
  attempts: [
    {
      action: 'delete-comment',
      state: 'sending',
      code: null,
      settles: null,
      route: 'list',
    },
    {
      action: 'delete-comment',
      state: 'ambiguous',
      code: 'PLATFORM_CHECK',
      settles: 'generated',
      route: 'list',
      receipt: {
        method: 'POST',
        path: LIST_DELETE_REQUEST.path,
        status: 200,
        shape: ['status'],
      },
    },
  ],
  report: {
    stop: 'PLATFORM_CHECK',
    endReason: 'platform-check',
    warning: null,
    watchedRoute: 'list',
    completed: 0,
    accepted: false,
    runId: secret,
  },
  requests: [[0]],
  removed: [0],
  answerStatuses: [200],
  targetIndex: 2,
};
test('DIAG-1 the list run diagnostic names the stop with closed tokens and numbers only', () => {
  const text = summarizeListRun(facts);
  expect(JSON.parse(text)).toEqual({
    stopDetail: 'receipt-unconfirmed',
    runEnded: 'platform-check',
    phase: 'settled',
    report: {
      stop: 'PLATFORM_CHECK',
      endReason: 'platform-check',
      warning: null,
      watchedRoute: 'list',
      completed: 0,
      accepted: false,
    },
    run: {
      endReason: 'platform-check',
      stop: ['PLATFORM_CHECK'],
      bodyShapeKeys: ['deletion-protocol', 'stop'],
      listReceiptShape: null,
      pageOpens: 2,
      warning: null,
      unexpectedRequests: [['POST', 200]],
    },
    journal: [
      { state: 'sending', route: 'list', code: null, receipt: null },
      {
        state: 'ambiguous',
        route: 'list',
        code: 'PLATFORM_CHECK',
        receipt: {
          method: 'POST',
          status: 200,
          shape: ['status'],
          listPath: true,
        },
      },
    ],
    listRequests: {
      sent: 1,
      indicesPerRequest: [1],
      answerStatus: [200],
      removedCount: 1,
      removedTarget: false,
    },
  });
  for (const part of [
    'generated-secret-text',
    '127.0.0.1',
    '/p/',
    'instagram:',
    LIST_DELETE_REQUEST.path,
  ])
    expect(text).not.toContain(part);
});
test('DIAG-1 phases before the request', () => {
  const before = JSON.parse(
    summarizeListRun({ ...facts, attempts: [], requests: [], removed: [] }),
  ) as { phase: string };
  expect(before.phase).toBe('before-sending');
  const waiting = JSON.parse(
    summarizeListRun({
      ...facts,
      attempts: [facts.attempts[0]!],
      requests: [],
      removed: [],
    }),
  ) as { phase: string };
  expect(waiting.phase).toBe('sending-without-request');
});
