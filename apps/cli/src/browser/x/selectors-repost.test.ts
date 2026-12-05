import { afterEach, expect, test, vi } from 'vitest';
import type { Locator, Page } from 'playwright-core';
import { xSelectors } from './selectors.ts';
import { REPOST_CONTROL } from './markup.ts';

/**
 * X-UMBAU-1 REV2b: repost() presses the same single control repostState()
 * reads: the former unretweet testid, else exactly one button whose name
 * matches REPOST_CONTROL inside the focal post. A generated focal model.
 */
afterEach(() => {
  vi.restoreAllMocks();
});
function focalWith(buttons: string[], testid = 0) {
  const roleQueries: unknown[] = [];
  const post = {
    getByTestId: () => ({
      count: () => Promise.resolve(testid),
      isVisible: () => Promise.resolve(true),
      // X-STEPS-1: the wait for the step's candidate control.
      or: () => ({ first: () => ({ waitFor: () => Promise.resolve() }) }),
    }),
    getByRole: (role: string, options: { name: RegExp; pressed?: boolean }) => {
      roleQueries.push([role, options.name, options.pressed]);
      // A button is "name:pressed"; ":false" means aria-pressed false.
      const matched = buttons.filter((button) => {
        const [name, pressed] = button.split(':');
        return (
          options.name.test(name!) &&
          (options.pressed === undefined || pressed !== 'false')
        );
      });
      // X-REPOST-1: each candidate reads its aria-pressed (missing means
      // pressed "true", ":none" means absent) and wraps nothing.
      const element = (button: string) => {
        const pressed = button.split(':')[1];
        return {
          count: () => Promise.resolve(1),
          isVisible: () => Promise.resolve(true),
          getAttribute: () =>
            Promise.resolve(
              pressed === undefined
                ? 'true'
                : pressed === 'none'
                  ? null
                  : pressed,
            ),
          getByRole: () => ({
            and: () => ({ count: () => Promise.resolve(0) }),
          }),
          locator: () => ({}),
        };
      };
      return {
        count: () => Promise.resolve(matched.length),
        isVisible: () => Promise.resolve(matched.length > 0),
        nth: (index: number) => element(matched[index]!),
      };
    },
  } as unknown as Locator;
  vi.spyOn(xSelectors, 'check').mockResolvedValue(undefined);
  // REV3: repost() resolves the focal post for a repost item.
  vi.spyOn(xSelectors, 'focalFor').mockResolvedValue(post);
  return { roleQueries };
}
// New markup: no tweet-testid article on the page.
const pageWith = (tweetArticles: number) =>
  ({
    locator: () => ({ count: () => Promise.resolve(tweetArticles) }),
  }) as unknown as Page;
const page = pageWith(0);
// X-STEPS-1: the candidate the step waits for comes first in every case.
const WAIT = ['button', REPOST_CONTROL, undefined];
test('X-UMBAU-1 REV3c on the former markup repost() keeps the 25d7c56 rule without aria-pressed', async () => {
  // Former accessible-only markup: a tweet article, a button named Repostet
  // without aria-pressed and without testid.
  const { roleQueries } = focalWith(['Mehr', 'Repostet:none']);
  await expect(xSelectors.repost(pageWith(1), '1004')).resolves.toBeDefined();
  expect(roleQueries).toEqual([WAIT, ['button', REPOST_CONTROL, undefined]]);
});
test('X-UMBAU-1 REV2b repost() finds the single measured repost control by its label', async () => {
  const { roleQueries } = focalWith(['More', '12 reposts. Repost', 'Like']);
  await expect(xSelectors.repost(page, '1001')).resolves.toBeDefined();
  // X-REPOST-1: candidates by name, then aria-pressed read per candidate.
  expect(roleQueries).toEqual([WAIT, ['button', REPOST_CONTROL, undefined]]);
});
test('X-UMBAU-1 REV3 repost() refuses a repost control that is not pressed', async () => {
  focalWith(['More', '12 Reposts. Reposten:false']);
  await expect(xSelectors.repost(page, '1004')).rejects.toMatchObject({
    code: 'PLATFORM_CHECK',
    reason: 'count',
  });
});
test.each([
  ['no repost control', ['More', 'Like']],
  ['two repost controls', ['12 reposts. Repost', 'Reposted']],
])(
  'X-UMBAU-1 REV2b repost() with %s stops before any click',
  async (_name, buttons) => {
    focalWith(buttons);
    await expect(xSelectors.repost(page, '1001')).rejects.toMatchObject({
      code: 'PLATFORM_CHECK',
      reason: 'count',
    });
  },
);
test('X-UMBAU-1 REV2b the former unretweet testid still decides', async () => {
  const { roleQueries } = focalWith(['12 reposts. Repost', 'Reposted'], 1);
  await expect(xSelectors.repost(page, '1001')).resolves.toBeDefined();
  expect(roleQueries).toEqual([WAIT]);
});
