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
import { unexpectedAction } from './fill/read.ts';
import { XResponseWindows } from './rate-windows.ts';
import { mutationTarget } from './markup.ts';

/**
 * X-API-1 (run 53255956 on b38a6a5): the final click sent exactly one
 * POST api.x.com/graphql/<id>/deleteTweetMutation, X answered 200, and the
 * run settled ambiguous RESPONSE_UNKNOWN: the waiter, the request guard, the
 * deny-list and the target binding all read only x.com/i/api/... with
 * PascalCase names. Generated requests on the production origins.
 */
afterEach(() => {
  vi.restoreAllMocks();
});
const planned = '1234567890123456789';
const other = '1234567890123456780';
const deletion = 'https://api.x.com/graphql/generated/deleteTweetMutation';
const body = (variables: unknown) =>
  JSON.stringify({ variables, queryId: 'generated' });
type Route = {
  request: () => unknown;
  abort: (code?: string) => Promise<void>;
  fallback: () => Promise<void>;
};
async function run(options: {
  url?: string;
  postData?: string;
  answer?: boolean;
  method?: string;
}) {
  let handler!: (route: Route) => Promise<void>;
  const routed = { abort: vi.fn(), fallback: vi.fn() };
  const request = (url: string, postData: string | null, method: string) => ({
    method: () => method,
    url: () => url,
    postData: () => postData,
  });
  const send = (url: string, postData: string | null, method = 'POST') =>
    handler({
      request: () => request(url, postData, method),
      abort: routed.abort.mockResolvedValue(undefined),
      fallback: routed.fallback.mockResolvedValue(undefined),
    });
  const sent = { url: options.url ?? deletion };
  const final = {
    click: async () => {
      await send(
        sent.url,
        options.postData ?? body({ tweet_id: planned }),
        options.method,
      );
    },
  } as unknown as Locator;
  const control = { click: () => Promise.resolve() } as unknown as Locator;
  vi.spyOn(xSelectors, 'state').mockResolvedValue('present');
  vi.spyOn(xSelectors, 'more').mockResolvedValue(control);
  vi.spyOn(xSelectors, 'deleteMenu').mockResolvedValue(control);
  vi.spyOn(xSelectors, 'confirm').mockResolvedValue(final);
  vi.spyOn(xSelectors, 'confirmationLocator').mockReturnValue({
    waitFor: () => Promise.resolve(),
  } as unknown as Locator);
  vi.spyOn(xSelectors, 'confirmation').mockResolvedValue(true);
  const response = {
    request: () => ({ method: () => 'POST' }),
    url: () => sent.url,
    status: () => 200,
    json: () => Promise.resolve({ data: { delete_result: {} } }),
  } as unknown as Response;
  const matched: boolean[] = [];
  const page = {
    isClosed: () => false,
    url: () => `https://x.com/i/web/status/${planned}`,
    // The waiter's own predicate decides whether X's answer is the one.
    waitForResponse: (predicate: (value: Response) => boolean) => {
      const match = options.answer !== false && predicate(response);
      matched.push(match);
      return Promise.resolve(match ? response : null);
    },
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
  return { driver, routed, send, matched };
}
test('X-API-1 deleteTweetMutation on api.x.com naming the planned post is let through and its 200 answer settles deleted', async () => {
  const r = await run({});
  expect(await r.driver.delete(planned, 'delete-post')).toMatchObject({
    state: 'deleted',
    receipt: { path: '/graphql/generated/deleteTweetMutation', status: 200 },
  });
  expect(r.routed.fallback).toHaveBeenCalledOnce();
  expect(r.routed.abort).not.toHaveBeenCalled();
  expect(r.matched).toEqual([true]);
});
test('X-API-1 an unmeasured body key naming only the planned post is accepted', async () => {
  const r = await run({ postData: body({ tweetId: planned }) });
  expect(await r.driver.delete(planned, 'delete-post')).toMatchObject({
    state: 'deleted',
  });
});
test.each([
  ['another post', body({ tweetId: other })],
  ['the planned and another post', body({ tweetId: planned, reply: other })],
  ['no post', body({ dark_request: false })],
  ['the planned post as a number', body({ tweetId: Number(planned) })],
  ['a body that is not JSON', 'not json'],
])(
  'X-API-1 deleteTweetMutation naming %s is aborted before it leaves',
  async (_name, postData) => {
    const r = await run({ postData });
    expect(await r.driver.delete(planned, 'delete-post')).toMatchObject({
      state: 'ambiguous',
      code: 'X_MUTATION_TARGET',
    });
    expect(r.routed.abort).toHaveBeenCalledOnce();
    expect(r.routed.fallback).not.toHaveBeenCalled();
    // Content-free: the key paths of the variables, never their values.
    const records = r.driver.mutations?.() ?? [];
    expect(records).toEqual([
      expect.objectContaining({
        outcome: 'aborted-target',
        operation: 'deletetweet',
      }),
    ]);
    expect(JSON.stringify(records)).not.toMatch(/\d{6}|not json/);
  },
);
test.each([
  'https://api.x.com/graphql/generated/deleteTweetMutation',
  'https://api.x.com/graphql/generated/deleteRetweetMutation',
  'https://api.x.com/graphql/generated/unretweetMutation',
  'https://x.com/i/api/graphql/generated/DeleteTweet',
  'https://api.x.com/1.1/statuses/destroy/1234567890123456789.json',
])(
  'X-API-1 a deletion outside the expected attempt (%s) is aborted and stops the next step',
  async (url) => {
    const r = await run({});
    await r.send(url, body({ tweetId: planned }));
    expect(r.routed.abort).toHaveBeenCalledWith('blockedbyclient');
    expect(r.routed.fallback).not.toHaveBeenCalled();
    expect(r.driver.mutations?.()).toEqual([
      expect.objectContaining({
        outcome: 'aborted-unexpected',
        keyPaths: ['tweetId'],
      }),
    ]);
    await expect(r.driver.delete(planned, 'delete-post')).rejects.toMatchObject(
      { code: 'X_MUTATION_TARGET' },
    );
  },
);
test('X-API-1 REV1 an HTTP DELETE to the expected name during the attempt is aborted, never let through', async () => {
  const r = await run({ method: 'DELETE' });
  expect(await r.driver.delete(planned, 'delete-post')).toMatchObject({
    code: 'X_MUTATION_TARGET',
  });
  expect(r.routed.abort).toHaveBeenCalledOnce();
  expect(r.routed.fallback).not.toHaveBeenCalled();
});
test.each([
  ['unrepostMutation', 'unrepost'],
  ['undoRepostMutation', 'undorepost'],
  ['removeRetweetMutation', 'removeretweet'],
])(
  'X-API-1 REV1 an undo sent as %s is aborted and recorded by its normalized name',
  async (name, operation) => {
    const r = await run({});
    await r.send(
      `https://api.x.com/graphql/generated/${name}`,
      body({ sourceTweetId: planned }),
    );
    expect(r.routed.abort).toHaveBeenCalledWith('blockedbyclient');
    expect(r.driver.mutations?.()).toEqual([
      {
        outcome: 'aborted-unexpected',
        operation,
        keyPaths: ['sourceTweetId'],
      },
    ]);
  },
);
test('X-API-1 an undo request during a post deletion is not the expected one and is aborted', async () => {
  const r = await run({
    url: 'https://api.x.com/graphql/generated/deleteRetweetMutation',
    postData: body({ source_tweet_id: planned }),
  });
  expect(await r.driver.delete(planned, 'delete-post')).toMatchObject({
    code: 'X_MUTATION_TARGET',
  });
  expect(r.routed.abort).toHaveBeenCalledOnce();
});
test.each([
  'https://api.x.com/graphql/generated/createTweetMutation',
  'https://api.x.com/graphql/generated/favoriteTweetMutation',
  'https://api.x.com/1.1/friendships/create.json',
])(
  'X-API-1 the deny-list aborts %s on api.x.com and stops the run',
  async (url) => {
    const r = await run({});
    await r.send(url, body({}));
    expect(r.routed.abort).toHaveBeenCalledWith('blockedbyclient');
    await expect(r.driver.delete(planned, 'delete-post')).rejects.toMatchObject(
      { code: 'UNEXPECTED_ACTION' },
    );
  },
);
test.each([
  'https://api.x.com/graphql/generated/usePremiumPaywallOnLoadMutation',
  'https://api.x.com/graphql/generated/HomeTimeline',
  'https://api.x.com/1.1/graphql/viewer_context.json',
  'https://api.x.com/1.1/live_pipeline/update_subscriptions',
])("X-API-1 X's own page call %s stays allowed", async (url) => {
  const r = await run({});
  await r.send(url, body({}));
  expect(r.routed.fallback).toHaveBeenCalledOnce();
  expect(r.routed.abort).not.toHaveBeenCalled();
});
test('X-API-1 an expected deletion without a matching answer records its key paths', async () => {
  const r = await run({
    postData: body({ tweetId: planned, dark_request: false }),
    answer: false,
  });
  expect(await r.driver.delete(planned, 'delete-post')).toMatchObject({
    state: 'ambiguous',
    code: 'RESPONSE_UNKNOWN',
  });
  expect(r.driver.mutations?.()).toEqual([
    {
      outcome: 'unanswered',
      operation: 'deletetweet',
      keyPaths: ['tweetId', 'dark_request'],
      // X-UNDO-1: a deletion's planned entry is its own target.
      heldPlanned: true,
      heldOriginal: true,
      // X-NAV-1: the page stayed where it was.
      url: 'same',
      moved: false,
    },
  ]);
});
test('X-API-1 the fill guard reads api.x.com and both name forms', () => {
  for (const url of [
    'https://api.x.com/graphql/generated/createTweetMutation',
    'https://api.x.com/graphql/generated/favoriteTweetMutation',
    'https://api.x.com/graphql/generated/deleteTweetMutation',
    'https://api.x.com/1.1/friendships/create.json',
  ])
    expect(unexpectedAction('POST', url)).toBe(true);
  expect(
    unexpectedAction(
      'POST',
      'https://api.x.com/graphql/generated/usePremiumPaywallOnLoadMutation',
    ),
  ).toBe(false);
  // The former forms still count.
  expect(
    unexpectedAction(
      'POST',
      'https://x.com/i/api/graphql/generated/FavoriteTweet',
    ),
  ).toBe(true);
});
test('X-API-1 deleteTweetMutation on api.x.com is the deletion rate window', () => {
  const now = 1_000_000;
  const windows = new XResponseWindows();
  windows.observe(
    'https://api.x.com/graphql/generated/deleteTweetMutation',
    {
      'x-rate-limit-limit': '500',
      'x-rate-limit-remaining': '490',
      'x-rate-limit-reset': String(Math.floor(now / 1000) + 600),
    },
    now,
  );
  expect(windows.summary()).toEqual([
    expect.objectContaining({ operation: 'deleteTweetMutation', limit: 500 }),
  ]);
  expect(windows.permitsFastDeletion(now)).toBe(true);
});
test('X-API-1 REST /1.1/ on api.x.com is api-other, not graphql-other', () => {
  const now = 1_000_000;
  const windows = new XResponseWindows();
  windows.observe(
    'https://api.x.com/1.1/graphql/viewer_context.json',
    {
      'x-rate-limit-limit': '50',
      'x-rate-limit-remaining': '49',
      'x-rate-limit-reset': String(Math.floor(now / 1000) + 600),
    },
    now,
  );
  expect(windows.summary()[0]?.operation).toBe('api-other');
});
test('X-API-1 the REV2 binding accepts an unmeasured key naming only the planned post', () => {
  expect(
    mutationTarget('DeleteTweet', body({ tweetId: planned }), planned),
  ).toBe(true);
  expect(
    mutationTarget(
      'DeleteTweet',
      body({ tweetId: planned, reply: other }),
      planned,
    ),
  ).toBe(false);
});
