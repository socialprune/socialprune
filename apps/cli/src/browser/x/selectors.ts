import type { Locator, Page } from 'playwright-core';
import { CliError } from '../../cli/errors.ts';
import type { PlatformCheckReason } from '../../cli/errors.ts';
import {
  accountFromProfileLinks,
  confirmationText,
  confirmed,
  FOCAL_SETTLE_MS,
  focalDecision,
  GONE_SETTLE_MS,
  GONE_TEXT,
  goneDecision,
  NOT_FOUND_TEXT,
  PROFILE_LABEL,
  REPOST_CONTROL,
  repostFrom,
  ownHrefs,
  repostFocalIndex,
  repostOriginal,
  settleFocal,
  statusUrlBound,
  X_STEP_WAIT_MS,
} from './markup.ts';
import type { FocalFacts, FocalRead, XStepFacts } from './markup.ts';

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
/**
 * X-STEPS-1: real X renders the menu and the confirm dialog after the click
 * before them. Wait up to the bound until a candidate of the step is visible,
 * then read the page's markers again; the caller's single-control check is
 * unchanged, so none, several or a hidden control still stop.
 */
async function appear(
  page: Page,
  candidate: Locator,
  timeoutMs: number,
): Promise<void> {
  await candidate
    .first()
    .waitFor({ state: 'visible', timeout: timeoutMs })
    .catch(() => undefined);
  await xSelectors.check(page);
}
const DELETE_NAME = /^(Delete|Löschen)$/;
const UNDO_NAME = /^(Undo repost|Repost rückgängig machen)$/;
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
    kind: 'post' | 'repost' = 'post',
    settleMs?: number,
  ): Promise<'present' | 'gone'> {
    const started = Date.now();
    const notFound = page.getByText(GONE_TEXT);
    // REV3: X's page-not-found text, for the new-markup rule only.
    const pageNotFound = page.getByText(NOT_FOUND_TEXT);
    let ready = this.focalLocator(page, id)
      .or(this.newFocalLocator(page, id))
      .or(page.getByTestId('error-detail'))
      .or(notFound)
      .or(pageNotFound);
    // X-QUOTE-1: ready once any article holds a repost control; the focal
    // decision comes in the settled read.
    if (kind === 'repost')
      ready = ready.or(
        page
          .locator('article')
          .filter({ has: page.getByRole('button', { name: REPOST_CONTROL }) }),
      );
    await this.rendered(page, ready, timeoutMs);
    const read = async () => ({
      errorDetail: await page.getByTestId('error-detail').count(),
      tweetArticles: await page.locator('article[data-testid="tweet"]').count(),
      articles: await page.locator('article, [role="article"]').count(),
      goneTexts: await notFound.count(),
      notFoundTexts: await pageNotFound.count(),
      urlBound: statusUrlBound(page.url(), id),
    });
    const first = await read();
    const decision = goneDecision(first);
    // REV2: the new-markup gone needs the same facts after a settle wait.
    if (decision === 'gone-new') {
      await page.waitForTimeout(GONE_SETTLE_MS);
      await this.check(page);
      if (goneDecision(await read()) === 'gone-new') return 'gone';
    } else if (decision === 'gone-former') return 'gone';
    // X-SETTLE-1: the focal decision counts only when two reads 1.5 s apart
    // agree; until the render bound X may still be rebuilding the thread.
    await settleFocal({
      read: () => this.focalRead(page, id, kind),
      wait: (ms) => page.waitForTimeout(ms),
      elapsed: () => Date.now() - started,
      boundMs: timeoutMs,
      ...(settleMs === undefined ? {} : { stepMs: settleMs }),
    });
    return 'present';
  },
  /**
   * X-SETTLE-1: one focal read. Markers stop at once (check); a focal-count,
   * focal-time or hidden outcome is a failed read with its counts.
   */
  async focalRead(
    page: Page,
    id: string,
    kind: 'post' | 'repost',
  ): Promise<FocalRead> {
    await this.check(page);
    const fresh = this.newFocalLocator(page, id);
    const facts: FocalFacts = {
      articles: await page.locator('article, [role="article"]').count(),
      tweetArticles: await page.locator('article[data-testid="tweet"]').count(),
      newMatches: await fresh.count(),
      newIdLinks: await fresh.locator(`a[href$="/status/${id}"]`).count(),
      nested: await fresh.locator('article').count(),
    };
    try {
      await this.focalFor(page, id, kind);
      return { pass: true, facts };
    } catch (error) {
      if (
        error instanceof CliError &&
        error.code === 'PLATFORM_CHECK' &&
        (error.reason === 'focal-count' ||
          error.reason === 'focal-time' ||
          error.reason === 'hidden')
      )
        return { pass: false, reason: error.reason, facts };
      throw error;
    }
  },
  /**
   * REV3 (X-READ-2 fact 5), X-QUOTE-1: on a repost's own page, the single
   * article whose repost control is its own
   * (repostFocalIndex); counts only, at most 20 articles. Else focal-count.
   */
  async repostFocal(page: Page): Promise<Locator> {
    const articles = page.locator('article');
    const count = await articles.count();
    if (count < 1 || count > 20)
      throw new CliError('PLATFORM_CHECK', undefined, undefined, 'focal-count');
    const facts: { own: number; nested: number }[] = [];
    for (let index = 0; index < count; index++) {
      const article = articles.nth(index);
      const all = await article
        .getByRole('button', { name: REPOST_CONTROL })
        .count();
      const nested = await article
        .locator('article')
        .getByRole('button', { name: REPOST_CONTROL })
        .count();
      facts.push({ own: all - nested, nested });
    }
    const index = repostFocalIndex(facts);
    if (index === null)
      throw new CliError('PLATFORM_CHECK', undefined, undefined, 'focal-count');
    return one(articles.nth(index), 'focal-count');
  },
  /**
   * The focal post for an item kind. A repost on new markup whose own ID no
   * article links (the measured shape): the single innermost article with
   * exactly one repost-control button; the URL must still be the repost's.
   * Every other page: focal() as before.
   */
  async focalFor(
    page: Page,
    id: string,
    kind: 'post' | 'repost',
  ): Promise<Locator> {
    if (
      kind === 'post' ||
      (await page.locator('article[data-testid="tweet"]').count()) ||
      (await this.newFocalLocator(page, id).count())
    )
      return this.focal(page, id);
    if (!statusUrlBound(page.url(), id))
      throw new CliError('PLATFORM_CHECK', undefined, undefined, 'focal-count');
    const post = await this.repostFocal(page);
    await one(
      post.getByRole('button', { name: REPOST_CONTROL }),
      'focal-count',
    );
    return post;
  },
  /**
   * REV3: the ID an undo must name in source_tweet_id. Former markup and a
   * new-markup page whose article links the repost ID: the planned ID, as
   * before. The measured repost page: the single distinct original ID among
   * the focal article's /<name>/status/<n> links; none or several stop.
   */
  async repostTarget(page: Page, id: string): Promise<string> {
    if (
      (await page.locator('article[data-testid="tweet"]').count()) ||
      (await this.newFocalLocator(page, id).count())
    )
      return id;
    const post = await this.focalFor(page, id, 'repost');
    const read = async (links: Locator) => {
      const count = await links.count();
      if (count > 40)
        throw new CliError(
          'PLATFORM_CHECK',
          undefined,
          undefined,
          'focal-count',
        );
      const hrefs: (string | null)[] = [];
      for (let index = 0; index < count; index++)
        hrefs.push(await links.nth(index).getAttribute('href'));
      return hrefs;
    };
    // X-QUOTE-1: only the focal's own links; a quoted post's links (inside a
    // nested article) never count.
    const hrefs = ownHrefs(
      await read(post.locator('a[href*="/status/"]')),
      await read(post.locator('article').locator('a[href*="/status/"]')),
    );
    const original = repostOriginal(hrefs, id);
    if (!original)
      throw new CliError('PLATFORM_CHECK', undefined, undefined, 'focal-count');
    return original;
  },
  /**
   * The former focal locator, unchanged since b33266e: a tweet-testid
   * article holding a timed link to the id. The originals fill uses it too.
   */
  focalLocator(page: Page, id: string): Locator {
    if (!/^\d{1,40}$/.test(id))
      throw new CliError('PLATFORM_CHECK', undefined, undefined, 'bad-id');
    return page.locator('article[data-testid="tweet"]').filter({
      has: page
        .locator(`a[href$="/status/${id}"]`)
        .filter({ has: page.locator('time') }),
    });
  },
  /** X-UMBAU-1: articles without the tweet testid that link to the id. */
  newFocalLocator(page: Page, id: string): Locator {
    if (!/^\d{1,40}$/.test(id))
      throw new CliError('PLATFORM_CHECK', undefined, undefined, 'bad-id');
    return page.locator('article:not([data-testid="tweet"])').filter({
      has: page.locator(`a[href$="/status/${id}"]`),
    });
  },
  /**
   * The single focal article as a strict locator, never nth(): a later click
   * through it fails if a second article matches. Any tweet-testid article on
   * the page selects the former rule alone (focalDecision in markup.ts).
   */
  async focal(page: Page, id: string): Promise<Locator> {
    const former = this.focalLocator(page, id),
      fresh = this.newFocalLocator(page, id);
    const tweetArticles = await page
      .locator('article[data-testid="tweet"]')
      .count();
    if (tweetArticles) {
      // The former rule, exactly as at b33266e.
      const post = await one(former, 'focal-count');
      await one(
        post
          .locator(`a[href$="/status/${id}"]`)
          .filter({ has: page.locator('time') }),
        'focal-time',
      );
      return post;
    }
    const decision = focalDecision({
      tweetArticles,
      newMatches: await fresh.count(),
      newIdLinks: await fresh.locator(`a[href$="/status/${id}"]`).count(),
    });
    if (decision !== 'new')
      throw new CliError(
        'PLATFORM_CHECK',
        undefined,
        undefined,
        decision === 'former' ? 'focal-count' : decision.reason,
      );
    if (!(await fresh.isVisible()))
      throw new CliError('PLATFORM_CHECK', undefined, undefined, 'hidden');
    return fresh;
  },
  /** The focal post's own status link: the timed one, else the only one. */
  async focalLink(page: Page, id: string): Promise<string | null> {
    const post = await this.focal(page, id);
    const links = post.locator(`a[href$="/status/${id}"]`);
    const timed = links.filter({ has: page.locator('time') });
    const link = (await timed.count()) === 1 ? timed : links;
    return (await link.count()) === 1 ? link.getAttribute('href') : null;
  },
  /**
   * X-NEIGHBOUR-1 (run 00cb5d0a): owner() read focalLink once after the
   * settled state() read, and X was still rebuilding the conversation, so
   * focal() threw focal-count. The link counts only when two reads stepMs
   * apart give the same href; a focal-count, focal-time or hidden read is
   * read again until the bound (counted from this call), then its reason
   * stops. Markers stop at once (check).
   */
  async settledFocalLink(
    page: Page,
    id: string,
    boundMs: number,
    stepMs = FOCAL_SETTLE_MS,
  ): Promise<string | null> {
    const started = Date.now();
    type Read =
      | { ok: true; href: string | null }
      | { ok: false; reason: 'focal-count' | 'focal-time' | 'hidden' };
    let previous: Read | undefined,
      overran = false;
    for (;;) {
      await this.check(page);
      let current: Read;
      try {
        current = { ok: true, href: await this.focalLink(page, id) };
      } catch (error) {
        if (
          error instanceof CliError &&
          error.code === 'PLATFORM_CHECK' &&
          (error.reason === 'focal-count' ||
            error.reason === 'focal-time' ||
            error.reason === 'hidden')
        )
          current = { ok: false, reason: error.reason };
        else throw error;
      }
      if (previous?.ok && current.ok && previous.href === current.href)
        return current.href;
      previous = current;
      if (Date.now() - started + stepMs > boundMs) {
        if (current.ok && !overran) overran = true;
        else
          throw new CliError(
            'PLATFORM_CHECK',
            undefined,
            undefined,
            current.ok ? 'focal-count' : current.reason,
          );
      }
      await page.waitForTimeout(stepMs);
    }
  },
  /** X-UMBAU-1: the focal post's repost state, old testids or new labels. */
  async repostState(page: Page, id: string) {
    const post = await this.focalFor(page, id, 'repost');
    // REV2b: buttons only, the same kind of control repost() presses.
    const labelled = post.locator(
      'button[aria-label], [role="button"][aria-label]',
    );
    const controls: { label: string; pressed: string | null }[] = [];
    const count = Math.min(await labelled.count(), 40);
    for (let index = 0; index < count; index++) {
      const control = labelled.nth(index);
      controls.push({
        label: (await control.getAttribute('aria-label')) ?? '',
        pressed: await control.getAttribute('aria-pressed'),
      });
    }
    return repostFrom({
      unretweet: await post.getByTestId('unretweet').count(),
      retweet: await post.getByTestId('retweet').count(),
      controls,
    });
  },
  async more(page: Page, id: string, timeoutMs = 5000) {
    await this.check(page);
    const post = await this.focal(page, id);
    // REV2 (optional): a More control that renders after the article link
    // is waited for; the single-control check below is unchanged.
    await post
      .getByTestId('caret')
      .or(post.getByRole('button', { name: /^(More|Mehr)$/, exact: true }))
      .first()
      .waitFor({ state: 'visible', timeout: timeoutMs })
      .catch(() => undefined);
    return button(post, 'caret', /^(More|Mehr)$/);
  },
  async deleteMenu(page: Page, timeoutMs = X_STEP_WAIT_MS) {
    await this.check(page);
    const stable = page.getByTestId('delete');
    const named = page.getByRole('menuitem', {
      name: DELETE_NAME,
      exact: true,
    });
    await appear(page, stable.or(named), timeoutMs);
    return one((await stable.count()) ? stable : named);
  },
  async confirm(page: Page, timeoutMs = X_STEP_WAIT_MS) {
    await this.check(page);
    await appear(
      page,
      page
        .getByTestId('confirmationSheetConfirm')
        .or(page.getByRole('button', { name: DELETE_NAME, exact: true })),
      timeoutMs,
    );
    return button(page, 'confirmationSheetConfirm', DELETE_NAME);
  },
  async repost(page: Page, id: string, timeoutMs = X_STEP_WAIT_MS) {
    await this.check(page);
    const post = await this.focalFor(page, id, 'repost');
    await appear(
      page,
      post
        .getByTestId('unretweet')
        .or(post.getByRole('button', { name: REPOST_CONTROL })),
      timeoutMs,
    );
    // Former: the unretweet testid. Otherwise REV2b/REV3: the single button
    // in the focal post whose aria-label names the repost control and which
    // is pressed (reposted), the control repostState() reads; none or more
    // than one stops (count) before any click.
    if (await post.getByTestId('unretweet').count())
      return one(post.getByTestId('unretweet'));
    // REV3c: the pressed requirement is new markup only; the former markup
    // (a tweet-testid article) keeps the 25d7c56 rule, whose buttons carry
    // no aria-pressed.
    if (await page.locator('article[data-testid="tweet"]').count())
      return one(post.getByRole('button', { name: REPOST_CONTROL }));
    return one(
      post.getByRole('button', { name: REPOST_CONTROL, pressed: true }),
    );
  },
  async undoRepost(page: Page, timeoutMs = X_STEP_WAIT_MS) {
    await this.check(page);
    const stable = page.getByTestId('unretweetConfirm');
    const named = page.getByRole('menuitem', { name: UNDO_NAME, exact: true });
    await appear(page, stable.or(named), timeoutMs);
    return one((await stable.count()) ? stable : named);
  },
  /**
   * X-STEPS-1: counts for a step stop, read only: no click, wait, ID, handle,
   * URL or text leaves this function.
   */
  async stepFacts(page: Page): Promise<XStepFacts> {
    const visible = page.locator(':visible');
    const shown = (locator: Locator) => locator.and(visible).count();
    const dialogs = page.getByRole('dialog').or(page.getByRole('alertdialog'));
    const exists = async (testId: string) =>
      (await page.getByTestId(testId).count()) > 0;
    return {
      menus: await shown(page.getByRole('menu')),
      menuitems: await shown(page.getByRole('menuitem')),
      deleteItems: await shown(
        page.getByRole('menuitem', { name: DELETE_NAME, exact: true }),
      ),
      dialogs: await shown(dialogs),
      deleteButtons: await shown(
        page.getByRole('button', { name: DELETE_NAME, exact: true }),
      ),
      dialogDeleteButtons: await shown(
        dialogs.getByRole('button', { name: DELETE_NAME, exact: true }),
      ),
      caret: await exists('caret'),
      delete: await exists('delete'),
      confirmationSheetConfirm: await exists('confirmationSheetConfirm'),
      unretweetConfirm: await exists('unretweetConfirm'),
    };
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
   * X-CONFIRM-1: counts for the confirmation after an answer, read only: the
   * status and alert elements, whether the toast testid exists and whether
   * any of them holds a confirmation word. No text leaves this function.
   */
  async confirmationFacts(page: Page): Promise<{
    statuses: number;
    alerts: number;
    toastTestid: boolean;
    word: boolean;
  }> {
    const statuses = page.locator('[role="status"]');
    const alerts = page.locator('[role="alert"]');
    const toast = page.getByTestId('toast');
    const word = /deleted|gelöscht|undone|rückgängig/i;
    return {
      statuses: await statuses.count(),
      alerts: await alerts.count(),
      toastTestid: (await toast.count()) > 0,
      word:
        (await statuses
          .or(alerts)
          .or(toast)
          .filter({ hasText: word })
          .count()) > 0,
    };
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
