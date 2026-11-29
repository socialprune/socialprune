import { expect, test } from 'vitest';
import type { Item } from '@socialprune/core';
import { instagramContractItem } from '@socialprune/core/workspace/store-contract';
import {
  confirmationCount,
  LIST_DELETE_CONTROLS,
  LIST_DELETE_REQUEST,
  LIST_EDGE_MS,
  LIST_TWIN_MS,
  listDeleteCapability,
  listDeleteBlock,
  listExportEdge,
  listDeleteReadBack,
  listTargetRow,
  listTwin,
  selectionAllowsDelete,
} from './list-delete.ts';
import { mutation } from './network.ts';

const handle = 'synth_fern';
const base = instagramContractItem();
const item = (id: string, createdAt: string, text = base.text): Item => ({
  ...base,
  id,
  createdAt,
  text,
});
const target = item('instagram:generated-target', '2026-01-10T12:00:00.000Z');
const row = (text = base.text, username = handle) => ({ username, text });
const latest = Date.parse('2026-02-01T00:00:00.000Z');

test('B1.1 a same-text comment of his within 36 hours blocks list deletion', () => {
  expect(LIST_TWIN_MS).toBe(129_600_000);
  const near = item(
    'instagram:generated-near',
    new Date(Date.parse(target.createdAt) + LIST_TWIN_MS).toISOString(),
  );
  const far = item(
    'instagram:generated-far',
    new Date(Date.parse(target.createdAt) + LIST_TWIN_MS + 1).toISOString(),
  );
  const other = item(
    'instagram:generated-other',
    target.createdAt,
    'Generated other text',
  );
  expect(listTwin(target, [target, near])).toBe(true);
  expect(listTwin(target, [target, far, other])).toBe(false);
  expect(listDeleteBlock(target, [target, near], latest)).toBe('twin-36h');
  expect(listDeleteBlock(target, [target, far], latest)).toBeNull();
  // A different account's comment never counts as his twin.
  expect(
    listTwin(target, [
      target,
      { ...near, account: { ...near.account, key: 'instagram:generated-b' } },
    ]),
  ).toBe(false);
});
test('B1.4 a text-less comment never qualifies for list deletion', () => {
  for (const text of ['', '   ', null])
    expect(
      listDeleteBlock(
        item('instagram:generated-empty', target.createdAt, text as string),
        [],
        latest,
      ),
    ).toBe('textless');
});
test('W3 a comment within 48 hours before the latest exported item stays manual as export-edge', () => {
  expect(LIST_EDGE_MS).toBe(172_800_000);
  const at = Date.parse(target.createdAt);
  for (const latestAt of [at, at + 1, at + LIST_EDGE_MS]) {
    expect(listExportEdge(target, latestAt)).toBe(true);
    expect(listDeleteBlock(target, [target], latestAt)).toBe('export-edge');
  }
  expect(listExportEdge(target, at + LIST_EDGE_MS + 1)).toBe(false);
  expect(listDeleteBlock(target, [target], at + LIST_EDGE_MS + 1)).toBeNull();
  // An unknown latest export time keeps the comment out as well.
  expect(listDeleteBlock(target, [target], Number.NEGATIVE_INFINITY)).toBe(
    'export-edge',
  );
  // Text-less and twins keep their own, earlier cause.
  expect(
    listDeleteBlock(
      item('instagram:generated-e', target.createdAt, ''),
      [],
      at,
    ),
  ).toBe('textless');
});
test('B1.1 exactly one row with the exact normalized text under his username', () => {
  expect(
    listTargetRow([row(), row('Generated other')], target, handle),
  ).toEqual({
    kind: 'row',
    index: 0,
  });
  expect(listTargetRow([row(` ${base.text}  `)], target, handle)).toEqual({
    kind: 'row',
    index: 0,
  });
  expect(listTargetRow([row(), row()], target, handle)).toEqual({
    kind: 'manual',
    cause: 'several-rows',
  });
  for (const rows of [
    [],
    [row('Generated other')],
    [row(base.text, 'generated_other')],
    [row('')],
  ])
    expect(listTargetRow(rows, target, handle)).toEqual({
      kind: 'manual',
      cause: 'no-row',
    });
});
test('B1.2 the selection and the confirmation must both name exactly one comment', () => {
  expect(selectionAllowsDelete({ selected: 1, confirmationNames: 1 })).toBe(
    true,
  );
  for (const input of [
    { selected: 0, confirmationNames: 1 },
    { selected: 2, confirmationNames: 1 },
    { selected: 1, confirmationNames: 2 },
    { selected: 1, confirmationNames: null },
  ])
    expect(selectionAllowsDelete(input)).toBe(false);
  expect(confirmationCount('Delete 1 comment?')).toBe(1);
  expect(confirmationCount('Delete 2 comments? You cannot undo')).toBe(2);
  expect(confirmationCount('1 Kommentar löschen?')).toBe(1);
  expect(confirmationCount('Generated dialog')).toBeNull();
});
test('B1.2 the list delete request passes once, only after arming', () => {
  const capability = listDeleteCapability();
  const request = { ...LIST_DELETE_REQUEST };
  expect(capability.admit(request)).toBe('abort');
  expect(
    capability.admit({ method: 'GET', path: '/api/v1/generated/read/' }),
  ).toBe('pass');
  capability.arm();
  expect(capability.admit({ method: 'post', path: request.path })).toBe(
    'admit',
  );
  expect(capability.spent).toBe(true);
  expect(capability.admit(request)).toBe('abort');
  expect(() => capability.arm()).toThrow();
  // Without the capability the reading guard's own rule stops this request.
  expect(
    mutation('POST', `https://www.instagram.com${LIST_DELETE_REQUEST.path}`),
  ).toBe(true);
  expect(LIST_DELETE_CONTROLS).toEqual([
    'select',
    'row-select',
    'delete',
    'confirm-delete',
    'cancel',
  ]);
});
test('B1.3 only the target gone and exactly one row fewer settles deleted', () => {
  const before = [row(), row('Generated other'), row('Generated third')];
  const input = { before, readbackMatched: true, item: target, handle };
  expect(listDeleteReadBack({ ...input, after: before.slice(1) })).toBe(
    'deleted',
  );
  for (const after of [
    null,
    before,
    [before[0]!, before[2]!],
    [before[2]!],
    [row(), row('Generated other')],
  ])
    expect(listDeleteReadBack({ ...input, after })).toBe('ambiguous');
  expect(
    listDeleteReadBack({
      ...input,
      after: before.slice(1),
      readbackMatched: false,
    }),
  ).toBe('ambiguous');
  // A target that was not unique before is never settled deleted.
  expect(
    listDeleteReadBack({
      ...input,
      before: [row(), row(), row('Generated other')],
      after: [row(), row('Generated other')],
    }),
  ).toBe('ambiguous');
});
