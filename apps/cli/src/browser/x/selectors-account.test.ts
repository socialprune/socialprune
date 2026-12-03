import { expect, test } from 'vitest';
import type { Page } from 'playwright-core';
import { xSelectors } from './selectors.ts';

/**
 * X-UMBAU-1 REV1 (fake-X job 3041): <main> was on the page before the
 * script-rendered account switcher, so account() took the new-markup path and
 * stopped as account-handle on the former markup. A generated page model:
 * every locator is a set of keys; waiting on one that holds a late switcher
 * lets it render, as the fake's navDelay does.
 */
function page(options: {
  switcher: 'none' | 'late' | 'present';
  profileHref: string | null;
}) {
  let switcher = options.switcher === 'present';
  const count = (keys: Set<string>) =>
    (keys.has('switcher') && switcher ? 1 : 0) +
    (keys.has('profile') && options.profileHref ? 1 : 0) +
    (keys.has('main') ? 1 : 0);
  const node = (keys: Set<string>): unknown => ({
    keys,
    or: (other: { keys: Set<string> }) =>
      node(new Set([...keys, ...other.keys])),
    and: () => node(keys),
    first: () => node(keys),
    nth: () => node(keys),
    count: () => Promise.resolve(count(keys)),
    isVisible: () => Promise.resolve(count(keys) > 0),
    getAttribute: () => Promise.resolve(options.profileHref),
    innerText: () => Promise.resolve('Generated account @generated_person'),
    getByRole: () => node(new Set(['profile'])),
    waitFor: () => {
      if (keys.has('main')) return Promise.resolve();
      if (keys.has('switcher') && options.switcher === 'late') switcher = true;
      return count(keys)
        ? Promise.resolve()
        : Promise.reject(new Error('Generated timeout'));
    },
  });
  return {
    getByTestId: (id: string) =>
      node(
        new Set(id === 'SideNav_AccountSwitcher_Button' ? ['switcher'] : []),
      ),
    getByText: () => node(new Set()),
    locator: (selector: string) =>
      node(new Set(selector === 'main' ? ['main'] : ['nav'])),
  } as unknown as Page;
}
test('X-UMBAU-1 REV1 a script-rendered account switcher after <main> keeps the former path', async () => {
  await expect(
    xSelectors.account(page({ switcher: 'late', profileHref: null }), 100),
  ).resolves.toBe('generated_person');
});
test('X-UMBAU-1 REV1 the former switcher and the new profile link both name the account', async () => {
  await expect(
    xSelectors.account(page({ switcher: 'present', profileHref: null }), 100),
  ).resolves.toBe('generated_person');
  await expect(
    xSelectors.account(
      page({ switcher: 'none', profileHref: '/generated_person' }),
      100,
    ),
  ).resolves.toBe('generated_person');
});
test('X-UMBAU-1 REV1 neither a switcher nor a profile link stops as account-handle', async () => {
  await expect(
    xSelectors.account(page({ switcher: 'none', profileHref: null }), 100),
  ).rejects.toMatchObject({ code: 'PLATFORM_CHECK', reason: 'account-handle' });
});
