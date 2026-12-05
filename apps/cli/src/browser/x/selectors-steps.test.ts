import { afterEach, expect, test, vi } from 'vitest';
import type { Locator, Page } from 'playwright-core';
import { xSelectors } from './selectors.ts';
import { CliError } from '../../cli/errors.ts';

/**
 * X-STEPS-1 (run 253680c6): real X renders the menu and the confirm dialog
 * after the click before them, and the run stopped count 3.3 s after the
 * attempt began without a DeleteTweet request. A generated control model:
 * `late` controls appear only once a step waits for its candidate, the way a
 * timer-rendered menu or dialog appears during the wait. Without a wait they
 * are never read.
 */
afterEach(() => {
  vi.restoreAllMocks();
});
interface Control {
  testId?: string;
  role: string;
  name: string;
  pressed?: boolean;
}
type Match = (control: Control) => boolean;
function model(now: Control[], late: Control[] = []) {
  const present = [...now];
  const waits: number[] = [];
  let pending = late.length > 0;
  const locator = (match: Match): Locator =>
    ({
      match,
      count: () => Promise.resolve(present.filter(match).length),
      isVisible: () => Promise.resolve(present.some(match)),
      or: (other: { match: Match }) =>
        locator((control) => match(control) || other.match(control)),
      first: () => locator(match),
      // X-REPOST-1: one candidate, its aria-pressed and no nested control.
      nth: (index: number) => {
        const control = present.filter(match)[index];
        return {
          count: () => Promise.resolve(control ? 1 : 0),
          isVisible: () => Promise.resolve(Boolean(control)),
          getAttribute: () =>
            Promise.resolve(
              control?.pressed === undefined ? null : String(control.pressed),
            ),
          getByRole: () => ({
            and: () => ({ count: () => Promise.resolve(0) }),
          }),
          locator: () => ({}),
        };
      },
      waitFor: ({ timeout }: { timeout: number }) => {
        waits.push(timeout);
        if (pending) {
          present.push(...late);
          pending = false;
        }
        return present.some(match)
          ? Promise.resolve()
          : Promise.reject(new Error('Generated timeout'));
      },
    }) as unknown as Locator;
  const scope = {
    getByTestId: (testId: string) =>
      locator((control) => control.testId === testId),
    getByRole: (
      role: string,
      options: { name: RegExp; pressed?: boolean } = { name: /.*/ },
    ) =>
      locator(
        (control) =>
          control.role === role &&
          options.name.test(control.name) &&
          (options.pressed === undefined ||
            control.pressed === options.pressed),
      ),
    // New markup: no tweet-testid article.
    locator: () => ({ count: () => Promise.resolve(0) }),
  };
  const check = vi.spyOn(xSelectors, 'check').mockResolvedValue(undefined);
  vi.spyOn(xSelectors, 'focalFor').mockResolvedValue(
    scope as unknown as Locator,
  );
  return { page: scope as unknown as Page, waits, check };
}
const deleteItem: Control = { role: 'menuitem', name: 'Löschen' };
test('X-STEPS-1 deleteMenu() waits for a menu X renders after the More click', async () => {
  const m = model([], [deleteItem]);
  await expect(xSelectors.deleteMenu(m.page)).resolves.toBeDefined();
  expect(m.waits).toEqual([5000]);
});
test('X-STEPS-1 an injected step wait replaces the 5 s default', async () => {
  const m = model([], [deleteItem]);
  await expect(xSelectors.deleteMenu(m.page, 300)).resolves.toBeDefined();
  expect(m.waits).toEqual([300]);
});
test('X-STEPS-1 a menu that never appears still stops count after the bound', async () => {
  const m = model([]);
  await expect(xSelectors.deleteMenu(m.page)).rejects.toMatchObject({
    code: 'PLATFORM_CHECK',
    reason: 'count',
  });
  expect(m.waits).toEqual([5000]);
});
test('X-STEPS-1 two delete items still stop count: the single-control check is unchanged', async () => {
  const m = model([], [deleteItem, deleteItem]);
  await expect(xSelectors.deleteMenu(m.page)).rejects.toMatchObject({
    reason: 'count',
  });
});
test.each([
  [
    'the stable testid',
    { testId: 'confirmationSheetConfirm', role: 'button', name: 'Delete' },
  ],
  ['the German button name', { role: 'button', name: 'Löschen' }],
] as const)(
  'X-STEPS-1 confirm() waits for a dialog X renders after the menu click (%s)',
  async (_name, control) => {
    const m = model([deleteItem], [control]);
    await expect(xSelectors.confirm(m.page)).resolves.toBeDefined();
    expect(m.waits).toEqual([5000]);
  },
);
test('X-STEPS-1 a confirm dialog that never appears stops count', async () => {
  const m = model([]);
  await expect(xSelectors.confirm(m.page, 300)).rejects.toMatchObject({
    reason: 'count',
  });
  expect(m.waits).toEqual([300]);
});
test('X-STEPS-1 undoRepost() waits for the undo item X renders after the repost click', async () => {
  const m = model([], [{ role: 'menuitem', name: 'Repost rückgängig machen' }]);
  await expect(xSelectors.undoRepost(m.page)).resolves.toBeDefined();
  expect(m.waits).toEqual([5000]);
});
test('X-STEPS-1 repost() waits for the pressed repost control', async () => {
  const m = model(
    [],
    [{ role: 'button', name: '12 Reposts. Repostet', pressed: true }],
  );
  await expect(xSelectors.repost(m.page, '1004')).resolves.toBeDefined();
  expect(m.waits).toEqual([5000]);
});
test('X-STEPS-1 a marker on the page stops before any wait', async () => {
  const m = model([], [deleteItem]);
  m.check.mockRejectedValue(
    new CliError('PLATFORM_CHECK', undefined, undefined, 'marker-login'),
  );
  await expect(xSelectors.deleteMenu(m.page)).rejects.toMatchObject({
    reason: 'marker-login',
  });
  expect(m.waits).toEqual([]);
});
test('X-STEPS-1 a marker that appears during the wait stops instead of the control check', async () => {
  const m = model([], [deleteItem]);
  m.check
    .mockResolvedValueOnce(undefined)
    .mockRejectedValue(
      new CliError('PLATFORM_CHECK', undefined, undefined, 'marker-rate-limit'),
    );
  await expect(xSelectors.deleteMenu(m.page)).rejects.toMatchObject({
    reason: 'marker-rate-limit',
  });
  expect(m.waits).toEqual([5000]);
});
