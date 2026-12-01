import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { SQLiteStore } from '../../workspace/sqlite-store.ts';
import { planInstagramDeletion } from './delete-plan.ts';
import { instagramDeleteFixture } from '../../../e2e/fake-instagram/delete-fixture.ts';

/**
 * Rev1 (hidden run 2856): DEL-ARCHIV-1's browser case expected the canary on
 * generated-3 (comment ID ...922). Since 3df67be the generated comments carry
 * newest-first dates, so the plan's oldest-first order puts generated-4
 * first. The planner's order is unchanged since 1c61be6; the expectation
 * followed the old fixture dates. These cases pin the plan the browser case
 * now relies on.
 */
async function plan(cappedIndex: number) {
  const workspace = await instagramDeleteFixture(5);
  delete workspace.instagramContext![0]!.likes;
  delete workspace.instagramContext![1]!.replies;
  delete workspace.instagramContext![2]!.likes;
  delete workspace.instagramContext![2]!.replies;
  workspace.instagramContext![cappedIndex]!.replies = {
    entries: [],
    capped: true,
    moreCount: 1,
  };
  const root = await mkdtemp(join(tmpdir(), 'sp-rev1-archive-'));
  const store = await SQLiteStore.open(join(root, 'socialprune.sqlite'), {
    initial: workspace,
  });
  try {
    return await planInstagramDeletion(
      store,
      workspace.items[0]!.account.key,
      new Date('2026-10-25T12:00:00.000Z'),
    );
  } finally {
    await store.close();
    await rm(root, { recursive: true, force: true });
  }
}
test('Rev1 DEL-ARCHIV-1 the generated archive plan is oldest first, so the old setup made an uncapped comment the canary', async () => {
  const old = await plan(3);
  expect(old.canary).toBe(true);
  expect(old.rows.map((row) => row.item.id)).toEqual([
    'instagram:generated-4',
    'instagram:generated-3',
  ]);
  expect(old.rows[0]!.context.replies?.capped).toBe(false);
  expect(old.archiveMissing).toEqual({ likes: 1, replies: 1, both: 1 });
});
test('Rev1 DEL-ARCHIV-1 with the capped reply set on the oldest planned row, the canary is the archived capped comment', async () => {
  const revised = await plan(4);
  expect(revised.rows.map((row) => row.context.comment.id)).toEqual([
    '191919191919191923',
    '191919191919191922',
  ]);
  expect(revised.rows[0]!.context.replies).toMatchObject({ capped: true });
  expect(revised.archiveMissing).toEqual({ likes: 1, replies: 1, both: 1 });
});
