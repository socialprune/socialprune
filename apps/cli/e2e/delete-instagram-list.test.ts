import { mkdtemp, rm, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { chromium } from '@playwright/test';
import type { WorkspaceV2 } from '@socialprune/core';
import { SQLiteStore } from '../src/workspace/sqlite-store.ts';
import { createProfile } from '../src/browser/profile.ts';
import { startConfirmation } from '../src/browser/confirmation.ts';
import { productionContext } from '../src/browser/instagram/driver.ts';
import {
  checkInstagramDeletePage,
  instagramDeleteIdentity,
  clickInstagramDelete,
  instagramDeleteUiConfirmed,
  verifyInstagramComment,
  expandInstagramDeleteComment,
} from '../src/browser/instagram/delete-driver.ts';
import { runInstagramDeletion } from '../src/browser/instagram/delete-run.ts';
import { planInstagramDeletion } from '../src/browser/instagram/delete-plan.ts';
import { LIST_DELETE_REQUEST } from '../src/browser/instagram/list-delete.ts';
import { fakeInstagram } from './fake-instagram/server.ts';
import { instagramDeleteFixture } from './fake-instagram/delete-fixture.ts';
import type { ListDeleteCase } from './fake-instagram/list-delete-page.ts';
import { listRunDiagnostic } from './fake-instagram/list-run-diagnostic.ts';

/**
 * B1 (the maintainer's decision of 2026-11-24 13:44 local): `delete
 * instagram` against the generated list deletion route, headless, on
 * generated data only. Written on 2026-11-29 and not yet run: every
 * expectation below is derived from the code and the fake, and the first
 * hidden run decides whether it holds.
 *
 * The workspace has `count` marked comments, all confirmed through the list.
 * The newest stays manual as `export-edge`; the others lie three or more days
 * earlier and are planned as list rows. No post row exists, so the required
 * canary is the list canary.
 */
async function listWorkspace(count: number): Promise<WorkspaceV2> {
  const workspace = await instagramDeleteFixture(count);
  const newest = Math.max(
    ...workspace.items.map((item) => Date.parse(item.createdAt)),
  );
  for (const [index, item] of workspace.items.entries()) {
    if (Date.parse(item.createdAt) !== newest)
      item.createdAt = new Date(
        Date.parse(item.createdAt) - (3 + index) * 86_400_000,
      ).toISOString();
    const context = workspace.instagramContext![index]!;
    workspace.instagramContext![index] = {
      ...context,
      confirmedBy: 'list',
      comment: { id: null, createdAt: null, expandClicks: 0 },
    };
    delete workspace.instagramContext![index].likes;
    delete workspace.instagramContext![index].replies;
  }
  return workspace;
}
async function listRun(scenario: ListDeleteCase, afterCanary = false) {
  const root = await mkdtemp(join(tmpdir(), 'sp-b1-list-browser-'));
  const workspace = await listWorkspace(afterCanary ? 4 : 3),
    account = workspace.items[0]!.account.key;
  const store = await SQLiteStore.open(join(root, 'socialprune.sqlite'), {
    initial: workspace,
  });
  const profile = join(root, 'profile');
  await createProfile(profile, 'instagram');
  const server = await fakeInstagram(4875, workspace.items);
  server.listDeletionCase(scenario);
  let clock = Date.parse('2026-10-25T12:00:00.000Z');
  let plan = await planInstagramDeletion(store, account, new Date(clock));
  // DIAG-1: the run's own notices, read only for closed tokens and numbers.
  const notices: string[] = [];
  let scenarioNow: ListDeleteCase = afterCanary ? 'success' : scenario;
  const diagnose = () =>
    listRunDiagnostic({
      notices,
      store,
      root,
      server,
      items: workspace.items,
      targetId: plan.listRows[0]?.item.id ?? null,
      scenario: scenarioNow,
    });
  const execute = () =>
    runInstagramDeletion(
      {
        store,
        workspace: root,
        plan,
        profile,
        executablePath: chromium.executablePath(),
        lang: 'en',
        list: '',
        verify: false,
        now: () => new Date(clock),
        signal: new AbortController().signal,
        notice: (text) => {
          notices.push(text);
        },
      },
      {
        ...productionContext,
        origin: server.origin,
        port: 4876,
        responseMs: 5000,
        policy: {
          platform: (input) => new URL(input).origin === server.origin,
          image: () => false,
        },
        launch: async (directory, executablePath) => {
          const context = await chromium.launchPersistentContext(directory, {
            executablePath,
            headless: true,
            offline: true,
            serviceWorkers: 'block',
          });
          const control = async (page: import('playwright-core').Page) => {
            try {
              await page.waitForURL('http://127.0.0.1:4876/**', {
                timeout: 15000,
              });
              await page
                .getByRole('button', { name: 'Start', exact: true })
                .click();
              await page
                .getByRole('button', { name: 'Continue', exact: true })
                .click({ timeout: 30000 });
            } catch {
              /* Refused canaries and ended contexts expose no Continue. */
            }
          };
          for (const page of context.pages()) void control(page);
          context.on('page', (page) => {
            void control(page);
          });
          return context;
        },
        sleep: async (ms) => {
          clock += ms;
          await new Promise((resolve) => setTimeout(resolve, 10));
        },
        close: async (context) => {
          await context.close();
        },
        confirmation: startConfirmation,
        checkPage: checkInstagramDeletePage,
        identity: instagramDeleteIdentity,
        click: clickInstagramDelete,
        uiConfirmed: instagramDeleteUiConfirmed,
        verify: verifyInstagramComment,
        expand: expandInstagramDeleteComment,
      },
    );
  try {
    expect(plan).toMatchObject({ canary: true, listCanary: true, rows: [] });
    expect(plan.listRows.length).toBe(afterCanary ? 3 : 2);
    expect(plan.eligibility.listManual['export-edge']).toBe(1);
    if (afterCanary) {
      server.listDeletionCase('success');
      const canary = await execute();
      expect(canary, await diagnose()).toMatchObject({
        completed: 1,
        endReason: 'canary',
      });
      clock += 60000;
      plan = await planInstagramDeletion(store, account, new Date(clock));
      expect(plan.listCanary).toBe(false);
      server.listDeletionCase(scenario);
      scenarioNow = scenario;
    }
    const result = await execute();
    const diagnostic = await diagnose();
    const journal = await store.browserJournal();
    const reports = join(root, 'context', 'instagram');
    const reportFile = (await readdir(reports))
      .filter((name) => name.startsWith('delete-'))
      .sort()
      .at(-1);
    return {
      result,
      diagnostic,
      journal,
      deletions: journal.attempts.filter((a) => a.action === 'delete-comment'),
      report: reportFile
        ? (JSON.parse(await readFile(join(reports, reportFile), 'utf8')) as {
            stop: string | null;
            warning: string | null;
            watchedRoute: string | null;
          })
        : undefined,
      requests: server.listDeleteAttempts.map((indices) => [...indices]),
      removed: [...server.listRemoved],
      nextPlan: await planInstagramDeletion(store, account, new Date(clock)),
      warning: await store
        .browserOutcomeWriter()
        .xWarning(account, undefined, 'instagram'),
    };
  } finally {
    await server.close();
    await store.close();
    await rm(root, { recursive: true, force: true });
  }
}
test('B1 success: the watched list canary deletes one row, settles deleted with its list receipt and accepts the list mode only', async () => {
  const { result, diagnostic, deletions, requests, removed, nextPlan, report } =
    await listRun('success');
  // Expected settlement: sending then deleted, both with route list.
  expect(result, diagnostic).toMatchObject({
    completed: 1,
    endReason: 'canary',
    code: null,
  });
  expect(report?.watchedRoute).toBe('list');
  expect(requests).toHaveLength(1);
  expect(requests[0]).toHaveLength(1);
  expect(removed).toEqual(requests[0]);
  expect(deletions.map((a) => [a.state, a.route])).toEqual([
    ['sending', 'list'],
    ['deleted', 'list'],
  ]);
  expect(deletions[1]?.receipt).toMatchObject({
    method: 'POST',
    path: LIST_DELETE_REQUEST.path,
    status: 200,
    shape: ['status'],
  });
  expect(nextPlan).toMatchObject({ listCanary: false, canary: true });
});
test('B1 success after an accepted list canary: a main run deletes the remaining list rows', async () => {
  const { result, diagnostic, deletions, requests } = await listRun(
    'success',
    true,
  );
  // Expected: the canary plus two main-run deletions, all settled deleted.
  expect(result, diagnostic).toMatchObject({ completed: 2, endReason: 'done' });
  expect(requests).toHaveLength(3);
  expect(deletions.filter((a) => a.state === 'deleted')).toHaveLength(3);
});
test.each(['two-selected', 'confirmation-two'] as const)(
  'B1.2 %s cancels before any request, stops as shape-changed and keeps the list canary required',
  async (scenario) => {
    const { result, deletions, requests, nextPlan } = await listRun(scenario);
    // Expected stop: INSTAGRAM_SHAPE_CHANGED before the sending record.
    expect(result).toMatchObject({
      completed: 0,
      code: 'INSTAGRAM_SHAPE_CHANGED',
    });
    expect(requests).toEqual([]);
    expect(deletions).toEqual([]);
    expect(nextPlan.listCanary).toBe(true);
  },
);
test.each(['not-removed', 'extra-row-removed'] as const)(
  'B1.3 %s after an accepted answer settles ambiguous, blocks a resend and requires a new canary on both routes',
  async (scenario) => {
    const { result, deletions, requests, nextPlan } = await listRun(scenario);
    // Expected settlement: ambiguous with route list; stop receipt-unconfirmed.
    expect(result.completed).toBe(0);
    expect(result.code).not.toBeNull();
    expect(requests).toHaveLength(1);
    expect(deletions.map((a) => [a.state, a.route])).toEqual([
      ['sending', 'list'],
      ['ambiguous', 'list'],
    ]);
    expect(nextPlan).toMatchObject({ canary: true, listCanary: true });
    expect(nextPlan.listRows.map((row) => row.item.id)).not.toContain(
      deletions[0]!.itemId,
    );
  },
);
test('B1.2 state-change: a second write after the list request is aborted, stops the run and leaves the attempt ambiguous', async () => {
  const { result, deletions, requests } = await listRun('state-change');
  // Expected stop: the network guard's unexpected state change; ambiguous.
  expect(result.completed).toBe(0);
  expect(result.code).not.toBeNull();
  expect(requests).toHaveLength(1);
  expect(deletions.at(-1)).toMatchObject({ state: 'ambiguous', route: 'list' });
});
test.each(['http-429', 'Action Blocked'] as const)(
  'B1.5 %s stops on the list attempt as a platform check and gates later deletion',
  async (scenario) => {
    const { result, deletions, requests, warning } = await listRun(scenario);
    // Expected stop: platform-check with the warning gate set; ambiguous.
    expect(result.endReason).toBe('platform-check');
    expect(requests).toHaveLength(1);
    expect(warning?.acknowledged).toBe(false);
    expect(deletions.at(-1)).toMatchObject({
      state: 'ambiguous',
      route: 'list',
    });
  },
);
