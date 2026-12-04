import { EventEmitter } from 'node:events';
import { afterEach, expect, test, vi } from 'vitest';
import type { BrowserContext, Locator, Page } from 'playwright-core';
import { pageDriver } from './driver.ts';
vi.mock('./pages.ts', () => ({
  xRunPages: (context: BrowserContext) => ({
    startupPage: () => context.newPage(),
    newPage: () => context.newPage(),
    assertTabs: () => Promise.resolve(),
    flush: () => Promise.resolve(),
    check: () => undefined,
    snapshot: () => null,
    dispose: () => undefined,
  }),
}));
import { xSelectors } from './selectors.ts';
import { CliError } from '../../cli/errors.ts';

/**
 * X-STEPS-1: a count or hidden stop inside delete() names its stage, the ms
 * since the click before it and the page's control counts, without content;
 * no answer waiter is armed before such a stop. A generated clock moves only
 * with the generated clicks and steps.
 */
afterEach(() => {
  vi.restoreAllMocks();
});
const facts = {
  menus: 1,
  menuitems: 3,
  deleteItems: 1,
  dialogs: 0,
  deleteButtons: 0,
  dialogDeleteButtons: 0,
  caret: false,
  delete: false,
  confirmationSheetConfirm: false,
  unretweetConfirm: false,
};
async function driver(stepWaitMs?: number) {
  let clock = 1_000;
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  const control = {
    click: () => {
      clock += 100;
      return Promise.resolve();
    },
  } as unknown as Locator;
  const waitForResponse = vi.fn(() => Promise.resolve(null));
  const page = {
    isClosed: () => false,
    url: () => 'http://127.0.0.1/i/web/status/1001',
    waitForResponse,
  } as unknown as Page;
  const context = Object.assign(new EventEmitter(), {
    pages: () => [page],
    newPage: () => Promise.resolve(page),
    route: () => Promise.resolve(),
    routeWebSocket: () => Promise.resolve(),
  }) as unknown as BrowserContext;
  vi.spyOn(xSelectors, 'state').mockResolvedValue('present');
  vi.spyOn(xSelectors, 'repostTarget').mockResolvedValue('7001');
  const steps = {
    more: vi.spyOn(xSelectors, 'more').mockResolvedValue(control),
    deleteMenu: vi.spyOn(xSelectors, 'deleteMenu').mockResolvedValue(control),
    repost: vi.spyOn(xSelectors, 'repost').mockResolvedValue(control),
    stepFacts: vi.spyOn(xSelectors, 'stepFacts').mockResolvedValue(facts),
  };
  const stop = (reason: string, ms: number) => () => {
    clock += ms;
    return Promise.reject(
      new CliError('PLATFORM_CHECK', undefined, undefined, reason),
    );
  };
  const value = await pageDriver({
    context,
    origin: 'http://127.0.0.1',
    allowedOrigins: ['http://127.0.0.1'],
    responseTimeoutMs: 1000,
    record: () => Promise.resolve(),
    ...(stepWaitMs === undefined ? {} : { stepWaitMs }),
  });
  return { driver: value, steps, stop, waitForResponse, page };
}
test('X-STEPS-1 a confirm dialog that never renders stops count with stage confirm, its ms and counts, and arms no answer waiter', async () => {
  const d = await driver();
  vi.spyOn(xSelectors, 'confirm').mockImplementation(d.stop('count', 5000));
  const error = (await d.driver
    .delete('1001', 'delete-post')
    .catch((value: unknown) => value)) as CliError;
  expect(error).toMatchObject({ code: 'PLATFORM_CHECK', reason: 'count' });
  expect(error.stepDiagnostic).toEqual({ stage: 'confirm', ms: 5000, facts });
  expect(d.waitForResponse).not.toHaveBeenCalled();
  expect(JSON.stringify(error.stepDiagnostic)).not.toMatch(/1001|127\.0\.0\.1/);
});
test.each([
  ['more', 'more', 'count'],
  ['menu', 'deleteMenu', 'hidden'],
] as const)(
  'X-STEPS-1 a %s stop names its stage',
  async (stage, step, reason) => {
    const d = await driver();
    d.steps[step].mockImplementation(d.stop(reason, 40));
    const error = (await d.driver
      .delete('1001', 'delete-post')
      .catch((value: unknown) => value)) as CliError;
    expect(error.reason).toBe(reason);
    expect(error.stepDiagnostic?.stage).toBe(stage);
    // More has no click before it, so ms counts from the step's start; the
    // menu counts from the More click (140 ms since the start, 40 since it).
    expect(error.stepDiagnostic?.ms).toBe(40);
  },
);
test.each([
  ['repost', 'repost'],
  ['undo', 'undoRepost'],
] as const)(
  'X-STEPS-1 an undo-repost %s stop names its stage',
  async (stage, step) => {
    const d = await driver();
    if (step === 'undoRepost')
      vi.spyOn(xSelectors, 'undoRepost').mockImplementation(
        d.stop('count', 10),
      );
    else d.steps.repost.mockImplementation(d.stop('count', 10));
    const error = (await d.driver
      .delete('1004', 'undo-repost')
      .catch((value: unknown) => value)) as CliError;
    expect(error.stepDiagnostic?.stage).toBe(stage);
  },
);
test('X-STEPS-1 unreadable counts keep the stage and ms', async () => {
  const d = await driver();
  d.steps.stepFacts.mockRejectedValue(new Error('Generated page closed'));
  vi.spyOn(xSelectors, 'confirm').mockImplementation(d.stop('count', 20));
  const error = (await d.driver
    .delete('1001', 'delete-post')
    .catch((value: unknown) => value)) as CliError;
  expect(error.stepDiagnostic).toEqual({ stage: 'confirm', ms: 20 });
});
test('X-STEPS-1 other stops carry no step diagnostic and read no counts', async () => {
  const d = await driver();
  vi.spyOn(xSelectors, 'confirm').mockImplementation(
    d.stop('marker-login', 20),
  );
  const error = (await d.driver
    .delete('1001', 'delete-post')
    .catch((value: unknown) => value)) as CliError;
  expect(error.reason).toBe('marker-login');
  expect(error.stepDiagnostic).toBeUndefined();
  expect(d.steps.stepFacts).not.toHaveBeenCalled();
});
test('X-STEPS-1 the step wait reaches the selectors; without it they keep their default', async () => {
  const d = await driver(250);
  const confirm = vi
    .spyOn(xSelectors, 'confirm')
    .mockImplementation(d.stop('count', 0));
  await d.driver.delete('1001', 'delete-post').catch(() => undefined);
  expect(d.steps.deleteMenu).toHaveBeenCalledWith(d.page, 250);
  expect(confirm).toHaveBeenCalledWith(d.page, 250);
  vi.restoreAllMocks();
  const plain = await driver();
  const plainConfirm = vi
    .spyOn(xSelectors, 'confirm')
    .mockImplementation(plain.stop('count', 0));
  await plain.driver.delete('1001', 'delete-post').catch(() => undefined);
  expect(plainConfirm).toHaveBeenCalledWith(plain.page, undefined);
});
test('X-STEPS-1 the Step detail line holds counts only', async () => {
  const { stepDiagnosticLine } = await import('./markup.ts');
  expect(stepDiagnosticLine({ stage: 'confirm', ms: 5000, facts })).toBe(
    'Step detail: stage=confirm ms=5000 menus=1 menuitems=3 deleteItems=1 dialogs=0 deleteButtons=0 dialogDeleteButtons=0 caret=false delete=false confirmationSheetConfirm=false unretweetConfirm=false\n',
  );
  expect(stepDiagnosticLine({ stage: 'menu', ms: 12 })).toBe(
    'Step detail: stage=menu ms=12 facts=unread\n',
  );
});
