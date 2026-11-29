import { expect, test } from 'vitest';
import type { Item } from '@socialprune/core';
import { instagramContractItem } from '@socialprune/core/workspace/store-contract';
import {
  confirmationCount,
  LIST_TWIN_MS,
  listDeleteBlock,
  listDeleteReadBack,
  listTargetRow,
  listTwin,
  selectionAllowsDelete,
} from './list-delete.ts';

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
  expect(listDeleteBlock(target, [target, near])).toBe('twin-36h');
  expect(listDeleteBlock(target, [target, far])).toBeNull();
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
