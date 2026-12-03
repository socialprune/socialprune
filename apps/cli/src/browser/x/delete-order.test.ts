import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import type { Item } from '@socialprune/core';
import {
  canaryVerdict,
  orderPerDay,
  pickNeighbours,
  readDeleteOrder,
} from './delete-order.ts';
import { fixtureWorkspace, FIXTURE } from '../../../e2e/fake-x/fixture.ts';

const handle = FIXTURE.account.handle;
const order = {
  scope: 'delete-x',
  account: handle,
  givenAt: '2026-12-03T00:42:10+01:00',
  statement: 'Generated statement of the person',
  source: 'generated card answer',
  acceptCanary: true,
};
async function read(value: unknown) {
  const directory = await mkdtemp(join(tmpdir(), 'sp-delete-order-'));
  const file = join(directory, 'order.json');
  try {
    await writeFile(file, JSON.stringify(value));
    return await readDeleteOrder(file, handle);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
test('X-OHNEKLICK-1 a delete-x order with acceptCanary is read with its hash', async () => {
  const read1 = await read(order);
  expect(read1.value).toMatchObject({ scope: 'delete-x', acceptCanary: true });
  expect(read1.sha256).toMatch(/^[a-f0-9]{64}$/);
  expect(
    (await read({ ...order, account: handle.toUpperCase() })).value.account,
  ).toBe(handle.toUpperCase());
  expect((await read({ ...order, perDay: 50 })).value.perDay).toBe(50);
});
test.each([
  ['wrong scope', { ...order, scope: 'originals-fill-x' }],
  ['another account', { ...order, account: 'generated_other' }],
  ['unknown field', { ...order, extra: true }],
  ['perDay 201', { ...order, perDay: 201 }],
  ['perDay 0', { ...order, perDay: 0 }],
  ['an interval field', { ...order, secondsPerPage: 10 }],
  ['a batch field', { ...order, batchPause: false }],
  ['acceptCanary false', { ...order, acceptCanary: false }],
  ['no statement', { ...order, statement: ' ' }],
  ['no source', { ...order, source: undefined }],
  ['a bad date', { ...order, givenAt: 'tonight' }],
])('X-OHNEKLICK-1 an order with %s is refused', async (_name, value) => {
  await expect(read(value)).rejects.toMatchObject({
    code: 'DELETE_ORDER_INVALID',
  });
});
test('X-OHNEKLICK-1 an order can only lower the daily cap', () => {
  const value = (perDay?: number) => ({
    value: {
      ...order,
      scope: 'delete-x' as const,
      acceptCanary: true as const,
      ...(perDay ? { perDay } : {}),
    },
    sha256: 'a'.repeat(64),
  });
  expect(orderPerDay(undefined, undefined)).toBeUndefined();
  expect(orderPerDay(undefined, value())).toBeUndefined();
  expect(orderPerDay(undefined, value(120))).toBe(120);
  expect(orderPerDay(80, value(120))).toBe(80);
  expect(orderPerDay(150, value(100))).toBe(100);
});
test('X-OHNEKLICK-1 neighbours are the nearest older and newer own entries outside the plan', () => {
  const items = fixtureWorkspace().items;
  const byId = (id: string) => items.find((item) => item.id === id)!;
  const candidates = items.map((item) => ({
    item,
    outcome: item.id === 'x:1006' ? 'deleted-by-user' : 'unknown',
  }));
  const planned = new Set(['x:1001', 'x:1002', 'x:1003', 'x:1004']);
  // 1001 is the oldest; 1005 is the only own entry outside the plan.
  expect(
    pickNeighbours(byId('x:1001'), candidates, planned).map((i) => i.id),
  ).toEqual(['x:1005']);
  // A repost canary takes post neighbours, never another repost.
  expect(
    pickNeighbours(byId('x:1004'), candidates, planned).map((i) => i.id),
  ).toEqual(['x:1005']);
  // With nothing planned, 1003 gets 1002 (older) and 1005 (newer; 1004 is a repost).
  expect(
    pickNeighbours(byId('x:1003'), candidates, new Set()).map((i) => i.id),
  ).toEqual(['x:1002', 'x:1005']);
  const other: Item = {
    ...byId('x:1005'),
    id: 'x:2005',
    account: { key: 'x:generated-other', handle: 'generated_other' },
  };
  expect(
    pickNeighbours(
      byId('x:1001'),
      [
        ...candidates.filter((c) => c.item.id !== 'x:1005'),
        { item: other, outcome: 'unknown' },
      ],
      planned,
    ),
  ).toEqual([]);
});
const own = { state: 'present' as const, author: handle };
test('X-OHNEKLICK-1 the deleted canary gone and its neighbours unchanged continue', () => {
  expect(
    canaryVerdict({
      handle,
      canary: { action: 'delete-post', state: 'gone' },
      neighboursBefore: [own, own],
      neighboursAfter: [own, { ...own, author: handle.toUpperCase() }],
    }),
  ).toBeNull();
  expect(
    canaryVerdict({
      handle,
      canary: { action: 'undo-repost', state: 'present', repost: 'off' },
      neighboursBefore: [],
      neighboursAfter: [],
    }),
  ).toBeNull();
});
// REV1: on real X the repost's own status ID can read gone after the undo.
// Former case "the original gone stops" with reason original-gone.
test('X-OHNEKLICK-1 REV1 an undone repost whose status page reads gone passes, with neighbours still checked', () => {
  expect(
    canaryVerdict({
      handle,
      canary: { action: 'undo-repost', state: 'gone', repost: 'unknown' },
      neighboursBefore: [own],
      neighboursAfter: [own],
    }),
  ).toBeNull();
  expect(
    canaryVerdict({
      handle,
      canary: { action: 'undo-repost', state: 'gone', repost: 'unknown' },
      neighboursBefore: [own],
      neighboursAfter: [{ state: 'gone' }],
    }),
  ).toBe('neighbour-gone');
});
test.each([
  [
    'the canary still present',
    { action: 'delete-post', state: 'present' },
    [own],
    [own],
    'canary-present',
  ],
  [
    'a neighbour gone',
    { action: 'delete-post', state: 'gone' },
    [own],
    [{ state: 'gone' }],
    'neighbour-gone',
  ],
  [
    'a neighbour missing',
    { action: 'delete-post', state: 'gone' },
    [own, own],
    [own],
    'neighbour-gone',
  ],
  [
    'a neighbour by another author',
    { action: 'delete-post', state: 'gone' },
    [own],
    [{ ...own, author: 'generated_other' }],
    'neighbour-other-author',
  ],
  [
    'a neighbour without author',
    { action: 'delete-post', state: 'gone' },
    [own],
    [{ ...own, author: null }],
    'neighbour-other-author',
  ],
  [
    'the repost still on',
    { action: 'undo-repost', state: 'present', repost: 'on' },
    [],
    [],
    'repost-still-on',
  ],
  [
    'the repost state unknown',
    { action: 'undo-repost', state: 'present', repost: 'unknown' },
    [],
    [],
    'repost-state-unknown',
  ],
] as const)(
  'X-OHNEKLICK-1 %s stops',
  (_name, canary, before, after, reason) => {
    expect(
      canaryVerdict({
        handle,
        canary,
        neighboursBefore: before,
        neighboursAfter: after,
      }),
    ).toBe(reason);
  },
);
