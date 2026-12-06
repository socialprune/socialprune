import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { SQLiteStore } from '../workspace/sqlite-store.ts';
import { fixtureWorkspace, FIXTURE } from '../../e2e/fake-x/fixture.ts';
import { createProfile } from './profile.ts';
import { runWithDependencies } from './runner.ts';
import { planDeletion } from './plan.ts';
import { CliError } from '../cli/errors.ts';
import { RunControls } from './run-controls.ts';
import type { RunSession } from './run-session.ts';
import type { DeleteOrder } from './x/delete-order.ts';

/**
 * X-OHNEKLICK-1: the runner with and without the person's written order, on
 * the generated X fixture (1001 to 1004 planned, 1005 kept, 1006 deleted by
 * the person) and a recorded fake driver.
 */
const order: DeleteOrder = {
  value: {
    scope: 'delete-x',
    account: FIXTURE.account.handle,
    givenAt: '2026-10-11T11:00:00Z',
    statement: 'Generated statement',
    source: 'generated source',
    acceptCanary: true,
  },
  sha256: 'b'.repeat(64),
};
type Fault =
  | 'none'
  | 'canary-present'
  | 'neighbour-gone'
  | 'neighbour-other'
  | 'repost-on'
  | 'repost-gone'
  | 'repost-unknown'
  | 'login-on-check'
  // X-NEIGHBOUR-1: the neighbour's focal post stays unreadable after the
  // settle, before the canary or after it.
  | 'neighbour-unreadable-before'
  | 'neighbour-unreadable-after'
  // X-VERIFY-1: the first deletion's answer is ambiguous.
  | 'ambiguous';
async function harness(fault: Fault = 'none', minimizedBefore?: string) {
  const directory = await mkdtemp(join(tmpdir(), 'sp-x-ohneklick-'));
  const store = await SQLiteStore.open(join(directory, 'socialprune.sqlite'), {
    initial: fixtureWorkspace(),
  });
  const profile = join(directory, 'profile');
  await createProfile(profile);
  const notices: string[] = [],
    waits: string[] = [],
    calls: string[] = [],
    // REV1: the injected clock at every page read (status pages only).
    pageTimes: number[] = [],
    // REV3c: the item kind each status read was asked for.
    inspectKinds: string[] = [];
  let now = Date.parse(FIXTURE.now);
  const deleted = new Set<string>();
  const session: RunSession = {
    controls: new RunControls(
      () => new Date(now),
      () => {},
    ),
    browser() {},
    failed() {},
    before() {},
    entry() {},
    progress() {},
    update() {},
    waiting() {},
    instagram() {},
    finish() {},
    confirmation: () =>
      Promise.resolve({
        url: 'app://socialprune/',
        launchUrl: 'app://socialprune/',
        stopped: false,
        update() {},
        wait: (phase: string) => {
          waits.push(phase);
          return Promise.resolve(true);
        },
        onStop() {},
        close: () => Promise.resolve(),
      }),
  };
  const run = async (withOrder: boolean, verify = false) =>
    runWithDependencies(
      {
        store,
        profile,
        plan: {
          ...(await planDeletion(
            store,
            FIXTURE.account.key,
            new Set(),
            new Date(now),
          )),
          handle: FIXTURE.account.handle,
        },
        executablePath: 'generated',
        verify,
        list: '',
        lang: 'en',
        signal: new AbortController().signal,
        now: () => new Date(now),
        notice: (text) => notices.push(text),
        session,
        ...(withOrder ? { order } : {}),
      },
      {
        pace: {
          intervalMs: 30000,
          batchSize: 20,
          pauseMs: 900000,
          perDay: 200,
        },
        confirmationPort: 0,
        sleep(ms) {
          now += ms;
          return Promise.resolve();
        },
        driver: (driverOptions) =>
          Promise.resolve({
            showConfirmation: () => Promise.resolve(),
            account: () => Promise.resolve(FIXTURE.account.handle),
            inspect: (id: string, kind?: string) => {
              calls.push(`inspect:${id}`);
              inspectKinds.push(`${id}:${kind ?? 'none'}`);
              // REV1: the driver held this read 45 s on a minimized window.
              if (minimizedBefore === id) {
                now += 45_000;
                driverOptions.onMinimizedWait?.(45_000);
              }
              pageTimes.push(now);
              if (fault === 'login-on-check' && deleted.has(id))
                throw new CliError(
                  'PLATFORM_CHECK',
                  undefined,
                  undefined,
                  'marker-login',
                );
              if (fault === 'canary-present')
                return Promise.resolve('present' as const);
              return Promise.resolve(
                deleted.has(id) ? ('gone' as const) : ('present' as const),
              );
            },
            owner: (id: string) => {
              calls.push(`owner:${id}`);
              pageTimes.push(now);
              const after = deleted.size > 0;
              if (
                (!after && fault === 'neighbour-unreadable-before') ||
                (after && fault === 'neighbour-unreadable-after')
              )
                return Promise.reject(
                  new CliError(
                    'PLATFORM_CHECK',
                    undefined,
                    undefined,
                    'focal-count',
                  ),
                );
              if (after && fault === 'neighbour-gone')
                return Promise.resolve({ state: 'gone' as const });
              return Promise.resolve({
                state: 'present' as const,
                author:
                  after && fault === 'neighbour-other'
                    ? 'generated_other'
                    : FIXTURE.account.handle,
              });
            },
            repostState: (id: string) => {
              calls.push(`repost:${id}`);
              pageTimes.push(now);
              if (fault === 'repost-gone' && deleted.has(id))
                return Promise.resolve({
                  state: 'gone' as const,
                  repost: 'unknown' as const,
                });
              return Promise.resolve({
                state: 'present' as const,
                repost:
                  fault === 'repost-unknown' && deleted.has(id)
                    ? ('unknown' as const)
                    : fault === 'repost-on' || !deleted.has(id)
                      ? ('on' as const)
                      : ('off' as const),
              });
            },
            delete: (id: string, action: string) => {
              calls.push(`delete:${id}`);
              if (fault === 'ambiguous')
                return Promise.resolve({
                  state: 'ambiguous' as const,
                  code: 'RESPONSE_UNKNOWN',
                });
              deleted.add(id);
              return Promise.resolve({
                state: 'deleted' as const,
                code: null,
                receipt: {
                  method: 'POST',
                  path: `/i/api/graphql/generated/${action === 'undo-repost' ? 'DeleteRetweet' : 'DeleteTweet'}`,
                  status: 200,
                  shape: ['data'],
                },
              });
            },
            flush: () => Promise.resolve(),
            close: () => Promise.resolve(),
          }),
      },
    );
  return {
    store,
    profile,
    notices,
    waits,
    calls,
    pageTimes,
    inspectKinds,
    run,
    async close() {
      await store.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}
test('X-OHNEKLICK-1 without an order the run still waits for Start and both Continues and checks nothing itself', async () => {
  const h = await harness();
  try {
    expect(await h.run(false)).toMatchObject({
      completed: 4,
      endReason: 'done',
    });
    expect(h.waits).toEqual(['start', 'continue', 'continue']);
    expect(h.calls.filter((c) => /^(owner|repost):/.test(c))).toEqual([]);
    expect(h.notices.join('')).toContain('Click Start in that window.');
  } finally {
    await h.close();
  }
});
test('X-OHNEKLICK-1 with an order nothing waits; both canaries pass the automatic check and the run goes on', async () => {
  const h = await harness();
  try {
    expect(await h.run(true)).toMatchObject({
      completed: 4,
      endReason: 'done',
    });
    expect(h.waits).toEqual([]);
    expect(h.notices.join('')).toContain('stands in for Start');
    expect(h.notices.join('')).not.toContain('Click Start');
    // 1001 (delete-post canary): neighbour 1005 before, delete, the canary
    // re-read, neighbour 1005 after; then 1004 (undo-repost canary).
    expect(h.calls.slice(0, 5)).toEqual([
      'owner:1005',
      'inspect:1001',
      'delete:1001',
      'inspect:1001',
      'owner:1005',
    ]);
    expect(h.calls.slice(5, 10)).toEqual([
      'owner:1005',
      'inspect:1004',
      'delete:1004',
      'repost:1004',
      'owner:1005',
    ]);
    const run = (await h.store.browserJournal()).runs.at(-1)! as unknown as {
      pageOpens: number;
      scope: string;
      orderSha256: string;
      acceptedBy: string;
      canaryChecks: { action: string; neighbours: number; result: string }[];
    };
    // Four planned pages plus three extra per canary.
    expect(run.pageOpens).toBe(10);
    expect(run).toMatchObject({
      scope: 'delete-x',
      orderSha256: order.sha256,
      acceptedBy: 'automatic-check',
    });
    expect(
      run.canaryChecks.map((c) => [c.action, c.neighbours, c.result]),
    ).toEqual([
      ['delete-post', 1, 'passed'],
      ['undo-repost', 1, 'passed'],
    ]);
  } finally {
    await h.close();
  }
});
test.each([
  ['canary-present', 1, 'canary-present'],
  ['neighbour-gone', 1, 'neighbour-gone'],
  ['neighbour-other', 1, 'neighbour-other-author'],
  ['repost-on', 2, 'repost-still-on'],
  ['repost-unknown', 2, 'repost-state-unknown'],
] as const)(
  'X-OHNEKLICK-1 %s stops with a closed reason and retries nothing',
  async (fault, deletions, reason) => {
    const h = await harness(fault);
    try {
      await expect(h.run(true)).rejects.toMatchObject({
        code: 'X_CANARY_CHECK_FAILED',
      });
      expect(h.calls.filter((c) => c.startsWith('delete:'))).toHaveLength(
        deletions,
      );
      expect(h.waits).toEqual([]);
      expect(h.notices).toContain(`Stop detail: ${reason}\n`);
      const journal = await h.store.browserJournal();
      const run = journal.runs.at(-1)! as unknown as {
        runId: string;
        endReason: string;
        bodyShapes: Record<string, string[]>;
        canaryChecks: { result: string }[];
      };
      expect(run.endReason).toBe('error');
      expect(run.bodyShapes['canary-check']).toEqual([reason]);
      expect(run.canaryChecks.at(-1)!.result).toBe(reason);
      expect(
        JSON.parse(
          await readFile(
            join(h.profile, `socialprune-delete-${run.runId}.json`),
            'utf8',
          ),
        ),
      ).toMatchObject({ stop: { code: 'X_CANARY_CHECK_FAILED', reason } });
    } finally {
      await h.close();
    }
  },
);
test('X-OHNEKLICK-1 a sign-in page during the check keeps the existing platform stop', async () => {
  const h = await harness('login-on-check');
  try {
    await expect(h.run(true)).rejects.toMatchObject({
      code: 'PLATFORM_CHECK',
      reason: 'marker-login',
    });
    expect(h.calls.filter((c) => c.startsWith('delete:'))).toHaveLength(1);
    expect(h.notices).toContain('Stop detail: marker-login\n');
  } finally {
    await h.close();
  }
});
test('X-NEIGHBOUR-1 the only neighbour unreadable before the canary stops focal-count before anything is sent', async () => {
  const h = await harness('neighbour-unreadable-before');
  try {
    await expect(h.run(true)).rejects.toMatchObject({
      code: 'PLATFORM_CHECK',
      reason: 'focal-count',
    });
    expect(h.calls).toEqual(['owner:1005']);
    expect((await h.store.browserJournal()).attempts).toEqual([]);
  } finally {
    await h.close();
  }
});
test('X-NEIGHBOUR-1 a kept neighbour unreadable after the canary still stops the run, unchanged', async () => {
  const h = await harness('neighbour-unreadable-after');
  try {
    await expect(h.run(true)).rejects.toMatchObject({
      code: 'PLATFORM_CHECK',
      reason: 'focal-count',
    });
    // The delete-post canary ran; nothing after the failed after-read.
    expect(h.calls.filter((c) => c.startsWith('delete:'))).toEqual([
      'delete:1001',
    ]);
    expect(h.calls.at(-1)).toBe('owner:1005');
  } finally {
    await h.close();
  }
});
test('X-VERIFY-1 an ordered read-back waits for nothing, only reads, settles the ambiguous attempt and records the order by hash', async () => {
  const h = await harness('ambiguous');
  try {
    await expect(h.run(true)).rejects.toBeDefined();
    const deletes = h.calls.filter((c) => c.startsWith('delete:')).length;
    expect(deletes).toBe(1);
    h.calls.length = 0;
    expect(await h.run(true, true)).toMatchObject({ endReason: 'done' });
    // Nothing waited for a click; only status pages were read.
    expect(h.waits).toEqual([]);
    expect(h.calls).toEqual(['inspect:1001']);
    const journal = await h.store.browserJournal();
    const verifyRun = journal.runs.at(-1)! as unknown as {
      runId: string;
      mode: string;
      orderSha256: string;
      standsInFor: string;
      readBack: boolean;
      pageOpens: number;
    };
    expect(verifyRun).toMatchObject({
      mode: 'verify',
      orderSha256: order.sha256,
      standsInFor: 'start',
      readBack: true,
      pageOpens: 1,
    });
    expect(
      journal.attempts
        .filter((a) => a.runId === verifyRun.runId)
        .map((a) => [a.action, a.state]),
    ).toEqual([['verify', 'not-deleted']]);
    expect(
      journal.attempts
        .filter((a) => a.itemId === 'x:1001' && a.action === 'delete-post')
        .at(-1)!.state,
    ).toBe('not-deleted');
  } finally {
    await h.close();
  }
});
test('X-MINIMIZED-1 REV1 after a minimized wait the next page keeps the full interval from the real open', async () => {
  const h = await harness('none', '1002');
  try {
    expect(await h.run(false)).toMatchObject({
      completed: 4,
      endReason: 'done',
    });
    const index = h.calls.indexOf('inspect:1002');
    const reads = h.calls.filter((c) => c.startsWith('inspect:'));
    const at = reads.indexOf('inspect:1002');
    expect(index).toBeGreaterThanOrEqual(0);
    expect(h.pageTimes[at + 1]! - h.pageTimes[at]!).toBeGreaterThanOrEqual(
      30_000,
    );
  } finally {
    await h.close();
  }
});
test('X-UMBAU-1 REV3c the runner asks the driver for a repost read before an undo and a post read otherwise', async () => {
  const h = await harness();
  try {
    expect(await h.run(true)).toMatchObject({
      completed: 4,
      endReason: 'done',
    });
    expect(h.inspectKinds).toContain('1004:repost');
    expect(h.inspectKinds).toContain('1001:post');
    expect(h.inspectKinds.filter((k) => k.endsWith(':none'))).toEqual([
      // The delete-post canary's re-read in the automatic check.
      '1001:none',
    ]);
  } finally {
    await h.close();
  }
});
test('X-OHNEKLICK-1 REV1 every page of the automatic check keeps the 30 s interval since the last page open', async () => {
  const h = await harness();
  try {
    expect(await h.run(true)).toMatchObject({
      completed: 4,
      endReason: 'done',
    });
    // 4 planned pages plus 3 check pages per canary: 10 status pages.
    expect(h.pageTimes).toHaveLength(10);
    const gaps = h.pageTimes.slice(1).map((at, i) => at - h.pageTimes[i]!);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(30000);
    const audit = (await h.store.browserJournal()).runs.at(-1)! as unknown as {
      canaryChecks: { neighboursTried: number; neighboursDropped: number }[];
    };
    expect(
      audit.canaryChecks.map((c) => [c.neighboursTried, c.neighboursDropped]),
    ).toEqual([
      [1, 0],
      [1, 0],
    ]);
  } finally {
    await h.close();
  }
});
test('X-OHNEKLICK-1 REV1 an undone repost whose status page reads gone passes and the run goes on', async () => {
  const h = await harness('repost-gone');
  try {
    expect(await h.run(true)).toMatchObject({
      completed: 4,
      endReason: 'done',
    });
    const run = (await h.store.browserJournal()).runs.at(-1)! as unknown as {
      canaryChecks: { action: string; result: string }[];
    };
    expect(run.canaryChecks.map((c) => [c.action, c.result])).toEqual([
      ['delete-post', 'passed'],
      ['undo-repost', 'passed'],
    ]);
  } finally {
    await h.close();
  }
});
test('X-OHNEKLICK-1 REV1 a canary check that would not fit the day cap ends the run without its deletion', async () => {
  const h = await harness();
  try {
    // 192 page opens already today: the first canary's 4 pages fit (196);
    // the undo-repost canary would need up to 6 more and ends the run.
    const writer = h.store.browserOutcomeWriter(),
      at = new Date(Date.parse(FIXTURE.now) - 60000).toISOString();
    const prior = {
      runId: 'generated-day',
      platform: 'x' as const,
      accountKey: FIXTURE.account.key,
      mode: 'delete' as const,
      planHash: 'a'.repeat(64),
      startedAt: at,
      endedAt: null,
      endReason: null,
      bodyShapes: {},
      profileReport: null,
    };
    await writer.begin(prior);
    for (let i = 0; i < 192; i++) await writer.pageOpen(prior.runId, at);
    await writer.finish({ ...prior, endedAt: at, endReason: 'done' });
    const result = await h.run(true);
    expect(result).toMatchObject({ endReason: 'daily-cap' });
    expect(h.calls.filter((c) => c.startsWith('delete:'))).toEqual([
      'delete:1001',
    ]);
  } finally {
    await h.close();
  }
});
