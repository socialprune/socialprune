import { EventEmitter } from 'node:events';
import { expect, test, vi } from 'vitest';
import type { BrowserContext, Page, Locator, Response } from 'playwright-core';
import { pageDriver, X_PRODUCTION_TIMEOUTS } from './driver.ts';
// The generated contexts have no CDP; the window and tab inventory is proven
// in the browser suites. Here the run's pages come from context.newPage.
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

test.each([
  'missing-confirmation',
  'page-check',
  'invalid-json',
  'http-error',
] as const)(
  'D2 after final click %s retains ambiguity instead of permitting another send',
  async (mode) => {
    const finalClick = vi.fn(() => Promise.resolve());
    const control = { click: () => Promise.resolve() } as unknown as Locator;
    const final = { click: finalClick } as unknown as Locator;
    const spies = [
      vi.spyOn(xSelectors, 'state').mockResolvedValue('present'),
      vi.spyOn(xSelectors, 'more').mockResolvedValue(control),
      vi.spyOn(xSelectors, 'deleteMenu').mockResolvedValue(control),
      vi.spyOn(xSelectors, 'confirm').mockResolvedValue(final),
      // X-UMBAU-1: the driver now waits through the selector's locator.
      vi.spyOn(xSelectors, 'confirmationLocator').mockReturnValue({
        waitFor: () => Promise.resolve(),
      } as unknown as Locator),
      vi.spyOn(xSelectors, 'confirmation').mockImplementation(() => {
        if (mode === 'page-check')
          throw new CliError(
            'PLATFORM_CHECK',
            undefined,
            undefined,
            'marker-rate-limit',
          );
        return Promise.resolve(false);
      }),
    ];
    const response = {
      request: () => ({ method: () => 'POST' }),
      url: () => 'http://127.0.0.1/i/api/graphql/generated/DeleteTweet',
      status: () => (mode === 'http-error' ? 500 : 200),
      json: () =>
        mode === 'invalid-json'
          ? Promise.reject(new SyntaxError('Generated private body'))
          : Promise.resolve({ data: {} }),
    } as unknown as Response;
    const page = {
      isClosed: () => false,
      url: () => 'http://127.0.0.1/i/web/status/1001',
      waitForResponse: () => Promise.resolve(response),
      getByTestId: () => ({ waitFor: () => Promise.resolve() }),
    } as unknown as Page;
    const context = Object.assign(new EventEmitter(), {
      pages: () => [page],
      newPage: () => Promise.resolve(page),
      route: () => Promise.resolve(),
      routeWebSocket: () => Promise.resolve(),
    }) as unknown as BrowserContext;
    try {
      const driver = await pageDriver({
        context,
        origin: 'http://127.0.0.1',
        allowedOrigins: ['http://127.0.0.1'],
        responseTimeoutMs: 10,
        record: () => Promise.resolve(),
      });
      const result = await driver.delete('1001', 'delete-post');
      expect(finalClick).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({
        state: 'ambiguous',
        code:
          mode === 'page-check'
            ? 'PLATFORM_CHECK'
            : mode === 'invalid-json'
              ? 'INVALID_RESPONSE'
              : mode === 'http-error'
                ? 'PLATFORM_RESPONSE'
                : 'CONFIRMATION_MISSING',
      });
      expect(JSON.stringify(result)).not.toContain('Generated private body');
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  },
);

test.each([
  ['the planned post', '1001', 'fallback'],
  ['another post', '1002', 'abort'],
  ['no tweet_id', null, 'abort'],
] as const)(
  'X-UMBAU-1 REV2 the DeleteTweet request naming %s',
  async (_name, target, expected) => {
    const control = { click: () => Promise.resolve() } as unknown as Locator;
    let handler!: (route: unknown) => Promise<void>;
    const routed = { abort: vi.fn(), fallback: vi.fn() };
    const request = {
      method: () => 'POST',
      url: () => 'http://127.0.0.1/i/api/graphql/generated/DeleteTweet',
      postData: () =>
        JSON.stringify({
          variables: target ? { tweet_id: target } : {},
          queryId: 'generated',
        }),
    };
    const final = {
      // The page sends its request when the final control is clicked.
      click: async () => {
        await handler({
          request: () => request,
          abort: routed.abort.mockResolvedValue(undefined),
          fallback: routed.fallback.mockResolvedValue(undefined),
        });
      },
    } as unknown as Locator;
    const spies = [
      vi.spyOn(xSelectors, 'state').mockResolvedValue('present'),
      vi.spyOn(xSelectors, 'more').mockResolvedValue(control),
      vi.spyOn(xSelectors, 'deleteMenu').mockResolvedValue(control),
      vi.spyOn(xSelectors, 'confirm').mockResolvedValue(final),
      vi.spyOn(xSelectors, 'confirmationLocator').mockReturnValue({
        waitFor: () => Promise.resolve(),
      } as unknown as Locator),
      vi.spyOn(xSelectors, 'confirmation').mockResolvedValue(true),
    ];
    const response = {
      request: () => ({ method: () => 'POST' }),
      url: () => request.url(),
      status: () => 200,
      json: () => Promise.resolve({ data: {} }),
    } as unknown as Response;
    const page = {
      isClosed: () => false,
      url: () => 'http://127.0.0.1/i/web/status/1001',
      waitForResponse: () =>
        expected === 'abort'
          ? new Promise(() => undefined)
          : Promise.resolve(response),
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
    try {
      const driver = await pageDriver({
        context,
        origin: 'http://127.0.0.1',
        allowedOrigins: ['http://127.0.0.1'],
        responseTimeoutMs: 1000,
        record: () => Promise.resolve(),
      });
      const result = await driver.delete('1001', 'delete-post');
      if (expected === 'abort') {
        expect(routed.abort).toHaveBeenCalledOnce();
        expect(routed.fallback).not.toHaveBeenCalled();
        expect(result).toMatchObject({
          state: 'ambiguous',
          code: 'X_MUTATION_TARGET',
        });
      } else {
        expect(routed.fallback).toHaveBeenCalledOnce();
        expect(result).toMatchObject({ state: 'deleted' });
      }
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  },
);
test.each([
  ['the original post', '7001', 'fallback'],
  ['the repost ID itself', '1004', 'abort'],
] as const)(
  'X-UMBAU-1 REV3 an undo whose DeleteRetweet names %s',
  async (_name, source, expected) => {
    const control = { click: () => Promise.resolve() } as unknown as Locator;
    let handler!: (route: unknown) => Promise<void>;
    const routed = { abort: vi.fn(), fallback: vi.fn() };
    const request = {
      method: () => 'POST',
      url: () => 'http://127.0.0.1/i/api/graphql/generated/DeleteRetweet',
      postData: () =>
        JSON.stringify({
          variables: { source_tweet_id: source },
          queryId: 'generated',
        }),
    };
    const final = {
      click: async () => {
        await handler({
          request: () => request,
          abort: routed.abort.mockResolvedValue(undefined),
          fallback: routed.fallback.mockResolvedValue(undefined),
        });
      },
    } as unknown as Locator;
    const state = vi.spyOn(xSelectors, 'state').mockResolvedValue('present');
    const spies = [
      state,
      // The measured repost page: the focal article links the original 7001.
      vi.spyOn(xSelectors, 'repostTarget').mockResolvedValue('7001'),
      vi.spyOn(xSelectors, 'repost').mockResolvedValue(control),
      vi.spyOn(xSelectors, 'undoRepost').mockResolvedValue(final),
      vi.spyOn(xSelectors, 'confirmationLocator').mockReturnValue({
        waitFor: () => Promise.resolve(),
      } as unknown as Locator),
      vi.spyOn(xSelectors, 'confirmation').mockResolvedValue(true),
    ];
    const response = {
      request: () => ({ method: () => 'POST' }),
      url: () => request.url(),
      status: () => 200,
      json: () => Promise.resolve({ data: {} }),
    } as unknown as Response;
    const page = {
      isClosed: () => false,
      url: () => 'http://127.0.0.1/generated_person/status/1004',
      waitForResponse: () =>
        expected === 'abort'
          ? new Promise(() => undefined)
          : Promise.resolve(response),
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
    try {
      const driver = await pageDriver({
        context,
        origin: 'http://127.0.0.1',
        allowedOrigins: ['http://127.0.0.1'],
        responseTimeoutMs: 1000,
        record: () => Promise.resolve(),
      });
      const result = await driver.delete('1004', 'undo-repost');
      expect(state.mock.calls[0]?.[3]).toBe('repost');
      if (expected === 'abort') {
        expect(routed.abort).toHaveBeenCalledOnce();
        expect(result).toMatchObject({
          state: 'ambiguous',
          code: 'X_MUTATION_TARGET',
        });
      } else {
        expect(routed.fallback).toHaveBeenCalledOnce();
        expect(result).toMatchObject({ state: 'deleted' });
      }
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  },
);
test('X-UMBAU-1 REV3b a status page waits the status render bound, the answer wait keeps the response bound', async () => {
  expect(X_PRODUCTION_TIMEOUTS).toEqual({
    responseTimeoutMs: 30_000,
    statusRenderMs: 60_000,
  });
  const state = vi.spyOn(xSelectors, 'state').mockResolvedValue('present');
  const control = { click: () => Promise.resolve() } as unknown as Locator;
  const spies = [
    state,
    vi.spyOn(xSelectors, 'more').mockResolvedValue(control),
    vi.spyOn(xSelectors, 'deleteMenu').mockResolvedValue(control),
    vi.spyOn(xSelectors, 'confirm').mockResolvedValue(control),
    vi.spyOn(xSelectors, 'confirmationLocator').mockReturnValue({
      waitFor: () => Promise.resolve(),
    } as unknown as Locator),
    vi.spyOn(xSelectors, 'confirmation').mockResolvedValue(true),
  ];
  const answerWaits: number[] = [];
  const page = {
    isClosed: () => false,
    url: () => 'http://127.0.0.1/i/web/status/1001',
    goto: () => Promise.resolve(),
    waitForResponse: (_match: unknown, options: { timeout: number }) => {
      answerWaits.push(options.timeout);
      return Promise.resolve(null);
    },
  } as unknown as Page;
  const context = Object.assign(new EventEmitter(), {
    pages: () => [page],
    newPage: () => Promise.resolve(page),
    route: () => Promise.resolve(),
    routeWebSocket: () => Promise.resolve(),
  }) as unknown as BrowserContext;
  try {
    const driver = await pageDriver({
      context,
      origin: 'http://127.0.0.1',
      allowedOrigins: ['http://127.0.0.1'],
      ...X_PRODUCTION_TIMEOUTS,
      record: () => Promise.resolve(),
    });
    await driver.inspect('1001');
    expect(state.mock.calls[0]?.[2]).toBe(60_000);
    // X-SETTLE-1 REV1: production keeps the 1.5 s settle default.
    expect(state.mock.calls[0]?.[4]).toBeUndefined();
    await driver.delete('1001', 'delete-post');
    expect(answerWaits).toEqual([30_000]);
    // Fakes without the option keep their short bound.
    state.mockClear();
    const fake = await pageDriver({
      context,
      origin: 'http://127.0.0.1',
      allowedOrigins: ['http://127.0.0.1'],
      responseTimeoutMs: 1000,
      record: () => Promise.resolve(),
    });
    await fake.inspect('1001');
    expect(state.mock.calls[0]?.[2]).toBe(1000);
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
});
async function minimizedDriver(states: string[], stateError?: CliError) {
  const reads: string[] = [];
  const notices: string[] = [];
  const sleeps: number[] = [];
  const state = stateError
    ? vi.spyOn(xSelectors, 'state').mockRejectedValue(stateError)
    : vi.spyOn(xSelectors, 'state').mockResolvedValue('present');
  const page = {
    isClosed: () => false,
    url: () => 'http://127.0.0.1/i/web/status/1001',
    goto: () => Promise.resolve(),
    locator: () => ({ count: () => Promise.resolve(1) }),
  } as unknown as Page;
  const context = Object.assign(new EventEmitter(), {
    pages: () => [page],
    newPage: () => Promise.resolve(page),
    route: () => Promise.resolve(),
    routeWebSocket: () => Promise.resolve(),
  }) as unknown as BrowserContext;
  const driver = await pageDriver({
    context,
    origin: 'http://127.0.0.1',
    allowedOrigins: ['http://127.0.0.1'],
    responseTimeoutMs: 1000,
    record: () => Promise.resolve(),
    windowState: () => {
      const next = states.length > 1 ? states.shift()! : states[0]!;
      reads.push(next);
      return Promise.resolve(next);
    },
    minimizedPollMs: 15_000,
    minimizedLimitMs: 30 * 60_000,
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    onNotice: (text) => notices.push(text),
    lang: 'de',
  });
  return { driver, reads, notices, sleeps, state };
}
test('X-MINIMIZED-1 a minimized window before a status read waits in 15 s steps and goes on', async () => {
  const m = await minimizedDriver(['minimized', 'minimized', 'normal']);
  try {
    expect(await m.driver.inspect('1001')).toBe('present');
    expect(m.sleeps).toEqual([15_000, 15_000]);
    expect(m.notices).toEqual([
      'Das X-Fenster ist minimiert. Der Lauf wartet, bis es wieder offen ist.\n',
    ]);
    expect(m.state).toHaveBeenCalledOnce();
  } finally {
    m.state.mockRestore();
  }
});
test('X-MINIMIZED-1 a window minimized for 30 minutes stops with window-minimized and reads no post', async () => {
  const m = await minimizedDriver(['minimized']);
  try {
    await expect(m.driver.inspect('1001')).rejects.toMatchObject({
      code: 'PLATFORM_CHECK',
      reason: 'window-minimized',
    });
    expect(m.sleeps).toHaveLength(120);
    expect(m.state).not.toHaveBeenCalled();
  } finally {
    m.state.mockRestore();
  }
});
test('X-MINIMIZED-1 a render timeout while minimized reports window-minimized', async () => {
  const timeout = new CliError(
    'PLATFORM_CHECK',
    undefined,
    undefined,
    'render-timeout',
  );
  // Normal at the start of the read, minimized when the wait runs out.
  const m = await minimizedDriver(['normal', 'minimized'], timeout);
  try {
    await expect(m.driver.inspect('1001')).rejects.toMatchObject({
      reason: 'window-minimized',
    });
  } finally {
    m.state.mockRestore();
  }
});
test('X-MINIMIZED-1 a normal window changes nothing: no wait, the former recovery still reports focal-count', async () => {
  const timeout = new CliError(
    'PLATFORM_CHECK',
    undefined,
    undefined,
    'render-timeout',
  );
  const m = await minimizedDriver(['normal'], timeout);
  try {
    await expect(m.driver.inspect('1001')).rejects.toMatchObject({
      reason: 'focal-count',
    });
    expect(m.sleeps).toEqual([]);
    expect(m.notices).toEqual([]);
  } finally {
    m.state.mockRestore();
  }
});
/**
 * REV1: a generated clock that only the injected sleep advances. The answer
 * waiter times out once the clock passes its bound after it was armed, as
 * Playwright's waitForResponse does in real time.
 */
async function finalClickDriver(states: string[]) {
  let clock = 0;
  const clicks: number[] = [];
  const control = { click: () => Promise.resolve() } as unknown as Locator;
  const final = {
    count: () => Promise.resolve(1),
    isVisible: () => Promise.resolve(true),
    click: () => {
      clicks.push(clock);
      return Promise.resolve();
    },
  } as unknown as Locator;
  const spies = [
    vi.spyOn(xSelectors, 'state').mockResolvedValue('present'),
    vi.spyOn(xSelectors, 'more').mockResolvedValue(control),
    vi.spyOn(xSelectors, 'deleteMenu').mockResolvedValue(control),
    vi.spyOn(xSelectors, 'confirm').mockResolvedValue(final),
    vi.spyOn(xSelectors, 'confirmationLocator').mockReturnValue({
      waitFor: () => Promise.resolve(),
    } as unknown as Locator),
    vi.spyOn(xSelectors, 'confirmation').mockResolvedValue(true),
  ];
  const response = {
    request: () => ({ method: () => 'POST' }),
    url: () => 'http://127.0.0.1/i/api/graphql/generated/DeleteTweet',
    status: () => 200,
    json: () => Promise.resolve({ data: {} }),
  } as unknown as Response;
  const page = {
    isClosed: () => false,
    url: () => 'http://127.0.0.1/i/web/status/1001',
    waitForResponse: (_match: unknown, options: { timeout: number }) => {
      const armed = clock;
      // Answers once the final control is clicked, unless the bound passed.
      return new Promise((resolve) => {
        const poll = () => {
          if (clock - armed > options.timeout) resolve(null);
          else if (clicks.length) resolve(response);
          else setTimeout(poll, 1);
        };
        poll();
      });
    },
  } as unknown as Page;
  const context = Object.assign(new EventEmitter(), {
    pages: () => [page],
    newPage: () => Promise.resolve(page),
    route: () => Promise.resolve(),
    routeWebSocket: () => Promise.resolve(),
  }) as unknown as BrowserContext;
  const waited: number[] = [];
  const driver = await pageDriver({
    context,
    origin: 'http://127.0.0.1',
    allowedOrigins: ['http://127.0.0.1'],
    responseTimeoutMs: 30_000,
    record: () => Promise.resolve(),
    windowState: () =>
      Promise.resolve(states.length > 1 ? states.shift()! : states[0]!),
    minimizedPollMs: 15_000,
    minimizedLimitMs: 30 * 60_000,
    sleep: (ms) => {
      clock += ms;
      return new Promise((resolve) => setTimeout(resolve, 2));
    },
    onMinimizedWait: (ms) => waited.push(ms),
  });
  return {
    driver,
    clicks,
    waited,
    restore: () => spies.forEach((s) => s.mockRestore()),
  };
}
test('X-MINIMIZED-1 REV1 a minimized wait longer than the response bound before the final click still ends deleted with one request', async () => {
  // Three 15 s steps (45 s) exceed the 30 s answer bound.
  const m = await finalClickDriver([
    'minimized',
    'minimized',
    'minimized',
    'normal',
  ]);
  try {
    expect(await m.driver.delete('1001', 'delete-post')).toMatchObject({
      state: 'deleted',
    });
    expect(m.clicks).toHaveLength(1);
    expect(m.waited).toEqual([15_000, 15_000, 15_000]);
  } finally {
    m.restore();
  }
});
test('X-MINIMIZED-1 REV1 a window minimized for the whole limit before the final click sends nothing and stops window-minimized', async () => {
  const m = await finalClickDriver(['minimized']);
  try {
    await expect(m.driver.delete('1001', 'delete-post')).rejects.toMatchObject({
      code: 'PLATFORM_CHECK',
      reason: 'window-minimized',
    });
    expect(m.clicks).toEqual([]);
  } finally {
    m.restore();
  }
});
test('D2 an original-only repost timestamp fails closed with focal-count before any click', async () => {
  const state = vi
    .spyOn(xSelectors, 'state')
    .mockRejectedValue(
      new CliError('PLATFORM_CHECK', undefined, undefined, 'render-timeout'),
    );
  const page = {
    isClosed: () => false,
    url: () => 'http://127.0.0.1/i/web/status/1004',
    goto: () => Promise.resolve(),
    locator: () => ({ count: () => Promise.resolve(1) }),
  } as unknown as Page;
  const context = Object.assign(new EventEmitter(), {
    pages: () => [page],
    newPage: () => Promise.resolve(page),
    route: () => Promise.resolve(),
    routeWebSocket: () => Promise.resolve(),
  }) as unknown as BrowserContext;
  try {
    const driver = await pageDriver({
      context,
      origin: 'http://127.0.0.1',
      allowedOrigins: ['http://127.0.0.1'],
      responseTimeoutMs: 10,
      record: () => Promise.resolve(),
    });
    await expect(driver.inspect('1004')).rejects.toMatchObject({
      code: 'PLATFORM_CHECK',
      reason: 'focal-count',
    });
  } finally {
    state.mockRestore();
  }
});
