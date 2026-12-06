import { afterEach, expect, test, vi } from 'vitest';
import type { Page } from 'playwright-core';
import * as order from './delete-order.ts';
import { canaryVerdict } from './delete-order.ts';
import { xSelectors } from './selectors.ts';
import { CliError } from '../../cli/errors.ts';

/**
 * X-NEIGHBOUR-1 (run 00cb5d0a): before the undo canary, owner() read a
 * neighbour reply's author link once after the settled state() read, while
 * X was still rendering the conversation, and the run stopped focal-count.
 * Generated handles and ids only.
 */
afterEach(() => {
  vi.restoreAllMocks();
});
const handle = 'generated_person';
const own = { state: 'present' as const, author: handle };
const unreadable = {
  state: 'unreadable' as const,
  reason: 'focal-count' as const,
};
const kept = (
  reads: { id: string; before: order.NeighbourBefore }[],
): ReturnType<typeof order.keptNeighbours> =>
  order.keptNeighbours(reads, handle);
test('X-NEIGHBOUR-1 an unreadable neighbour beside a readable own one is left out; the check goes on with one', () => {
  expect(
    kept([
      { id: 'x:1', before: unreadable },
      { id: 'x:2', before: own },
    ]),
  ).toEqual({ kept: [{ id: 'x:2', before: own }], stop: null });
});
test('X-NEIGHBOUR-1 both neighbours unreadable stop with the reason', () => {
  expect(
    kept([
      { id: 'x:1', before: unreadable },
      { id: 'x:2', before: { state: 'unreadable', reason: 'focal-time' } },
    ]),
  ).toEqual({ kept: [], stop: 'focal-time' });
});
test('X-NEIGHBOUR-1 an unreadable neighbour beside another author still stops: none is kept', () => {
  expect(
    kept([
      { id: 'x:1', before: unreadable },
      { id: 'x:2', before: { state: 'present', author: 'generated_other' } },
    ]).stop,
  ).toBe('focal-count');
});
test('X-NEIGHBOUR-1 without an unreadable neighbour the former rule holds, also when none is kept', () => {
  expect(
    kept([
      { id: 'x:1', before: { state: 'gone' } },
      { id: 'x:2', before: { state: 'present', author: 'generated_other' } },
    ]),
  ).toEqual({ kept: [], stop: null });
  expect(kept([])).toEqual({ kept: [], stop: null });
});
test('X-NEIGHBOUR-1 the after read is unchanged: a kept neighbour must still read present and own', () => {
  expect(
    canaryVerdict({
      handle,
      canary: { action: 'delete-post', state: 'gone' },
      neighboursBefore: [own],
      neighboursAfter: [{ state: 'gone' }],
    }),
  ).toBe('neighbour-gone');
});
// The settled author link: a generated page whose focal read fails until a
// given read, then returns one href.
function linkPage(failures: number, reason = 'focal-count') {
  let reads = 0;
  const waits: number[] = [];
  vi.spyOn(xSelectors, 'check').mockResolvedValue(undefined);
  const focalLink = vi.spyOn(xSelectors, 'focalLink').mockImplementation(() => {
    reads++;
    return reads <= failures
      ? Promise.reject(
          new CliError('PLATFORM_CHECK', undefined, undefined, reason),
        )
      : Promise.resolve(`/${handle}/status/1005`);
  });
  const page = {
    waitForTimeout: (ms: number) => {
      waits.push(ms);
      return Promise.resolve();
    },
  } as unknown as Page;
  return { page, waits, focalLink };
}
test('X-NEIGHBOUR-1 the author link is read again until two reads agree, after a conversation that was still rendering', async () => {
  const p = linkPage(2);
  await expect(
    xSelectors.settledFocalLink(p.page, '1005', 60_000, 100),
  ).resolves.toBe(`/${handle}/status/1005`);
  expect(p.focalLink).toHaveBeenCalledTimes(4);
  expect(p.waits).toEqual([100, 100, 100]);
});
test('X-NEIGHBOUR-1 a page that never shows its focal post stops with its reason at the bound', async () => {
  const p = linkPage(1_000, 'focal-time');
  vi.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValue(10_000);
  await expect(
    xSelectors.settledFocalLink(p.page, '1005', 5_000, 100),
  ).rejects.toMatchObject({ code: 'PLATFORM_CHECK', reason: 'focal-time' });
});
test('X-NEIGHBOUR-1 a sign-in marker stops the settled read at once', async () => {
  const p = linkPage(0);
  vi.spyOn(xSelectors, 'check').mockRejectedValue(
    new CliError('PLATFORM_CHECK', undefined, undefined, 'marker-login'),
  );
  await expect(
    xSelectors.settledFocalLink(p.page, '1005', 60_000, 100),
  ).rejects.toMatchObject({ reason: 'marker-login' });
  expect(p.focalLink).not.toHaveBeenCalled();
});
