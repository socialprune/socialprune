import { expect, test } from 'vitest';
import {
  BrowserAttemptSchema,
  INSTAGRAM_LIST_DELETE_PATH,
  InstagramContextSchema,
  validateInstagramContextItem,
  validateInstagramDeletionEvidence,
  WORKSPACE_SCHEMA_VERSION,
} from '../model/index.ts';
import {
  instagramContractItem,
  instagramContractRecord,
  writeInstagramContextContract,
} from './store-contract.ts';
import { createMemoryStore } from './memory-store.ts';
import { readWorkspace } from './store.ts';
import { createBackup, readBackup, restoreBackup } from './backup.ts';
import { validateWorkspace } from './validation.ts';

function chunks(value: unknown): AsyncIterable<Uint8Array> {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return {
    [Symbol.asyncIterator]: () => {
      let done = false;
      return {
        next: () =>
          Promise.resolve(
            done
              ? { done: true as const, value: undefined }
              : ((done = true), { done: false as const, value: bytes }),
          ),
      };
    },
  };
}
const sending = {
  seq: 1,
  attemptId: 'generated-send',
  runId: 'generated-run',
  itemId: 'instagram:generated',
  action: 'confirm-comment' as const,
  state: 'unconfirmed' as const,
  settles: 'generated-sent',
  at: '2026-11-29T00:00:00.000Z',
  code: 'not-shown',
};

test('B2 version 14 is current', () => {
  expect(WORKSPACE_SCHEMA_VERSION).toBe(14);
});
test('B2.2 a renamed post account confirms on the post only and needs a differing exported owner', () => {
  const item = instagramContractItem();
  const record = {
    ...instagramContractRecord(item),
    ownerCheck: 'account-differs' as const,
    post: { ...instagramContractRecord(item).post, owner: 'generated_renamed' },
  };
  const parsed = InstagramContextSchema.parse(record);
  expect(() => validateInstagramContextItem(parsed, item)).not.toThrow();
  // Same account as the export: that is matched-export, not a rename.
  expect(() =>
    validateInstagramContextItem(
      InstagramContextSchema.parse({
        ...record,
        post: instagramContractRecord(item).post,
      }),
      item,
    ),
  ).toThrow();
  // No exported owner: that is not-in-export.
  expect(() =>
    validateInstagramContextItem(parsed, {
      ...item,
      reference: { ...item.reference, ownerHandle: null },
    }),
  ).toThrow();
  expect(
    InstagramContextSchema.safeParse({
      ...record,
      confirmedBy: 'list',
      comment: { id: null, createdAt: null, expandClicks: 0 },
    }).success,
  ).toBe(false);
  expect(
    InstagramContextSchema.safeParse({ ...record, ownerCheck: 'generated' })
      .success,
  ).toBe(false);
});
test('B4.2 and B2.4 attempt fields belong only to their settlements', () => {
  const post = { kind: 'p', code: 'Generated_Aa-1' };
  for (const code of ['not-shown', 'several', 'text'])
    expect(
      BrowserAttemptSchema.safeParse({ ...sending, code, post }).success,
    ).toBe(true);
  for (const code of ['time', 'owner'])
    expect(
      BrowserAttemptSchema.safeParse({ ...sending, code, post }).success,
    ).toBe(false);
  expect(
    BrowserAttemptSchema.safeParse({
      ...sending,
      post: { kind: 'p', code: 'bad/code' },
    }).success,
  ).toBe(false);
  const evidence = {
    readbackMatched: true,
    widenedDays: 1,
    rows: { first: 3, widened: 5 },
  };
  const notVisible = {
    ...sending,
    state: 'not-listed' as const,
    code: 'not-visible',
    listEvidence: evidence,
  };
  expect(BrowserAttemptSchema.safeParse(notVisible).success).toBe(true);
  expect(
    BrowserAttemptSchema.safeParse({ ...notVisible, listEvidence: undefined })
      .success,
  ).toBe(false);
  for (const listEvidence of [
    { ...evidence, rows: { ...evidence.rows, first: -1 } },
    { ...evidence, rows: { ...evidence.rows, widened: 1.5 } },
    { ...evidence, widenedDays: 2 },
    { ...evidence, readbackMatched: false },
    { readbackMatched: true, rows: { dayBefore: 0, day: 0, dayAfter: 0 } },
  ])
    expect(
      BrowserAttemptSchema.safeParse({ ...notVisible, listEvidence }).success,
    ).toBe(false);
  expect(
    BrowserAttemptSchema.safeParse({
      ...notVisible,
      code: 'no-row',
    }).success,
  ).toBe(false);
  expect(
    BrowserAttemptSchema.safeParse({ ...sending, route: 'list' }).success,
  ).toBe(false);
  expect(
    BrowserAttemptSchema.safeParse({
      ...sending,
      action: 'delete-comment',
      state: 'deleted',
      code: null,
      route: 'list',
    }).success,
  ).toBe(true);
});
test('B2 a version-13 workspace or backup may not carry version-14 forms; version 14 restores them', async () => {
  const item = instagramContractItem();
  const store = createMemoryStore();
  try {
    await writeInstagramContextContract(store, item);
    const workspace = await store.read(readWorkspace);
    // The same comment, exported without a post owner and listed.
    const ownerless = (items: typeof workspace.items) =>
      items.map((entry) =>
        entry.id === item.id
          ? { ...entry, reference: { ...entry.reference, ownerHandle: null } }
          : entry,
      );
    const listed = {
      ...workspace,
      items: ownerless(workspace.items),
      instagramContext: workspace.instagramContext!.map((record) => ({
        ...record,
        ownerCheck: 'not-in-export' as const,
        confirmedBy: 'list' as const,
        comment: { id: null, createdAt: null, expandClicks: 0 },
      })),
    };
    expect(() => validateWorkspace(listed)).not.toThrow();
    expect(() => validateWorkspace({ ...listed, schemaVersion: 13 })).toThrow();
    const withPost = {
      ...workspace,
      browserAttempts: [
        ...workspace.browserAttempts!,
        {
          ...sending,
          seq: 99,
          attemptId: 'generated-observed',
          runId: workspace.browserRuns![0]!.runId,
          itemId: item.id,
          settles: workspace.browserAttempts![0]!.attemptId,
          post: { kind: 'p', code: 'Generated_Aa-1' },
        },
      ],
    };
    expect(() =>
      validateWorkspace({ ...withPost, schemaVersion: 13 }),
    ).toThrow();
    let text = '';
    for await (const bytes of createBackup(store).chunks)
      text += new TextDecoder().decode(bytes);
    const portable = JSON.parse(text) as Record<string, unknown> & {
      instagramContext: Record<string, unknown>[];
      items: (typeof workspace.items)[number][];
    };
    expect(portable['schemaVersion']).toBe(14);
    const widened = {
      ...portable,
      items: ownerless(portable.items),
      instagramContext: portable.instagramContext.map((record) => ({
        ...record,
        ownerCheck: 'not-in-export',
        confirmedBy: 'list',
        comment: { id: null, createdAt: null, expandClicks: 0 },
      })),
    };
    const target = createMemoryStore();
    try {
      await restoreBackup(target, chunks(widened));
      expect(
        (await target.read(readWorkspace)).instagramContext![0]!.confirmedBy,
      ).toBe('list');
    } finally {
      await target.close();
    }
    const older = createMemoryStore();
    try {
      await expect(
        restoreBackup(older, chunks({ ...widened, schemaVersion: 13 })),
      ).rejects.toMatchObject({ code: 'BACKUP_INVALID_SCHEMA' });
    } finally {
      await older.close();
    }
    await expect(
      readBackup(chunks({ ...portable, schemaVersion: 15 })),
    ).rejects.toMatchObject({ code: 'BACKUP_SCHEMA_UNSUPPORTED' });
  } finally {
    await store.close();
  }
});
test('B1 and B3.1 deletion evidence: list route with its receipt, every owner check on the post from version 14', () => {
  const item = instagramContractItem();
  const post = InstagramContextSchema.parse({
    ...instagramContractRecord(item),
    ownerCheck: 'not-in-export',
  });
  const list = InstagramContextSchema.parse({
    ...instagramContractRecord(item),
    confirmedBy: 'list',
    comment: { id: null, createdAt: null, expandClicks: 0 },
  });
  const sendingList = {
    seq: 1,
    attemptId: 'generated-list-send',
    runId: 'generated-run',
    itemId: item.id,
    action: 'delete-comment' as const,
    state: 'sending' as const,
    settles: null,
    at: '2026-11-29T00:00:00.000Z',
    code: null,
    route: 'list' as const,
  };
  const deletedList = {
    ...sendingList,
    seq: 2,
    attemptId: 'generated-list-deleted',
    state: 'deleted' as const,
    settles: sendingList.attemptId,
    receipt: {
      method: 'POST',
      path: INSTAGRAM_LIST_DELETE_PATH,
      status: 200,
      shape: ['status'],
    },
  };
  expect(() =>
    validateInstagramDeletionEvidence([sendingList, deletedList], [list]),
  ).not.toThrow();
  for (const attempts of [
    [{ ...sendingList, route: undefined }],
    [
      sendingList,
      {
        ...deletedList,
        receipt: { ...deletedList.receipt, path: '/api/v1/generated/' },
      },
    ],
  ])
    expect(() => validateInstagramDeletionEvidence(attempts, [list])).toThrow();
  // A list deletion is a version-14 form.
  expect(() =>
    validateInstagramDeletionEvidence([sendingList], [list], 13),
  ).toThrow();
  const sendingPost = { ...sendingList, route: undefined };
  expect(() =>
    validateInstagramDeletionEvidence([sendingPost], [post]),
  ).not.toThrow();
  expect(() =>
    validateInstagramDeletionEvidence([sendingPost], [post], 13),
  ).toThrow();
  // A post confirmation never takes the list route.
  expect(() =>
    validateInstagramDeletionEvidence([sendingList], [post]),
  ).toThrow();
});
