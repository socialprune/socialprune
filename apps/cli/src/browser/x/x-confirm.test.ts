import { EventEmitter } from 'node:events';
import { afterEach, expect, test, vi } from 'vitest';
import type { BrowserContext, Locator, Page, Response } from 'playwright-core';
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
import * as api from './api.ts';
import { CliError } from '../../cli/errors.ts';

/**
 * X-CONFIRM-1 (run b11c2c4e on 3eeea44): X answered the bound deletion 200
 * with data.delete_tweet.tweet_results.{id, rest_id} and no toast the run
 * could read, so it settled ambiguous CONFIRMATION_MISSING. Generated
 * answers on the production origins.
 */
afterEach(() => {
  vi.restoreAllMocks();
});
const planned = '1234567890123456789';
const original = '1234567890123456700';
const other = '1234567890123456780';
const deleted = (restId: string, extra: Record<string, unknown> = {}) => ({
  data: {
    delete_tweet: {
      tweet_results: { id: 'VHdlZXQ6generated', rest_id: restId, ...extra },
    },
  },
});
async function run(
  answerBody: unknown,
  options: {
    toast?: boolean;
    action?: 'delete-post' | 'undo-repost';
    marker?: string;
  } = {},
) {
  const action = options.action ?? 'delete-post';
  let handler!: (route: unknown) => Promise<void>;
  const url =
    action === 'delete-post'
      ? 'https://api.x.com/graphql/generated/deleteTweetMutation'
      : 'https://api.x.com/graphql/generated/deleteRetweetMutation';
  const variables =
    action === 'delete-post'
      ? { tweet_id: planned }
      : { source_tweet_id: original };
  const final = {
    click: async () => {
      await handler({
        request: () => ({
          method: () => 'POST',
          url: () => url,
          postData: () => JSON.stringify({ variables, queryId: 'generated' }),
        }),
        abort: () => Promise.resolve(),
        fallback: () => Promise.resolve(),
      });
    },
  } as unknown as Locator;
  const control = { click: () => Promise.resolve() } as unknown as Locator;
  vi.spyOn(xSelectors, 'state').mockResolvedValue('present');
  // REV1: the page's markers after the answer; a case may plant one.
  const check = vi
    .spyOn(xSelectors, 'check')
    .mockImplementation(() =>
      options.marker
        ? Promise.reject(
            new CliError(
              'PLATFORM_CHECK',
              undefined,
              undefined,
              options.marker,
            ),
          )
        : Promise.resolve(),
    );
  vi.spyOn(xSelectors, 'more').mockResolvedValue(control);
  vi.spyOn(xSelectors, 'deleteMenu').mockResolvedValue(control);
  vi.spyOn(xSelectors, 'confirm').mockResolvedValue(final);
  vi.spyOn(xSelectors, 'repostTarget').mockResolvedValue(original);
  vi.spyOn(xSelectors, 'repost').mockResolvedValue(control);
  vi.spyOn(xSelectors, 'undoRepost').mockResolvedValue(final);
  // The toast: visible and confirming only when the case says so.
  const toastWaits: number[] = [];
  vi.spyOn(xSelectors, 'confirmationLocator').mockReturnValue({
    waitFor: ({ timeout }: { timeout: number }) => {
      toastWaits.push(timeout);
      return options.toast
        ? Promise.resolve()
        : Promise.reject(new Error('Generated timeout'));
    },
  } as unknown as Locator);
  const toastRead = vi
    .spyOn(xSelectors, 'confirmation')
    .mockResolvedValue(Boolean(options.toast));
  const response = {
    request: () => ({ method: () => 'POST' }),
    url: () => url,
    status: () => 200,
    json: () => Promise.resolve(answerBody),
  } as unknown as Response;
  const page = {
    isClosed: () => false,
    url: () => `https://x.com/i/web/status/${planned}`,
    waitForResponse: (predicate: (value: Response) => boolean) =>
      Promise.resolve(predicate(response) ? response : null),
  } as unknown as Page;
  const context = Object.assign(new EventEmitter(), {
    pages: () => [page],
    newPage: () => Promise.resolve(page),
    route: (_pattern: string, value: typeof handler) => {
      handler = value;
      return Promise.resolve();
    },
    routeWebSocket: () => Promise.resolve(),
  }) as unknown as BrowserContext;
  const driver = await pageDriver({
    context,
    origin: 'https://x.com',
    allowedOrigins: ['https://x.com', 'https://api.x.com'],
    responseTimeoutMs: 30_000,
    record: () => Promise.resolve(),
  });
  const result = await driver.delete(planned, action);
  return { result, driver, toastWaits, toastRead, check };
}
test('X-CONFIRM-1 an answer whose data names exactly the planned post confirms without a toast, after one short read', async () => {
  const r = await run(deleted(planned));
  expect(r.result).toMatchObject({ state: 'deleted', code: null });
  // One diagnostic read of at most 2 s, never the 30 s toast wait.
  expect(r.toastWaits).toEqual([2000]);
  expect(r.toastRead).not.toHaveBeenCalled();
  expect(r.driver.confirmations?.()).toEqual([
    expect.objectContaining({ confirmedBy: 'answer', answer: 'confirms' }),
  ]);
});
test('X-CONFIRM-1 REV1 a confirming answer reads the page markers before it settles', async () => {
  const r = await run(deleted(planned));
  expect(r.result).toMatchObject({ state: 'deleted' });
  expect(r.check).toHaveBeenCalled();
});
test.each(['marker-rate-limit', 'marker-login', 'notice-text'])(
  'X-CONFIRM-1 REV1 a confirming answer with %s on the page after the click ends ambiguous PLATFORM_CHECK with that reason',
  async (marker) => {
    const r = await run(deleted(planned), { marker });
    expect(r.result).toMatchObject({
      state: 'ambiguous',
      code: 'PLATFORM_CHECK',
      stop: { code: 'PLATFORM_CHECK', reason: marker },
    });
    expect(r.result).toHaveProperty('receipt.status', 200);
  },
);
test('X-CONFIRM-1 an undo answer naming the original confirms', async () => {
  const r = await run(
    {
      data: {
        unretweet: { source_tweet_results: { result: { rest_id: original } } },
      },
    },
    { action: 'undo-repost' },
  );
  expect(r.result).toMatchObject({ state: 'deleted' });
  expect(r.driver.confirmations?.()[0]).toMatchObject({
    confirmedBy: 'answer',
  });
});
test.each([
  ['another post', deleted(other), 'other-id'],
  [
    'the planned and another post',
    deleted(planned, { quoted: other }),
    'other-id',
  ],
  ['no post', deleted('VHdlZXQ6only'), 'no-id'],
  ['no data', { data: null }, 'no-data'],
  [
    'the planned post as a number',
    deleted(Number(planned) as unknown as string),
    'other-id',
  ],
] as const)(
  'X-CONFIRM-1 an answer naming %s does not confirm; without a toast it stays ambiguous',
  async (_name, body, reading) => {
    const r = await run(body);
    expect(r.result).toMatchObject({
      state: 'ambiguous',
      code: 'CONFIRMATION_MISSING',
    });
    expect(r.toastWaits).toEqual([30_000]);
    expect(r.driver.confirmations?.()).toEqual([
      expect.objectContaining({ confirmedBy: null, answer: reading }),
    ]);
  },
);
test('X-CONFIRM-1 an answer with errors stays ambiguous as before', async () => {
  const r = await run({ ...deleted(planned), errors: [{ message: 'x' }] });
  expect(r.result).toMatchObject({
    state: 'ambiguous',
    code: 'PLATFORM_RESPONSE',
  });
  expect(r.toastWaits).toEqual([]);
});
test('X-CONFIRM-1 the toast path is unchanged when the answer does not confirm', async () => {
  const r = await run(deleted('VHdlZXQ6only'), { toast: true });
  expect(r.result).toMatchObject({ state: 'deleted' });
  expect(r.toastWaits).toEqual([30_000]);
  expect(r.toastRead).toHaveBeenCalledOnce();
  expect(r.driver.confirmations?.()).toEqual([
    expect.objectContaining({ confirmedBy: 'toast', answer: 'no-id' }),
  ]);
});
test('X-CONFIRM-1 the answer reading in isolation', () => {
  expect(api.answerConfirmation(deleted(planned), planned)).toBe('confirms');
  expect(api.answerConfirmation(deleted(other), planned)).toBe('other-id');
  expect(api.answerConfirmation({ errors: [] }, planned)).toBe('no-data');
  expect(api.answerConfirmation('not an object', planned)).toBe('no-data');
});
test('X-CONFIRM-1 the toast counts read no text', async () => {
  const counted = (n: number) => ({
    count: () => Promise.resolve(n),
    or: () => counted(n),
    filter: () => counted(0),
  });
  const page = {
    locator: (selector: string) => counted(selector.includes('status') ? 2 : 0),
    getByTestId: () => counted(0),
  } as unknown as Page;
  await expect(xSelectors.confirmationFacts(page)).resolves.toEqual({
    statuses: 2,
    alerts: 0,
    toastTestid: false,
    word: false,
  });
});
