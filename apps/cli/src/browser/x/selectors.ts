import type { Locator, Page } from 'playwright-core';
import { CliError } from '../../cli/errors.ts';
import type { PlatformCheckReason } from '../../cli/errors.ts';
import {
  accountFromProfileLinks,
  confirmationText,
  confirmed,
  focalArticle,
  GONE_TEXT,
  goneState,
  PROFILE_LABEL,
  repostFrom,
} from './markup.ts';

async function one(
  locator: Locator,
  reason?: PlatformCheckReason,
): Promise<Locator> {
  if ((await locator.count()) !== 1)
    throw new CliError(
      'PLATFORM_CHECK',
      undefined,
      undefined,
      reason ?? 'count',
    );
  if (!(await locator.isVisible()))
    throw new CliError('PLATFORM_CHECK', undefined, undefined, 'hidden');
  return locator;
}
async function button(
  page: Page | Locator,
  attribute: string,
  names: RegExp,
): Promise<Locator> {
  const stable = page.getByTestId(attribute);
  return one(
    (await stable.count())
      ? stable
      : page.getByRole('button', { name: names, exact: true }),
  );
}
export const xSelectors = {
  async rendered(
    page: Page,
    ready: Locator,
    timeoutMs = 20_000,
  ): Promise<void> {
    const markers = page.locator(
      '[data-testid="loginButton"], [data-testid="challenge"], [data-testid="lockedAccount"], [data-testid="rateLimit"]',
    );
    const notices = page.getByText(
      /^(Log in to X|Sign in to X|Bei X anmelden|Verify your identity|Confirm you are human|Bestätige deine Identität|Your account is locked|Dein Account wurde gesperrt|Rate limit exceeded|Du hast dein Limit erreicht)$/,
    );
    try {
      await ready
        .or(markers)
        .or(notices)
        .and(page.locator(':visible'))
        .first()
        .waitFor({ state: 'visible', timeout: timeoutMs });
    } catch {
      throw new CliError(
        'PLATFORM_CHECK',
        undefined,
        undefined,
        'render-timeout',
      );
    }
    await this.check(page);
  },
  async check(page: Page): Promise<void> {
    for (const [testId, reason] of [
      ['loginButton', 'marker-login'],
      ['challenge', 'marker-challenge'],
      ['lockedAccount', 'marker-locked'],
      ['rateLimit', 'marker-rate-limit'],
      ['warning', 'notice-text'],
      ['warningNotice', 'notice-text'],
    ] as const)
      if (await page.getByTestId(testId).count())
        throw new CliError('PLATFORM_CHECK', undefined, undefined, reason);
    const warning = page.getByText(
      /^(Your account is locked|Dein Account wurde gesperrt|Rate limit exceeded|Du hast dein Limit erreicht)$/,
    );
    if (await warning.count())
      throw new CliError('PLATFORM_CHECK', undefined, undefined, 'notice-text');
    const login = page.getByText(/^(Log in to X|Sign in to X|Bei X anmelden)$/);
    if (await login.count())
      throw new CliError(
        'PLATFORM_CHECK',
        undefined,
        undefined,
        'marker-login',
      );
    const challenge = page.getByText(
      /^(Verify your identity|Confirm you are human|Bestätige deine Identität)$/,
    );
    if (await challenge.count())
      throw new CliError(
        'PLATFORM_CHECK',
        undefined,
        undefined,
        'marker-challenge',
      );
  },
  /** X-UMBAU-1: a profile link in a nav or header landmark (unmeasured). */
  profileLinks(page: Page): Locator {
    return page
      .locator('nav, header')
      .getByRole('link', { name: PROFILE_LABEL, exact: true });
  },
  async account(page: Page, timeoutMs = 20_000): Promise<string> {
    await this.rendered(
      page,
      page
        .getByTestId('SideNav_AccountSwitcher_Button')
        .or(this.profileLinks(page))
        .or(page.locator('main')),
      timeoutMs,
    );
    // REV1 (fake-X job 3041): <main> renders before a script-rendered account
    // switcher, so the page could read as "no switcher" while the former
    // markup was still loading. Wait for the switcher or a profile link
    // itself; only when neither shows does the run stop as account-handle.
    const named = await page
      .getByTestId('SideNav_AccountSwitcher_Button')
      .or(this.profileLinks(page))
      .first()
      .waitFor({ state: 'visible', timeout: timeoutMs })
      .then(
        () => true,
        () => false,
      );
    if (!named)
      throw new CliError(
        'PLATFORM_CHECK',
        undefined,
        undefined,
        'account-handle',
      );
    await this.check(page);
    if (!(await page.getByTestId('SideNav_AccountSwitcher_Button').count())) {
      // New markup: no account switcher. Only an exact profile link names
      // the account; anything else stops as account-handle.
      const links = this.profileLinks(page);
      const hrefs: (string | null)[] = [];
      for (let index = 0; index < Math.min(await links.count(), 5); index++)
        hrefs.push(await links.nth(index).getAttribute('href'));
      const handle = accountFromProfileLinks(
        (await links.count()) > 5 ? [] : hrefs,
      );
      if (!handle)
        throw new CliError(
          'PLATFORM_CHECK',
          undefined,
          undefined,
          'account-handle',
        );
      return handle;
    }
    const switcher = await one(
      page.getByTestId('SideNav_AccountSwitcher_Button'),
    );
    const handles = (await switcher.innerText()).match(
      /@[A-Za-z0-9_]{1,50}\b/g,
    );
    if (!handles || handles.length !== 1)
      throw new CliError(
        'PLATFORM_CHECK',
        undefined,
        undefined,
        'account-handle',
      );
    return handles[0].slice(1);
  },
  async state(
    page: Page,
    id: string,
    timeoutMs = 20_000,
  ): Promise<'present' | 'gone'> {
    const notFound = page.getByText(GONE_TEXT);
    await this.rendered(
      page,
      this.focalLocator(page, id)
        .or(page.getByTestId('error-detail'))
        .or(notFound),
      timeoutMs,
    );
    if (
      goneState({
        errorDetail: await page.getByTestId('error-detail').count(),
        goneTexts: await notFound.count(),
        idArticles: await this.focalLocator(page, id).count(),
      })
    )
      return 'gone';
    await this.focal(page, id);
    return 'present';
  },
  /**
   * Articles (with or without data-testid) that link to the id. The former
   * markup needs the link to hold a <time>; the new markup has none.
   */
  focalLocator(page: Page, id: string): Locator {
    if (!/^\d{1,40}$/.test(id))
      throw new CliError('PLATFORM_CHECK', undefined, undefined, 'bad-id');
    return page.locator('article').filter({
      has: page.locator(`a[href$="/status/${id}"]`),
    });
  },
  /** The single focal article; the decision is focalArticle() in markup.ts. */
  async focal(page: Page, id: string): Promise<Locator> {
    const articles = this.focalLocator(page, id);
    const count = await articles.count();
    if (count > 20)
      throw new CliError('PLATFORM_CHECK', undefined, undefined, 'focal-count');
    const facts = [];
    for (let index = 0; index < count; index++) {
      const article = articles.nth(index);
      const links = article.locator(`a[href$="/status/${id}"]`);
      facts.push({
        tweetTestId: (await article.getAttribute('data-testid')) === 'tweet',
        idLinks: await links.count(),
        idTimeLinks: await links.filter({ has: page.locator('time') }).count(),
      });
    }
    const chosen = focalArticle(facts);
    if ('reason' in chosen)
      throw new CliError('PLATFORM_CHECK', undefined, undefined, chosen.reason);
    const post = articles.nth(chosen.index);
    if (!(await post.isVisible()))
      throw new CliError('PLATFORM_CHECK', undefined, undefined, 'hidden');
    return post;
  },
  /** The focal post's own status link: the timed one, else the only one. */
  async focalLink(page: Page, id: string): Promise<string | null> {
    const post = await this.focal(page, id);
    const links = post.locator(`a[href$="/status/${id}"]`);
    const timed = links.filter({ has: page.locator('time') });
    const link = (await timed.count()) === 1 ? timed : links;
    return (await link.count()) === 1 ? link.getAttribute('href') : null;
  },
  /** X-UMBAU-1: the focal post's repost state, old testids or new labels. */
  async repostState(page: Page, id: string) {
    const post = await this.focal(page, id);
    const labelled = post.locator('[aria-label]');
    const labels: string[] = [];
    const count = Math.min(await labelled.count(), 40);
    for (let index = 0; index < count; index++)
      labels.push((await labelled.nth(index).getAttribute('aria-label')) ?? '');
    return repostFrom({
      unretweet: await post.getByTestId('unretweet').count(),
      retweet: await post.getByTestId('retweet').count(),
      labels,
    });
  },
  async more(page: Page, id: string) {
    await this.check(page);
    return button(await this.focal(page, id), 'caret', /^(More|Mehr)$/);
  },
  async deleteMenu(page: Page) {
    await this.check(page);
    const stable = page.getByTestId('delete');
    return one(
      (await stable.count())
        ? stable
        : page.getByRole('menuitem', {
            name: /^(Delete|Löschen)$/,
            exact: true,
          }),
    );
  },
  async confirm(page: Page) {
    await this.check(page);
    return button(page, 'confirmationSheetConfirm', /^(Delete|Löschen)$/);
  },
  async repost(page: Page, id: string) {
    await this.check(page);
    return button(
      await this.focal(page, id),
      'unretweet',
      /^(Repost|Reposted|Repostet)$/,
    );
  },
  async undoRepost(page: Page) {
    await this.check(page);
    const stable = page.getByTestId('unretweetConfirm');
    return one(
      (await stable.count())
        ? stable
        : page.getByRole('menuitem', {
            name: /^(Undo repost|Repost rückgängig machen)$/,
            exact: true,
          }),
    );
  },
  async confirmation(
    page: Page,
    action: 'delete-post' | 'undo-repost',
  ): Promise<boolean> {
    await this.check(page);
    const toast = page.getByTestId('toast');
    const status = page.locator('[role="status"], [role="alert"]');
    const statusCount = Math.min(await status.count(), 20);
    const statusTexts: string[] = [];
    for (let index = 0; index < statusCount; index++)
      statusTexts.push(await status.nth(index).innerText());
    return confirmed(
      {
        toast: (await toast.count()) ? await toast.allInnerTexts() : [],
        statusTexts,
      },
      action,
    );
  },
  /**
   * X-UMBAU-1: what the driver waits for after the answer: the toast testid,
   * or a status or alert element with the exact confirmation text.
   */
  confirmationLocator(
    page: Page,
    action: 'delete-post' | 'undo-repost',
  ): Locator {
    return page
      .getByTestId('toast')
      .or(
        page
          .locator('[role="status"], [role="alert"]')
          .filter({ hasText: confirmationText(action) }),
      )
      .first();
  },
};
