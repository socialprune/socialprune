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
  | 'login-on-check';
async function harness(fault: Fault = 'none') {
  const directory = await mkdtemp(join(tmpdir(), 'sp-x-ohneklick-'));
  const store = await SQLiteStore.open(join(directory, 'socialprune.sqlite'), {
    initial: fixtureWorkspace(),
  });
  const profile = join(directory, 'profile');
  await createProfile(profile);
  const notices: string[] = [],
    waits: string[] = [],
    calls: string[] = [];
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
  const run = async (withOrder: boolean) =>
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
        verify: false,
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
        driver: () =>
          Promise.resolve({
            showConfirmation: () => Promise.resolve(),
            account: () => Promise.resolve(FIXTURE.account.handle),
            inspect: (id: string) => {
              calls.push(`inspect:${id}`);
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
              const after = deleted.size > 0;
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
              return Promise.resolve({
                state: 'present' as const,
                repost:
                  fault === 'repost-on' || !deleted.has(id)
                    ? ('on' as const)
                    : ('off' as const),
              });
            },
            delete: (id: string, action: string) => {
              calls.push(`delete:${id}`);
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
