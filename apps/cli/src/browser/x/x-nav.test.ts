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
import { urlClass } from './markup.ts';
import { CliError } from '../../cli/errors.ts';

/**
 * X-NAV-1 (run 39ec314c on e10ffbd): entry 14's deletion was answered 200
 * within seconds, but the page had moved after the click, so the attempt
 * went ambiguous RESPONSE_UNKNOWN. Generated pages on the production origins.
 */
afterEach(() => {
  vi.restoreAllMocks();
});
const planned = '1234567890123456789';
const other = '1234567890123456780';
const start = `https://x.com/generated_person/status/${planned}`;
const deleted = (restId: string) => ({
  data: {
    delete_tweet: {
      tweet_results: { id: 'VHdlZXQ6generated', rest_id: restId },
    },
  },
});
async function run(options: {
  body: unknown;
  movesTo?: string;
  closes?: boolean;
  marker?: string;
  toast?: boolean;
}) {
  let handler!: (route: unknown) => Promise<void>;
  let url = start;
  let closed = false;
  const deletion = 'https://api.x.com/graphql/generated/deleteTweetMutation';
  const final = {
    click: async () => {
      await handler({
        request: () => ({
          method: () => 'POST',
          url: () => deletion,
          postData: () =>
            JSON.stringify({ variables: { tweetId: planned }, queryId: 'g' }),
        }),
        abort: () => Promise.resolve(),
        fallback: () => Promise.resolve(),
      });
      // X moves the page (or the window closes) after the click.
      if (options.movesTo) url = options.movesTo;
      if (options.closes) closed = true;
    },
  } as unknown as Locator;
  const control = { click: () => Promise.resolve() } as unknown as Locator;
  vi.spyOn(xSelectors, 'state').mockResolvedValue('present');
  vi.spyOn(xSelectors, 'more').mockResolvedValue(control);
  vi.spyOn(xSelectors, 'deleteMenu').mockResolvedValue(control);
  vi.spyOn(xSelectors, 'confirm').mockResolvedValue(final);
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
  const toastWaits: number[] = [];
  vi.spyOn(xSelectors, 'confirmationLocator').mockReturnValue({
    waitFor: ({ timeout }: { timeout: number }) => {
      toastWaits.push(timeout);
      return options.toast
        ? Promise.resolve()
        : Promise.reject(new Error('Generated timeout'));
    },
  } as unknown as Locator);
  vi.spyOn(xSelectors, 'confirmation').mockResolvedValue(
    Boolean(options.toast),
  );
  const response = {
    request: () => ({ method: () => 'POST' }),
    url: () => deletion,
    status: () => 200,
    json: () => Promise.resolve(options.body),
  } as unknown as Response;
  const page = {
    isClosed: () => closed,
    url: () => url,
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
  const result = await driver.delete(planned, 'delete-post');
  return { result, driver, check, toastWaits };
}
const parent = `https://x.com/generated_other/status/${other}`;
test('X-NAV-1 a confirming answer after the page moved settles deleted and reads the markers on the new page', async () => {
  const r = await run({ body: deleted(planned), movesTo: parent });
  expect(r.result).toMatchObject({ state: 'deleted', code: null });
  expect(r.check).toHaveBeenCalled();
  expect(r.driver.confirmations?.()).toEqual([
    expect.objectContaining({
      confirmedBy: 'answer',
      url: 'status-other-id',
      moved: true,
    }),
  ]);
  expect(JSON.stringify(r.driver.confirmations?.())).not.toMatch(
    /\d{6}|generated_other/,
  );
});
test.each([
  ['another post', deleted(other)],
  ['no post', deleted('VHdlZXQ6only')],
])(
  'X-NAV-1 an answer naming %s after the page moved stays ambiguous RESPONSE_UNKNOWN without a toast wait',
  async (_name, body) => {
    const r = await run({ body, movesTo: parent, toast: true });
    expect(r.result).toMatchObject({
      state: 'ambiguous',
      code: 'RESPONSE_UNKNOWN',
    });
    expect(r.toastWaits).toEqual([]);
  },
);
test('X-NAV-1 an answer with errors after the page moved stays RESPONSE_UNKNOWN', async () => {
  const r = await run({
    body: { ...deleted(planned), errors: [{ message: 'x' }] },
    movesTo: parent,
  });
  expect(r.result).toMatchObject({ code: 'RESPONSE_UNKNOWN' });
});
test('X-NAV-1 a confirming answer after the page moved with a limit marker on the new page ends ambiguous PLATFORM_CHECK', async () => {
  const r = await run({
    body: deleted(planned),
    movesTo: 'https://x.com/home',
    marker: 'marker-rate-limit',
  });
  expect(r.result).toMatchObject({
    state: 'ambiguous',
    code: 'PLATFORM_CHECK',
    stop: { reason: 'marker-rate-limit' },
  });
});
test('X-NAV-1 a closed page stays RESPONSE_UNKNOWN, unchanged', async () => {
  const r = await run({ body: deleted(planned), closes: true });
  expect(r.result).toMatchObject({
    state: 'ambiguous',
    code: 'RESPONSE_UNKNOWN',
  });
  expect(r.check).not.toHaveBeenCalled();
});
test('X-NAV-1 a page that stays records url same', async () => {
  const r = await run({ body: deleted(planned) });
  expect(r.driver.confirmations?.()[0]).toMatchObject({
    url: 'same',
    moved: false,
  });
});
test('X-NAV-1 the URL classes', () => {
  const ids = [planned];
  expect(urlClass(start, start, ids, 'generated_person')).toBe('same');
  expect(
    urlClass(`https://x.com/i/web/status/${planned}`, start, ids, null),
  ).toBe('status-same-id');
  expect(urlClass(parent, start, ids, null)).toBe('status-other-id');
  expect(urlClass('https://x.com/home', start, ids, null)).toBe('home');
  expect(
    urlClass('https://x.com/Generated_Person', start, ids, 'generated_person'),
  ).toBe('own-profile');
  expect(
    urlClass('https://x.com/explore', start, ids, 'generated_person'),
  ).toBe('other');
  expect(urlClass('https://evil.example/home', start, ids, null)).toBe('other');
  expect(urlClass('not a url', start, ids, null)).toBe('other');
});
