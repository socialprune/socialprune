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
import { deletionLike, xApiCall, xApiOrigins } from './api.ts';
import { unexpectedAction } from './fill/read.ts';
import { XResponseWindows } from './rate-windows.ts';

/**
 * X-LAND-1: the /graphql/v2/<query>/<Operation> form read the query ID as
 * the operation, so a deletion in it passed unbound. Generated URLs and IDs
 * on the production origins.
 */
afterEach(() => {
  vi.restoreAllMocks();
});
const X = xApiOrigins('https://x.com');
const planned = '1234567890123456789';
const other = '1234567890123456780';
const forms = [
  ['api.x.com', 'https://api.x.com/graphql/v2/genQuery/deleteTweetMutation'],
  ['x.com', 'https://x.com/i/api/graphql/v2/genQuery/DeleteTweet'],
] as const;
test.each(forms)(
  'X-LAND-1 the v2 form on %s reads its operation, not its query ID',
  (_host, url) => {
    expect(xApiCall(url, X)).toMatchObject({
      kind: 'graphql',
      operation: 'deletetweet',
    });
    expect(deletionLike('POST', url, X)).toBe(true);
    expect(unexpectedAction('POST', url)).toBe(true);
  },
);
test.each([
  'https://api.x.com/graphql/v2/genQuery/HomeTimeline',
  'https://x.com/i/api/graphql/v2/genQuery/TweetDetail',
])('X-LAND-1 a v2 page call %s stays allowed', (url) => {
  expect(deletionLike('POST', url, X)).toBe(false);
});
test.each([
  // A query ID that looks like a version: still read by the operation.
  ['https://api.x.com/graphql/v2/deleteTweetMutation', 'deletetweet'],
  // A deletion hidden in a later segment fails closed.
  ['https://api.x.com/graphql/v2/genQuery/HomeTimeline/deleteTweet', null],
])('X-LAND-1 %s is deletion-like', (url, operation) => {
  expect(deletionLike('POST', url, X)).toBe(true);
  if (operation) expect(xApiCall(url, X)).toMatchObject({ operation });
});
test('X-LAND-1 the v2 deletion names its rate window by the operation', () => {
  const now = 1_000_000;
  const windows = new XResponseWindows();
  windows.observe(
    'https://api.x.com/graphql/v2/genQuery/deleteTweetMutation',
    {
      'x-rate-limit-limit': '500',
      'x-rate-limit-remaining': '490',
      'x-rate-limit-reset': String(Math.floor(now / 1000) + 600),
    },
    now,
  );
  expect(windows.summary()[0]?.operation).toBe('deleteTweetMutation');
  expect(windows.permitsFastDeletion(now)).toBe(true);
});
async function run(url: string, tweetId: string) {
  let handler!: (route: unknown) => Promise<void>;
  const routed = { abort: vi.fn(), fallback: vi.fn() };
  const final = {
    click: () =>
      handler({
        request: () => ({
          method: () => 'POST',
          url: () => url,
          postData: () =>
            JSON.stringify({ variables: { tweetId }, queryId: 'generated' }),
        }),
        abort: routed.abort.mockResolvedValue(undefined),
        fallback: routed.fallback.mockResolvedValue(undefined),
      }),
  } as unknown as Locator;
  const control = { click: () => Promise.resolve() } as unknown as Locator;
  vi.spyOn(xSelectors, 'state').mockResolvedValue('present');
  vi.spyOn(xSelectors, 'check').mockResolvedValue(undefined);
  vi.spyOn(xSelectors, 'more').mockResolvedValue(control);
  vi.spyOn(xSelectors, 'deleteMenu').mockResolvedValue(control);
  vi.spyOn(xSelectors, 'confirm').mockResolvedValue(final);
  vi.spyOn(xSelectors, 'confirmationLocator').mockReturnValue({
    waitFor: () => Promise.reject(new Error('Generated timeout')),
  } as unknown as Locator);
  vi.spyOn(xSelectors, 'confirmation').mockResolvedValue(false);
  const response = {
    request: () => ({ method: () => 'POST' }),
    url: () => url,
    status: () => 200,
    json: () =>
      Promise.resolve({
        data: { delete_tweet: { tweet_results: { rest_id: planned } } },
      }),
  } as unknown as Response;
  const page = {
    isClosed: () => false,
    url: () => `https://x.com/generated_person/status/${planned}`,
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
    responseTimeoutMs: 1000,
    record: () => Promise.resolve(),
  });
  return { result: await driver.delete(planned, 'delete-post'), routed };
}
test.each(forms)(
  'X-LAND-1 a v2 deletion on %s naming the planned post is bound, answered and settles deleted',
  async (_host, url) => {
    const r = await run(url, planned);
    expect(r.result).toMatchObject({ state: 'deleted' });
    expect(r.routed.fallback).toHaveBeenCalledOnce();
    expect(r.routed.abort).not.toHaveBeenCalled();
  },
);
test.each(forms)(
  'X-LAND-1 a v2 deletion on %s naming another post is aborted before it leaves',
  async (_host, url) => {
    const r = await run(url, other);
    expect(r.result).toMatchObject({
      state: 'ambiguous',
      code: 'X_MUTATION_TARGET',
    });
    expect(r.routed.abort).toHaveBeenCalledOnce();
    expect(r.routed.fallback).not.toHaveBeenCalled();
  },
);
