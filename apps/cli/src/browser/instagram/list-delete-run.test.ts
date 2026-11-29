import { expect, test } from 'vitest';
import type { BrowserAttempt, BrowserRun } from '@socialprune/core';
import {
  instagramCanaryState,
  instagramDeleteSelection,
  INSTAGRAM_DELETION_PROTOCOL,
  LIST_CANARY_TRIES,
} from './delete-plan.ts';
import type {
  InstagramDeleteRow,
  InstagramListDeleteRow,
} from './delete-plan.ts';
import { listDeleteSettlement, LIST_DELETE_REQUEST } from './list-delete.ts';
import { listDeleteRequestOk } from './list-delete-permission.ts';
import { instagramDeletionState } from '../../workspace/instagram-delete-pace.ts';

const account = 'instagram:generated-account';
const run = (id: string, accepted: string | null): BrowserRun => ({
  runId: id,
  platform: 'instagram',
  accountKey: account,
  mode: 'delete',
  planHash: 'a'.repeat(64),
  startedAt: '2026-11-01T10:00:00.000Z',
  endedAt: '2026-11-01T10:05:00.000Z',
  endReason: accepted ? 'canary' : 'done',
  bodyShapes: { 'deletion-protocol': [INSTAGRAM_DELETION_PROTOCOL] },
  profileReport: null,
  canaryAcceptedAt: accepted,
});
const attempt = (
  runId: string,
  state: BrowserAttempt['state'],
  at: string,
  route?: 'list',
  settles: string | null = null,
  id = `${runId}-${state}`,
): BrowserAttempt => ({
  seq: 1,
  attemptId: id,
  runId,
  itemId: 'instagram:generated-item',
  action: 'delete-comment',
  state,
  settles,
  at,
  code: null,
  ...(route ? { route } : {}),
});

test('B1 a canary counts only for the route its watched attempt took', () => {
  expect(instagramCanaryState(account, [], [])).toEqual({
    canary: true,
    listCanary: true,
  });
  const post = [run('post', '2026-11-01T10:06:00.000Z')],
    postAttempts = [
      attempt('post', 'sending', '2026-11-01T10:01:00.000Z'),
      attempt(
        'post',
        'deleted',
        '2026-11-01T10:02:00.000Z',
        undefined,
        'post-sending',
      ),
    ];
  expect(instagramCanaryState(account, post, postAttempts)).toEqual({
    canary: false,
    listCanary: true,
  });
  const list = [run('list', '2026-11-01T10:06:00.000Z')],
    listAttempts = [
      attempt('list', 'sending', '2026-11-01T10:01:00.000Z', 'list'),
      attempt(
        'list',
        'deleted',
        '2026-11-01T10:02:00.000Z',
        'list',
        'list-sending',
      ),
    ];
  expect(instagramCanaryState(account, list, listAttempts)).toEqual({
    canary: true,
    listCanary: false,
  });
  // A later ambiguous attempt on either route requires a new canary on both.
  const later = [...post, ...list, run('main', null)];
  const ambiguous = [
    ...postAttempts,
    ...listAttempts,
    attempt('main', 'sending', '2026-11-02T09:00:00.000Z', 'list'),
    attempt(
      'main',
      'ambiguous',
      '2026-11-02T09:01:00.000Z',
      'list',
      'main-sending',
    ),
  ];
  expect(instagramCanaryState(account, later, ambiguous)).toEqual({
    canary: true,
    listCanary: true,
  });
  // Another account's runs never count.
  expect(
    instagramCanaryState('instagram:generated-other', list, listAttempts),
  ).toEqual({ canary: true, listCanary: true });
});

const postRow = (id: string) =>
  ({ item: { id } }) as unknown as InstagramDeleteRow;
const listRow = (id: string) =>
  ({ item: { id } }) as unknown as InstagramListDeleteRow;
test('B1 a required canary is the whole run; otherwise post rows run before list rows', () => {
  const rows = [postRow('p1'), postRow('p2')],
    listRows = Array.from({ length: 7 }, (_, i) => listRow(`l${i}`));
  const ids = (value: ReturnType<typeof instagramDeleteSelection>) =>
    value.steps.map((step) => `${step.route}:${step.row.item.id}`);
  let selection = instagramDeleteSelection({
    rows,
    listRows,
    canary: true,
    listCanary: true,
  });
  expect(selection.canary).toBe('post');
  expect(ids(selection)).toEqual(['post:p1']);
  selection = instagramDeleteSelection({
    rows,
    listRows,
    canary: false,
    listCanary: true,
  });
  expect(selection.canary).toBe('list');
  expect(ids(selection)).toEqual(
    listRows.slice(0, LIST_CANARY_TRIES).map((row) => `list:${row.item.id}`),
  );
  selection = instagramDeleteSelection({
    rows: [],
    listRows,
    canary: true,
    listCanary: true,
  });
  expect(selection.canary).toBe('list');
  selection = instagramDeleteSelection({
    rows,
    listRows: [],
    canary: false,
    listCanary: true,
  });
  expect(selection.canary).toBeNull();
  expect(ids(selection)).toEqual(['post:p1', 'post:p2']);
  selection = instagramDeleteSelection({
    rows,
    listRows,
    canary: false,
    listCanary: false,
  });
  expect(selection.canary).toBeNull();
  expect(ids(selection)).toEqual([
    'post:p1',
    'post:p2',
    ...listRows.map((row) => `list:${row.item.id}`),
  ]);
});
test('B1.3 a list attempt settles deleted only with an accepted answer and the re-read', () => {
  expect(
    listDeleteSettlement({ receiptAccepted: true, outcome: 'deleted' }),
  ).toBe('deleted');
  for (const input of [
    { receiptAccepted: false, outcome: 'deleted' as const },
    { receiptAccepted: true, outcome: 'ambiguous' as const },
    { receiptAccepted: false, outcome: 'ambiguous' as const },
  ])
    expect(listDeleteSettlement(input)).toBe('ambiguous');
});
test('B1.2 the admitted request comes from the owned comments list to the exact path', () => {
  const origin = 'http://127.0.0.1:4401';
  const ok = {
    method: 'POST',
    url: origin + LIST_DELETE_REQUEST.path,
    origin,
    pageUrl: origin + '/your_activity/interactions/comments',
    ownedTopFrame: true,
    bodyLength: 20,
  };
  expect(listDeleteRequestOk(ok)).toBe(true);
  expect(listDeleteRequestOk({ ...ok, pageUrl: ok.pageUrl + '/' })).toBe(true);
  for (const change of [
    { method: 'GET' },
    { url: ok.url + '?x=1' },
    { url: 'http://127.0.0.1:4402' + LIST_DELETE_REQUEST.path },
    { url: origin + '/api/v1/web/comments/1/delete/2/' },
    { pageUrl: origin + '/p/GeneratedCode/' },
    { ownedTopFrame: false },
    { bodyLength: 65537 },
    { url: 'not a url' },
  ])
    expect(listDeleteRequestOk({ ...ok, ...change })).toBe(false);
});
test('B1 the daily cap and batch count list and post attempts together', () => {
  const zone = 'Europe/Berlin';
  const attempts: BrowserAttempt[] = [];
  for (let i = 0; i < 50; i++) {
    const at = new Date(
      Date.parse('2026-11-29T08:00:00.000Z') + i * 60_000,
    ).toISOString();
    attempts.push(
      attempt('main', 'sending', at, i % 2 ? 'list' : undefined, null, `s${i}`),
      attempt(
        'main',
        'deleted',
        at,
        i % 2 ? 'list' : undefined,
        `s${i}`,
        `d${i}`,
      ),
    );
  }
  const state = instagramDeletionState(
    attempts,
    new Date('2026-11-29T10:00:00.000Z'),
    zone,
  );
  expect(state.used).toBe(50);
});
