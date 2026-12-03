import { afterEach, expect, test, vi } from 'vitest';
import type { Locator, Page } from 'playwright-core';
import { xSelectors } from './selectors.ts';
import { CliError } from '../../cli/errors.ts';
import { focalDiagnosticLine } from './markup.ts';

/**
 * X-SETTLE-1 (runs 6c013655, 0e7e3f3e): on a new-markup status page the
 * focal decision was taken on the first ready read while X was still
 * rebuilding the thread. A generated page whose number of articles linking
 * the ID changes per frame; a frame lasts until the next settle wait. The
 * clock moves only with the waits.
 */
afterEach(() => {
  vi.restoreAllMocks();
});
function page(frames: number[]) {
  let frame = 0,
    clock = 0;
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  const matches = () => frames[Math.min(frame, frames.length - 1)]!;
  const node = (selector: string): unknown => ({
    count: () =>
      Promise.resolve(
        selector.includes('data-testid="tweet"') && !selector.includes(':not')
          ? 0
          : selector.startsWith('article:not') || selector.startsWith('a[href')
            ? matches()
            : selector === 'article'
              ? 0
              : matches() + 2,
      ),
    filter: () => node(selector),
    locator: (inner: string) => node(inner),
    or: () => node(selector),
  });
  const waits: number[] = [];
  const target = {
    url: () => 'https://x.com/generated_person/status/1001',
    locator: (selector: string) => node(selector),
    getByTestId: () => node('none'),
    getByText: () => ({ count: () => Promise.resolve(0) }),
    waitForTimeout: (ms: number) => {
      waits.push(ms);
      clock += ms;
      frame++;
      return Promise.resolve();
    },
  } as unknown as Page;
  vi.spyOn(xSelectors, 'rendered').mockResolvedValue(undefined);
  vi.spyOn(xSelectors, 'check').mockResolvedValue(undefined);
  // The decision as focal() takes it: exactly one article linking the ID.
  vi.spyOn(xSelectors, 'focalFor').mockImplementation(() =>
    matches() === 1
      ? Promise.resolve({} as Locator)
      : Promise.reject(
          new CliError('PLATFORM_CHECK', undefined, undefined, 'focal-count'),
        ),
  );
  return { target, waits };
}
test.each([
  ['2 then 1 then 1', [2, 1, 1]],
  ['0 then 1 then 1', [0, 1, 1]],
])(
  'X-SETTLE-1 a thread still rebuilding (%s) settles present',
  async (_name, frames) => {
    const p = page(frames);
    await expect(xSelectors.state(p.target, '1001', 60_000)).resolves.toBe(
      'present',
    );
    expect(p.waits).toEqual([1500, 1500]);
  },
);
test('X-SETTLE-1 REV1 an injected settle step replaces the 1.5 s default', async () => {
  const p = page([2, 1, 1]);
  await expect(
    xSelectors.state(p.target, '1001', 60_000, 'post', 100),
  ).resolves.toBe('present');
  expect(p.waits).toEqual([100, 100]);
});
test('X-SETTLE-1 a stable page decides after two reads', async () => {
  const p = page([1]);
  await expect(xSelectors.state(p.target, '1001', 60_000)).resolves.toBe(
    'present',
  );
  expect(p.waits).toEqual([1500]);
});
test('X-SETTLE-1 two matching articles until the render bound stop focal-count with counts only', async () => {
  const p = page([2]);
  const error = (await xSelectors
    .state(p.target, '1001', 60_000)
    .catch((value: unknown) => value)) as CliError;
  expect(error).toMatchObject({
    code: 'PLATFORM_CHECK',
    reason: 'focal-count',
  });
  expect(error.focalDiagnostic).toEqual({
    // Reads at 0, 1.5 s, ... 60 s: the last at the render bound.
    reads: 41,
    ms: 60_000,
    articles: 4,
    tweetArticles: 0,
    newMatches: 2,
    newIdLinks: 2,
    nested: 0,
    changed: false,
  });
  expect(focalDiagnosticLine(error.focalDiagnostic!)).toBe(
    'Focal detail: reads=41 ms=60000 articles=4 tweetArticles=0 newMatches=2 newIdLinks=2 nested=0 changed=false\n',
  );
});
test('X-SETTLE-1 a page that keeps changing reports changed counts', async () => {
  const p = page([
    2, 0, 2, 0, 2, 0, 2, 0, 2, 0, 2, 0, 2, 0, 2, 0, 2, 0, 2, 0, 2, 0, 2, 0, 2,
    0, 2, 0, 2, 0, 2, 0, 2, 0, 2, 0, 2, 0, 2, 0,
  ]);
  const error = (await xSelectors
    .state(p.target, '1001', 60_000)
    .catch((value: unknown) => value)) as CliError;
  expect(error.reason).toBe('focal-count');
  expect(error.focalDiagnostic?.changed).toBe(true);
});
test('X-SETTLE-1 a sign-in marker during the settle reads stops at once', async () => {
  const p = page([2, 1, 1]);
  vi.spyOn(xSelectors, 'check')
    .mockResolvedValueOnce(undefined)
    .mockRejectedValue(
      new CliError('PLATFORM_CHECK', undefined, undefined, 'marker-login'),
    );
  await expect(
    xSelectors.state(p.target, '1001', 60_000),
  ).rejects.toMatchObject({
    reason: 'marker-login',
  });
  expect(p.waits.length).toBeLessThanOrEqual(1);
});
