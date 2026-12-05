import { afterEach, expect, test, vi } from 'vitest';
import type { Locator, Page } from 'playwright-core';
import { xSelectors } from './selectors.ts';
import { repostFrom, singleRepostControl } from './markup.ts';

/**
 * X-REPOST-1 (run 6c0edf6e, X-READ-8): the third repost undo stopped
 * focal-count before any click. The engagement row wraps the pressable
 * repost button (aria-pressed "true") in a role=button element without
 * aria-pressed whose name comes from that button, so both matched
 * REPOST_CONTROL. A generated candidate model, no real markup.
 */
afterEach(() => {
  vi.restoreAllMocks();
});
type Candidate = { pressed: string | null; wraps: boolean };
function postWith(candidates: Candidate[]) {
  const element = (candidate: Candidate, index: number) => ({
    index,
    count: () => Promise.resolve(1),
    isVisible: () => Promise.resolve(true),
    getAttribute: () => Promise.resolve(candidate.pressed),
    getByRole: () => ({
      and: () => ({ count: () => Promise.resolve(candidate.wraps ? 1 : 0) }),
    }),
    locator: () => ({}),
  });
  return {
    getByTestId: () => ({
      count: () => Promise.resolve(0),
      or: () => ({ first: () => ({ waitFor: () => Promise.resolve() }) }),
    }),
    getByRole: () => ({
      count: () => Promise.resolve(candidates.length),
      nth: (index: number) => element(candidates[index]!, index),
    }),
  } as unknown as Locator;
}
const wrapper: Candidate = { pressed: null, wraps: true };
const pressedButton: Candidate = { pressed: 'true', wraps: false };
// New markup: no tweet-testid article.
const page = {
  locator: () => ({ count: () => Promise.resolve(0) }),
} as unknown as Page;
function repostOn(candidates: Candidate[]) {
  vi.spyOn(xSelectors, 'check').mockResolvedValue(undefined);
  vi.spyOn(xSelectors, 'focalFor').mockResolvedValue(postWith(candidates));
  return xSelectors.repost(page, '1234567890123456789');
}
test('X-REPOST-1 a wrapper around the pressed repost button counts once and the undo proceeds on the button', async () => {
  const control = (await repostOn([wrapper, pressedButton])) as unknown as {
    index: number;
  };
  expect(control.index).toBe(1);
  expect(
    await xSelectors
      .repostControl(postWith([wrapper, pressedButton]), 'focal-count')
      .then((value) => (value as unknown as { index: number }).index),
  ).toBe(1);
});
test.each([
  ['two separate pressed buttons', [pressedButton, pressedButton]],
  ['a wrapper only, no aria-pressed', [{ pressed: null, wraps: false }]],
  [
    'a pressed wrapper around a pressed button',
    [{ pressed: 'true', wraps: true }, pressedButton],
  ],
  [
    'an unrelated candidate without aria-pressed beside the button',
    [{ pressed: null, wraps: false }, pressedButton],
  ],
  ['no candidate', []],
] as const)(
  'X-REPOST-1 %s still stops focal-count',
  async (_name, candidates) => {
    await expect(
      xSelectors.repostControl(postWith([...candidates]), 'focal-count'),
    ).rejects.toMatchObject({ code: 'PLATFORM_CHECK', reason: 'focal-count' });
    await expect(repostOn([...candidates])).rejects.toMatchObject({
      code: 'PLATFORM_CHECK',
      reason: 'count',
    });
  },
);
test('X-REPOST-1 the measured shape of the two undos that passed is unchanged: one pressed button', async () => {
  const control = (await repostOn([pressedButton])) as unknown as {
    index: number;
  };
  expect(control.index).toBe(0);
});
test('X-REPOST-1 a wrapper around a button that is not pressed stops before any click', async () => {
  await expect(
    repostOn([wrapper, { pressed: 'false', wraps: false }]),
  ).rejects.toMatchObject({ reason: 'count' });
});
test('X-REPOST-1 the rule alone', () => {
  const rule = (candidates: Candidate[]) =>
    singleRepostControl(
      candidates.map((c) => ({ pressed: c.pressed, wrapsPressed: c.wraps })),
    );
  expect(rule([wrapper, pressedButton])).toBe(1);
  expect(rule([pressedButton, wrapper])).toBe(0);
  expect(rule([pressedButton])).toBe(0);
  expect(rule([pressedButton, pressedButton])).toBeNull();
  expect(rule([{ pressed: null, wraps: false }])).toBeNull();
  expect(rule([])).toBeNull();
});
test('X-REPOST-1 the canary check reads a labelled wrapper once', () => {
  const read = (controls: Parameters<typeof repostFrom>[0]['controls']) =>
    repostFrom({ unretweet: 0, retweet: 0, controls });
  expect(
    read([
      { label: '12 Reposts. Repostet', pressed: null, wrapsPressed: true },
      { label: '12 Reposts. Repostet', pressed: 'false' },
    ]),
  ).toBe('off');
  // Without the wrapper fact the two still read unknown, as before.
  expect(
    read([
      { label: '12 Reposts. Repostet', pressed: null },
      { label: '12 Reposts. Repostet', pressed: 'false' },
    ]),
  ).toBe('unknown');
});
