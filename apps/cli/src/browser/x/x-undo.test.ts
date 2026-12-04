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

/**
 * X-UNDO-1 (run 41048470 on 988786b): X's page undid the oldest repost as
 * POST api.x.com/graphql/<q>/retweetButtonUnretweetMutation with one
 * variable, tweetId; the guard aborted it because only DeleteRetweet was
 * expected. Generated IDs: the repost entry and the original it reposts.
 */
afterEach(() => {
  vi.restoreAllMocks();
});
const entry = '1234567890123456789';
const original = '1234567890123456700';
const unretweet =
  'https://api.x.com/graphql/generated/retweetButtonUnretweetMutation';
type Route = {
  request: () => unknown;
  abort: (code?: string) => Promise<void>;
  fallback: () => Promise<void>;
};
async function run(options: {
  url?: string;
  variables: Record<string, unknown>;
  action?: 'delete-post' | 'undo-repost';
}) {
  const action = options.action ?? 'undo-repost';
  const url = options.url ?? unretweet;
  let handler!: (route: Route) => Promise<void>;
  const routed = { abort: vi.fn(), fallback: vi.fn() };
  const send = (target: string, method: string, postData: string | null) =>
    handler({
      request: () => ({
        method: () => method,
        url: () => target,
        postData: () => postData,
      }),
      abort: routed.abort.mockResolvedValue(undefined),
      fallback: routed.fallback.mockResolvedValue(undefined),
    });
  const final = {
    click: () =>
      send(
        url,
        'POST',
        JSON.stringify({ variables: options.variables, queryId: 'generated' }),
      ),
  } as unknown as Locator;
  const control = { click: () => Promise.resolve() } as unknown as Locator;
  vi.spyOn(xSelectors, 'state').mockResolvedValue('present');
  vi.spyOn(xSelectors, 'check').mockResolvedValue(undefined);
  vi.spyOn(xSelectors, 'repostTarget').mockResolvedValue(original);
  vi.spyOn(xSelectors, 'repost').mockResolvedValue(control);
  vi.spyOn(xSelectors, 'undoRepost').mockResolvedValue(final);
  vi.spyOn(xSelectors, 'more').mockResolvedValue(control);
  vi.spyOn(xSelectors, 'deleteMenu').mockResolvedValue(control);
  vi.spyOn(xSelectors, 'confirm').mockResolvedValue(final);
  // The toast confirms; the answer names no post, so the toast decides.
  vi.spyOn(xSelectors, 'confirmationLocator').mockReturnValue({
    waitFor: () => Promise.resolve(),
  } as unknown as Locator);
  vi.spyOn(xSelectors, 'confirmation').mockResolvedValue(true);
  const response = {
    request: () => ({ method: () => 'POST' }),
    url: () => url,
    status: () => 200,
    json: () => Promise.resolve({ data: { unretweet: {} } }),
  } as unknown as Response;
  const matched: boolean[] = [];
  const page = {
    isClosed: () => false,
    url: () => `https://x.com/generated_person/status/${entry}`,
    waitForResponse: (predicate: (value: Response) => boolean) => {
      const match = predicate(response);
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
  return {
    driver,
    routed,
    send,
    matched,
    result: () => driver.delete(entry, action),
  };
}
test('X-UNDO-1 retweetButtonUnretweetMutation naming the original is the expected undo: bound, let through and answered', async () => {
  const r = await run({ variables: { tweetId: original } });
  expect(await r.result()).toMatchObject({ state: 'deleted' });
  expect(r.routed.fallback).toHaveBeenCalledOnce();
  expect(r.routed.abort).not.toHaveBeenCalled();
  expect(r.matched).toEqual([true]);
});
test("X-UNDO-1 retweetButtonUnretweetMutation naming the repost's own ID is aborted and says which ID it held", async () => {
  const r = await run({ variables: { tweetId: entry } });
  expect(await r.result()).toMatchObject({
    state: 'ambiguous',
    code: 'X_MUTATION_TARGET',
  });
  expect(r.routed.abort).toHaveBeenCalledOnce();
  expect(r.routed.fallback).not.toHaveBeenCalled();
  expect(r.driver.mutations?.()).toEqual([
    {
      outcome: 'aborted-target',
      operation: 'retweetbuttonunretweet',
      keyPaths: ['tweetId'],
      heldPlanned: true,
      heldOriginal: false,
    },
  ]);
  expect(JSON.stringify(r.driver.mutations?.())).not.toMatch(/\d{6}/);
});
test.each([
  ['both IDs', { tweetId: original, sourceTweetId: entry }, true, true],
  ['neither ID', { tweetId: 'generated' }, false, false],
] as const)(
  'X-UNDO-1 an unretweet naming %s is aborted with closed booleans',
  async (_name, variables, heldPlanned, heldOriginal) => {
    const r = await run({ variables });
    expect(await r.result()).toMatchObject({ code: 'X_MUTATION_TARGET' });
    expect(r.driver.mutations?.()).toEqual([
      expect.objectContaining({
        outcome: 'aborted-target',
        heldPlanned,
        heldOriginal,
      }),
    ]);
  },
);
test('X-UNDO-1 the armed deletion never accepts an unretweet name', async () => {
  const r = await run({
    variables: { tweetId: entry },
    action: 'delete-post',
  });
  expect(await r.result()).toMatchObject({ code: 'X_MUTATION_TARGET' });
  expect(r.driver.mutations?.()).toEqual([
    expect.objectContaining({
      outcome: 'aborted-unexpected',
      operation: 'retweetbuttonunretweet',
      heldPlanned: true,
      heldOriginal: true,
    }),
  ]);
});
test.each([
  'https://api.x.com/graphql/generated/useRetweetCountQuery',
  'https://api.x.com/graphql/generated/unretweetedTimelineQuery',
])('X-UNDO-1 a GET of %s stays untouched', async (url) => {
  const r = await run({ variables: {} });
  await r.send(url, 'GET', null);
  expect(r.routed.fallback).toHaveBeenCalledOnce();
  expect(r.routed.abort).not.toHaveBeenCalled();
});
test('X-UNDO-1 the expected operations in isolation', () => {
  expect(api.expectedOperation('deleteretweet', 'retweetbuttonunretweet')).toBe(
    true,
  );
  expect(api.expectedOperation('deleteretweet', 'deleteretweet')).toBe(true);
  expect(api.expectedOperation('deleteretweet', 'unrepost')).toBe(false);
  expect(api.expectedOperation('deletetweet', 'retweetbuttonunretweet')).toBe(
    false,
  );
  expect(api.expectedOperation('deletetweet', 'deletetweet')).toBe(true);
});
