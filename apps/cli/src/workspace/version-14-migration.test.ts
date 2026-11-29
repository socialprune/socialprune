import { expect, test } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SQLiteStore } from './sqlite-store.ts';
import { createMemoryStore } from '@socialprune/core/workspace/memory-store';
import { writeInstagramContextContract } from '@socialprune/core/workspace/store-contract';
import { readWorkspace } from '@socialprune/core/workspace/store';

test('B2 v13 to v14 copies the file first, changes no record and is idempotent', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sp-v14-migration-'));
  const path = join(root, 'socialprune.sqlite');
  try {
    const memory = createMemoryStore();
    const prior = await writeInstagramContextContract(memory);
    const initial = await memory.read(readWorkspace);
    await memory.close();
    const first = await SQLiteStore.open(path, { initial });
    await first.close();
    const raw = new DatabaseSync(path);
    // Layout 13 and 14 have the same tables and triggers.
    raw.exec(
      "UPDATE meta SET data=json_set(data,'$.schemaVersion',13); PRAGMA user_version=13;",
    );
    const records = (db: DatabaseSync) =>
      db
        .prepare(
          'SELECT item_id, data FROM instagram_context UNION ALL SELECT attempt_id, data FROM browser_attempts ORDER BY 1',
        )
        .all();
    const recordsBefore = records(raw);
    raw.close();
    const before = await readFile(path);
    const store = await SQLiteStore.open(path);
    try {
      expect((await store.read(readWorkspace)).schemaVersion).toBe(14);
      expect(
        await store.read((tx) => tx.instagramContext.get(prior.itemId)),
      ).toEqual(prior);
    } finally {
      await store.close();
    }
    const copies = (await readdir(root)).filter((name) =>
      name.endsWith('.before-migration.sqlite'),
    );
    expect(copies).toHaveLength(1);
    expect(await readFile(join(root, copies[0]!))).toEqual(before);
    const after = new DatabaseSync(path);
    try {
      expect(after.prepare('PRAGMA user_version').get()!.user_version).toBe(14);
      expect(records(after)).toEqual(recordsBefore);
    } finally {
      after.close();
    }
    const again = await SQLiteStore.open(path);
    await again.close();
    expect(
      (await readdir(root)).filter((name) =>
        name.endsWith('.before-migration.sqlite'),
      ),
    ).toHaveLength(1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
