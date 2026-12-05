import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, test, vi } from 'vitest';
import { instagramFixture } from '../../../e2e/fake-instagram/fixture.ts';
import { SQLiteStore } from '../../workspace/sqlite-store.ts';
import { planContext } from './plan.ts';
import { checkOrderInclude, includeFingerprint } from './order.ts';
import * as orders from './order.ts';
import { InstagramContextWriter } from '@socialprune/core/workspace/instagram-context-writer';
import { writeInstagramContextContract } from '@socialprune/core/workspace/store-contract';
import { executeCli } from '../../cli/adapter.ts';
import { createNodeContext } from '../../cli/node-context.ts';
import * as profiles from '../profile.ts';
import * as runner from './run.ts';

/**
 * IG-INCLUDE-ORDER-1 (ADR-028 amendment of 2026-12-04, IG-WEITER-105 v1 A):
 * a written context-instagram order may name exactly one --include file by
 * the SHA-256 of its bytes and its nonblank line count. Generated data only.
 */
async function fixture(settleOwner = true) {
  const generated = await instagramFixture(6);
  const directory = await mkdtemp(join(tmpdir(), 'sp-ig-include-order-'));
  const store = await SQLiteStore.open(join(directory, 'socialprune.sqlite'), {
    initial: generated.workspace,
  });
  const accountKey = generated.items[0]!.account.key;
  // One earlier result, settled unconfirmed/owner, that --include restores.
  const before = await planContext(store, accountKey);
  const writer = new InstagramContextWriter(store);
  if (settleOwner) {
    await writer.startRun({
      runId: 'generated-owner',
      accountKey,
      planHash: before.hash,
      startedAt: '2026-12-01T00:00:00Z',
    });
    await writer.sending({
      runId: 'generated-owner',
      attemptId: 'generated-owner-attempt',
      itemId: generated.items[0]!.id,
      at: '2026-12-01T00:00:00Z',
    });
    await writer.settle({
      attemptId: 'generated-owner-attempt',
      state: 'unconfirmed',
      code: 'owner',
      at: '2026-12-01T00:00:00Z',
    });
  }
  return {
    generated,
    directory,
    store,
    accountKey,
    handle: before.handle,
    close: async () => {
      await store.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}
async function invoke(args: string[]) {
  const stdout: string[] = [],
    stderr: string[] = [];
  const context = {
    ...createNodeContext(
      { write: (text) => stdout.push(text) },
      { write: (text) => stderr.push(text) },
    ),
    stdoutIsTerminal: true,
  };
  const code = await executeCli(['context', 'instagram', ...args], context);
  return { code, stdout: stdout.join(''), stderr: stderr.join('') };
}
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
async function order(
  h: Awaited<ReturnType<typeof fixture>>,
  include?: { sha256: string; lines: number },
) {
  const path = join(h.directory, `order-${Math.random()}.json`);
  await writeFile(
    path,
    JSON.stringify({
      scope: 'context-instagram',
      account: h.handle,
      givenAt: '2026-12-04T01:50:00+01:00',
      words: 'Generated reading order',
      acceptCanary: true,
      ...(include ? { include } : {}),
    }),
  );
  return path;
}
const code = (result: { stdout: string }) =>
  (JSON.parse(result.stdout) as { error?: { code: string } }).error?.code;

test('IG-INCLUDE-ORDER-1 the fingerprint counts nonblank lines the same for LF, CRLF and blank lines', () => {
  const lf = includeFingerprint(Buffer.from('a\nb\n\n'));
  const crlf = includeFingerprint(Buffer.from('a\r\nb\r\n\r\n  \r\n'));
  expect(lf.lines).toBe(2);
  expect(crlf.lines).toBe(2);
  expect(lf.sha256).toBe(sha('a\nb\n\n'));
  expect(crlf.sha256).not.toBe(lf.sha256);
});
test('IG-INCLUDE-ORDER-1 a matching order with its include file plans the restored row with the same hash as the include dry run', async () => {
  const h = await fixture();
  try {
    const text = `${h.generated.items[0]!.id}\r\n\r\n`;
    const include = join(h.directory, 'include.txt');
    await writeFile(include, text);
    const expected = await planContext(
      h.store,
      h.accountKey,
      new Set([h.generated.items[0]!.id]),
    );
    const plain = await invoke([
      '--workspace',
      h.directory,
      '--account',
      h.accountKey,
      '--include',
      include,
      '--dry-run',
      '--json',
    ]);
    expect(plain.code, plain.stdout + plain.stderr).toBe(0);
    expect(JSON.parse(plain.stdout)).toMatchObject({
      data: { planHash: expected.hash, excluded: { unconfirmed: 0 } },
    });
    const ordered = await invoke([
      '--workspace',
      h.directory,
      '--account',
      h.accountKey,
      '--include',
      include,
      '--order',
      await order(h, { sha256: sha(text), lines: 1 }),
      '--plan',
      expected.hash,
      '--dry-run',
      '--json',
    ]);
    expect(ordered.code, ordered.stdout + ordered.stderr).toBe(0);
    expect(JSON.parse(ordered.stdout)).toMatchObject({
      data: { planHash: expected.hash, planned: expected.rows.length },
    });
  } finally {
    await h.close();
  }
});
test.each([
  [
    'a different hash',
    (text: string) => ({ sha256: sha(text + 'x'), lines: 1 }),
  ],
  [
    'a different line count',
    (text: string) => ({ sha256: sha(text), lines: 2 }),
  ],
])(
  'IG-INCLUDE-ORDER-1 an order whose include field has %s refuses with CONTEXT_ORDER_INVALID',
  async (_name, field) => {
    const h = await fixture();
    try {
      const text = `${h.generated.items[0]!.id}\n`;
      const include = join(h.directory, 'include.txt');
      await writeFile(include, text);
      const expected = await planContext(
        h.store,
        h.accountKey,
        new Set([h.generated.items[0]!.id]),
      );
      const result = await invoke([
        '--workspace',
        h.directory,
        '--account',
        h.accountKey,
        '--include',
        include,
        '--order',
        await order(h, field(text)),
        '--plan',
        expected.hash,
        '--dry-run',
        '--json',
      ]);
      // CONTEXT_ORDER_INVALID exits with 2 (cli/errors.ts).
      expect(result.code).toBe(2);
      expect(code(result)).toBe('CONTEXT_ORDER_INVALID');
    } finally {
      await h.close();
    }
  },
);
test('IG-INCLUDE-ORDER-1 an order that names an include file refuses without --include', async () => {
  const h = await fixture();
  try {
    const plan = await planContext(h.store, h.accountKey);
    const result = await invoke([
      '--workspace',
      h.directory,
      '--account',
      h.accountKey,
      '--order',
      await order(h, { sha256: sha('x'), lines: 1 }),
      '--plan',
      plan.hash,
      '--dry-run',
      '--json',
    ]);
    // CONTEXT_ORDER_INVALID exits with 2 (cli/errors.ts).
    expect(result.code).toBe(2);
    expect(code(result)).toBe('CONTEXT_ORDER_INVALID');
  } finally {
    await h.close();
  }
});
test('IG-INCLUDE-ORDER-1 an order without the field plus --include still refuses with INVALID_ARGUMENTS', async () => {
  const h = await fixture();
  try {
    const include = join(h.directory, 'include.txt');
    await writeFile(include, h.generated.items[0]!.id);
    const result = await invoke([
      '--workspace',
      join(h.directory, 'not-opened'),
      '--account',
      h.accountKey,
      '--include',
      include,
      '--order',
      await order(h),
      '--plan',
      'a'.repeat(64),
      '--dry-run',
      '--json',
    ]);
    expect(result.code).toBe(2);
    expect(code(result)).toBe('INVALID_ARGUMENTS');
  } finally {
    await h.close();
  }
});
test('IG-INCLUDE-ORDER-1 --diagnostic-control with --include stays refused', async () => {
  const h = await fixture();
  try {
    const include = join(h.directory, 'include.txt'),
      control = join(h.directory, 'control.txt');
    await writeFile(include, h.generated.items[0]!.id);
    await writeFile(control, h.generated.items[1]!.id);
    const result = await invoke([
      '--workspace',
      h.directory,
      '--account',
      h.accountKey,
      '--include',
      include,
      '--diagnostic-control',
      control,
      '--order',
      await order(h, { sha256: sha(h.generated.items[0]!.id), lines: 1 }),
      '--limit',
      '1',
      '--dry-run',
      '--json',
    ]);
    expect(result.code).toBe(2);
    expect(code(result)).toBe('INVALID_ARGUMENTS');
  } finally {
    await h.close();
  }
});
test('IG-INCLUDE-ORDER-1 an include file changed after the dry run is refused before any profile or browser', async () => {
  const h = await fixture();
  const validate = vi
    .spyOn(profiles, 'validateProfile')
    .mockResolvedValue(undefined);
  const installed = vi
    .spyOn(profiles, 'installedBrowser')
    .mockResolvedValue('generated-browser');
  const run = vi.spyOn(runner, 'runContext').mockResolvedValue({
    completed: 0,
    steps: 0,
    runId: '00000000-0000-4000-8000-000000000105',
    endReason: 'done',
  });
  try {
    const text = `${h.generated.items[0]!.id}\n`;
    const include = join(h.directory, 'include.txt');
    await writeFile(include, text);
    const expected = await planContext(
      h.store,
      h.accountKey,
      new Set([h.generated.items[0]!.id]),
    );
    const orderPath = await order(h, { sha256: sha(text), lines: 1 });
    // Same ID, different bytes: the plan hash is unchanged, the file is not.
    await writeFile(include, `${h.generated.items[0]!.id}\r\n`);
    const result = await invoke([
      '--workspace',
      h.directory,
      '--account',
      h.accountKey,
      '--include',
      include,
      '--order',
      orderPath,
      '--plan',
      expected.hash,
      '--profile',
      join(h.directory, 'generated-profile'),
      '--json',
    ]);
    expect(code(result)).toBe('CONTEXT_ORDER_INVALID');
    expect(validate).not.toHaveBeenCalled();
    expect(installed).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  } finally {
    run.mockRestore();
    installed.mockRestore();
    validate.mockRestore();
    await h.close();
  }
});
test('IG-INCLUDE-ORDER-1 FIX1 an order without the field and a read include file fail closed; no order keeps --include', () => {
  const value = {
    scope: 'context-instagram' as const,
    account: 'generated_person',
    givenAt: '2026-12-04T01:50:00+01:00',
    words: 'Generated reading order',
    acceptCanary: true,
  };
  const fingerprint = { sha256: sha('x'), lines: 1 };
  const order = { value, sha256: 'a'.repeat(64) };
  expect(() => checkOrderInclude(order, fingerprint)).toThrow(
    expect.objectContaining({ code: 'CONTEXT_ORDER_INVALID' }),
  );
  expect(() => checkOrderInclude(order, undefined)).not.toThrow();
  expect(() => checkOrderInclude(undefined, fingerprint)).not.toThrow();
});
test('IG-INCLUDE-ORDER-1 FIX1 an order that loses its include field between the two reads is refused before any profile or browser', async () => {
  const h = await fixture();
  // The first read (before the workspace opens) saw the field; the order
  // file read later has none, as after a swap between the reads.
  const first = vi.spyOn(orders, 'orderNamesInclude').mockResolvedValue(true);
  const validate = vi
    .spyOn(profiles, 'validateProfile')
    .mockResolvedValue(undefined);
  const installed = vi
    .spyOn(profiles, 'installedBrowser')
    .mockResolvedValue('generated-browser');
  const run = vi.spyOn(runner, 'runContext').mockResolvedValue({
    completed: 0,
    steps: 0,
    runId: '00000000-0000-4000-8000-000000000107',
    endReason: 'done',
  });
  try {
    const text = `${h.generated.items[0]!.id}\n`;
    const include = join(h.directory, 'include.txt');
    await writeFile(include, text);
    const expected = await planContext(
      h.store,
      h.accountKey,
      new Set([h.generated.items[0]!.id]),
    );
    const result = await invoke([
      '--workspace',
      h.directory,
      '--account',
      h.accountKey,
      '--include',
      include,
      '--order',
      await order(h),
      '--plan',
      expected.hash,
      '--profile',
      join(h.directory, 'generated-profile'),
      '--json',
    ]);
    expect(first).toHaveBeenCalledOnce();
    expect(code(result)).toBe('CONTEXT_ORDER_INVALID');
    expect(validate).not.toHaveBeenCalled();
    expect(installed).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    await h.close();
  }
});
test.each([
  ['a matching include file restores the incomplete set', true],
  ['a mismatched include file refuses', false],
])(
  'IG-INCLUDE-ORDER-1 REV1 an ordered --refresh-replies dry run naming the include file: %s',
  async (_name, matching) => {
    // No owner settlement here: the reply set is on the first item, as in
    // plan.test.ts REPLY-SET-2.
    const h = await fixture(false);
    try {
      // REPLY-SET-2: an incomplete reply set returns only through --include.
      const record = await writeInstagramContextContract(
        h.store,
        h.generated.items[0],
      );
      await h.store.write((tx) =>
        tx.instagramContext.fillReplies({
          ...record,
          replies: {
            entries: [
              {
                account: 'generated_reply',
                text: 'Generated shown reply',
                createdAt: null,
                likes: { count: null, source: null },
                source: 'shown',
              },
            ],
            moreCount: 2,
            capped: false,
            set: { state: 'incomplete', declaredTotal: 3, hiddenCount: 2 },
          },
        }),
      );
      const text = `${record.itemId}\n`;
      const include = join(h.directory, 'include.txt');
      await writeFile(include, text);
      const expected = await planContext(
        h.store,
        h.accountKey,
        new Set([record.itemId]),
        new Set(),
        false,
        true,
      );
      expect(expected.rows.map((row) => row.item.id)).toEqual([record.itemId]);
      const orderPath = join(h.directory, 'order-replies.json');
      await writeFile(
        orderPath,
        JSON.stringify({
          scope: 'context-instagram',
          account: h.handle,
          givenAt: '2026-12-04T01:50:00+01:00',
          words: 'Generated reading order',
          acceptCanary: true,
          refreshReplies: true,
          include: {
            sha256: matching ? sha(text) : sha(text + 'x'),
            lines: 1,
          },
        }),
      );
      const result = await invoke([
        '--workspace',
        h.directory,
        '--account',
        h.accountKey,
        '--refresh-replies',
        '--include',
        include,
        '--order',
        orderPath,
        '--plan',
        expected.hash,
        '--dry-run',
        '--json',
      ]);
      if (matching) {
        expect(result.code, result.stdout + result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({
          data: { planned: 1, planHash: expected.hash },
        });
      } else {
        expect(result.code).toBe(2);
        expect(code(result)).toBe('CONTEXT_ORDER_INVALID');
      }
    } finally {
      await h.close();
    }
  },
);
test('IG-INCLUDE-ORDER-1 a matching order runs with the restored row passed to the runner', async () => {
  const h = await fixture();
  vi.spyOn(profiles, 'validateProfile').mockResolvedValue(undefined);
  vi.spyOn(profiles, 'installedBrowser').mockResolvedValue('generated-browser');
  const run = vi.spyOn(runner, 'runContext').mockResolvedValue({
    completed: 0,
    steps: 0,
    runId: '00000000-0000-4000-8000-000000000106',
    endReason: 'done',
  });
  try {
    const text = `${h.generated.items[0]!.id}\n`;
    const include = join(h.directory, 'include.txt');
    await writeFile(include, text);
    const expected = await planContext(
      h.store,
      h.accountKey,
      new Set([h.generated.items[0]!.id]),
    );
    const result = await invoke([
      '--workspace',
      h.directory,
      '--account',
      h.accountKey,
      '--include',
      include,
      '--order',
      await order(h, { sha256: sha(text), lines: 1 }),
      '--plan',
      expected.hash,
      '--profile',
      join(h.directory, 'generated-profile'),
      '--json',
    ]);
    expect(result.code, result.stdout + result.stderr).toBe(0);
    expect(run.mock.calls[0]![0]).toMatchObject({
      include: new Set([h.generated.items[0]!.id]),
      plan: { hash: expected.hash },
    });
  } finally {
    vi.restoreAllMocks();
    await h.close();
  }
});
