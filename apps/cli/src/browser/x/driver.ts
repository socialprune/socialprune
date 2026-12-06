import type { BrowserContext, Locator, Page } from 'playwright-core';
import { CliError } from '../../cli/errors.ts';
import type { BrowserRequest } from '../../workspace/browser-journal.ts';
import { xSelectors } from './selectors.ts';
import { authorFromHref, urlClass } from './markup.ts';
import type { XUrlClass } from './markup.ts';
import { restrictOrigins } from '../network.ts';
import {
  answerConfirmation,
  deletionLike,
  deniedCall,
  expectedOperation,
  heldIds,
  keyPaths,
  mutationBinding,
  normalizeOperation,
  xApiCall,
  xApiOrigins,
} from './api.ts';
import { launchRunBrowser, waitForBrowserClose } from '../launch.ts';
import { xRunPages } from './pages.ts';
import type { XRunPages } from './pages.ts';
type ContextPages = ReturnType<XRunPages['snapshot']>;
import type { WindowPlacement } from '../launch.ts';
import { XResponseWindows } from './rate-windows.ts';
import { browserClosed, captureOwnedWindow } from '../owned-window.ts';
import type { OwnedWindow } from '../owned-window.ts';

export const X_ORIGIN = 'https://x.com';
export const X_ALLOWED_HOSTS = Object.freeze([
  'x.com',
  'api.x.com',
  'abs.twimg.com',
  'pbs.twimg.com',
  'video.twimg.com',
]);
export function statusUrl(id: string, origin = X_ORIGIN): string {
  if (!/^\d+$/.test(id)) throw new CliError('PLATFORM_CHECK');
  return `${origin}/i/web/status/${id}`;
}
export function bodyShape(value: unknown, prefix = ''): string[] {
  if (Array.isArray(value))
    return [
      ...new Set(value.flatMap((entry) => bodyShape(entry, prefix + '[]'))),
    ].sort();
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value)
    .flatMap(([key, entry]) => {
      const path = prefix ? `${prefix}.${key}` : key;
      return [path, ...bodyShape(entry, path)];
    })
    .sort();
}
export interface XMutationRecord {
  outcome: 'aborted-target' | 'aborted-unexpected' | 'unanswered';
  /** Normalized GraphQL operation, 'rest' or 'other'; null when none was sent. */
  operation: string | null;
  keyPaths: string[];
  /**
   * X-UNDO-1: during an attempt, whether the variables held the planned
   * entry ID and the original ID (an undo's target) as exact strings.
   * Absent outside an attempt or when nothing was sent.
   */
  heldPlanned?: boolean;
  heldOriginal?: boolean;
  /** X-NAV-1: where the page went after the final click (closed class). */
  url?: XUrlClass;
  moved?: boolean;
}
export interface XConfirmationRecord {
  /** null: neither the answer nor the toast confirmed. */
  confirmedBy: 'answer' | 'toast' | null;
  answer: 'confirms' | 'no-data' | 'no-id' | 'other-id';
  /** ms from the answer to the measurement. */
  ms: number;
  statuses?: number;
  alerts?: number;
  toastTestid?: boolean;
  word?: boolean;
  /** X-NAV-1: where the page went after the final click (closed class). */
  url?: XUrlClass;
  moved?: boolean;
}
/** X-CONFIRM-1: the short diagnostic toast read after a confirming answer. */
export const X_CONFIRM_READ_MS = 2000;
/** X-CONFIRM-1: one content-free line for a stop. */
export function confirmDetailLine(record: XConfirmationRecord): string {
  return `Confirm detail: confirmedBy=${record.confirmedBy ?? 'none'} answer=${record.answer} ms=${record.ms} ${
    record.statuses === undefined
      ? 'facts=unread'
      : `statuses=${record.statuses} alerts=${record.alerts} toastTestid=${record.toastTestid} word=${record.word}`
  }${record.url === undefined ? '' : ` url=${record.url} moved=${record.moved}`}\n`;
}
export interface BrowserDriver {
  showConfirmation(url: string): Promise<void>;
  account(): Promise<string>;
  inspect(id: string, kind?: 'post' | 'repost'): Promise<'present' | 'gone'>;
  /** X-OHNEKLICK-1: the focal post's author from its own status link. */
  owner?(
    id: string,
  ): Promise<{ state: 'gone' } | { state: 'present'; author: string | null }>;
  /** X-OHNEKLICK-1: the focal post's repost state on its status page. */
  repostState?(id: string): Promise<{
    state: 'gone' | 'present';
    repost: 'on' | 'off' | 'unknown';
  }>;
  delete(
    id: string,
    action: 'delete-post' | 'undo-repost',
  ): Promise<{
    state: 'deleted' | 'failed' | 'ambiguous';
    code: string | null;
    receipt?: { method: string; path: string; status: number; shape: string[] };
    stop?: CliError;
  }>;
  flush(): Promise<void>;
  close(): Promise<void>;
  abortedHosts?: Record<string, number>;
  rateWindows?: XResponseWindows;
  language?(): Promise<string>;
  /**
   * X-API-1: content-free records of aborted deletion-like requests and of
   * an expected deletion whose answer did not match: the normalized
   * operation and the variables' key paths, never values.
   */
  mutations?(): XMutationRecord[];
  /**
   * X-CONFIRM-1: per deletion attempt after a valid answer (the last five):
   * which path confirmed, how the answer read and the toast counts.
   */
  confirmations?(): XConfirmationRecord[];
  /** Closed-count snapshot of the run's page discipline. */
  pages?(): ContextPages;
  /** Stops the page discipline when the run ends; the window stays open. */
  endPages?(): void;
}
/**
 * REV3b: production bounds. A status page waits up to 60 s for its post, a
 * gone text or a sign-in/limit marker (X showed its not-found text 22 to 47 s
 * after navigation on 2026-12-03) and ends at once on any of them; the answer
 * after the final click keeps the 30 s response bound.
 */
export const X_PRODUCTION_TIMEOUTS = {
  responseTimeoutMs: 30_000,
  statusRenderMs: 60_000,
} as const;
export async function pageDriver(options: {
  context: BrowserContext;
  origin: string;
  /**
   * X-API-1: a generated second API origin (the fakes); production derives
   * api.x.com from the x.com origin.
   */
  apiOrigin?: string;
  allowedOrigins: readonly string[];
  confirmationOrigin?: string;
  responseTimeoutMs: number;
  /** REV3b: the status page render bound; defaults to responseTimeoutMs. */
  statusRenderMs?: number;
  /**
   * X-SETTLE-1 REV1: the step between the two agreeing focal reads;
   * production 1.5 s (FOCAL_SETTLE_MS), the fake suites a short one.
   */
  focalSettleMs?: number;
  /**
   * X-STEPS-1: how long the menu, confirm, repost and undo steps wait for
   * their control after the click before them; production X_STEP_WAIT_MS.
   */
  stepWaitMs?: number;
  /**
   * X-MINIMIZED-1: the run window's state, read only (CDP
   * Browser.getWindowForTarget); tests inject it. Nothing here restores,
   * focuses or moves the window.
   */
  windowState?: (page: Page) => Promise<string>;
  /** X-MINIMIZED-1: wait step and limit while the window is minimized. */
  minimizedPollMs?: number;
  minimizedLimitMs?: number;
  sleep?: (ms: number) => Promise<void>;
  onNotice?: (text: string) => void;
  /** REV1: how long a minimized wait held the run, for the pace clock. */
  onMinimizedWait?: (ms: number) => void;
  lang?: 'en' | 'de';
  signal?: AbortSignal;
  record(request: BrowserRequest): Promise<void>;
  desktop?: boolean;
  onOwnedWindow?(window: OwnedWindow): void;
  now?: () => Date;
  onRateLimit?: () => void;
  onWindow?: (url: string, headers: Record<string, string>) => void;
}): Promise<BrowserDriver> {
  const context = options.context;
  // Pages follow the Instagram runs' discipline: created in the background in
  // the run window, launch tabs closed, any other page or tab stops the run.
  // Launch tabs stay until the guards below are installed. The CLI
  // confirmation page is then the first owned page; the desktop run's first
  // owned page is its platform page.
  const pages = xRunPages(context);
  let local: Page | undefined;
  let platform: Page | undefined;
  let prohibited = false;
  let mutation = false,
    expectedMutation: string | null = null,
    // REV2: the status ID the expected mutation must carry in its body.
    expectedTarget: string | null = null,
    // X-UNDO-1: the planned entry ID of the armed attempt, for the records.
    expectedEntry: string | null = null,
    wrongTarget = false;
  let rejectTarget: (error: CliError) => void = () => {};
  const targetStop = new Promise<never>((_resolve, reject) => {
    rejectTarget = reject;
  });
  void targetStop.catch(() => undefined);
  const pending = new Set<Promise<void>>();
  const requestIds = new WeakMap<object, BrowserRequest>();
  const abortedHosts: Record<string, number> = {};
  // X-API-1: x.com and api.x.com in production; the fake's two origins.
  const apiOrigins = xApiOrigins(options.origin, options.apiOrigin);
  const mutationRecords: XMutationRecord[] = [];
  const noteMutation = (record: XMutationRecord) => {
    if (mutationRecords.length < 20) mutationRecords.push(record);
  };
  let accountHandle: string | null = null;
  // X-CONFIRM-1: the last five attempts' confirmation readings.
  const confirmationRecords: XConfirmationRecord[] = [];
  const noteConfirmation = (record: XConfirmationRecord) => {
    confirmationRecords.push(record);
    if (confirmationRecords.length > 5) confirmationRecords.shift();
  };
  // The expected request's key paths once the guard let it pass.
  let sentShape: {
    operation: string;
    keyPaths: string[];
    heldPlanned?: boolean;
    heldOriginal?: boolean;
  } | null = null;
  const rateWindows = new XResponseWindows(
    options.origin === X_ORIGIN ? undefined : apiOrigins,
  );
  let rateLimited = false;
  let projectionError: Error | undefined;
  let rejectRateLimit: (error: CliError) => void = () => {};
  const rateStop = new Promise<never>((_resolve, reject) => {
    rejectRateLimit = reject;
  });
  void rateStop.catch(() => undefined);
  const rateError = () =>
    new CliError('PLATFORM_CHECK', undefined, undefined, 'http-429');
  await restrictOrigins(
    context,
    [
      ...options.allowedOrigins,
      ...(options.confirmationOrigin ? [options.confirmationOrigin] : []),
    ],
    abortedHosts,
  );
  const observe = (task: Promise<void>) => {
    pending.add(task);
    void task.then(
      () => pending.delete(task),
      () => {
        prohibited = true;
        pending.delete(task);
      },
    );
  };
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (
      (options.signal?.aborted || rateLimited) &&
      url.origin !== options.confirmationOrigin &&
      request.method() !== 'GET'
    ) {
      await route.abort();
      return;
    }
    if (
      url.origin !== options.confirmationOrigin &&
      !options.allowedOrigins.includes(url.origin)
    ) {
      await route.fallback();
      return;
    }
    if (
      url.origin !== options.confirmationOrigin &&
      request.method() !== 'GET'
    ) {
      const record = {
        requestId: crypto.randomUUID(),
        method: request.method(),
        host: url.host,
        path: url.pathname,
        status: null,
      };
      requestIds.set(request, record);
      try {
        await options.record(record);
      } catch {
        prohibited = true;
        await route.abort();
        return;
      }
      // X-API-1: one reading for both hosts, both path forms and both name
      // forms (DeleteTweet, deleteTweetMutation).
      const call = xApiCall(request.url(), apiOrigins);
      const operation =
        call?.kind === 'graphql' ? call.operation : call ? 'rest' : 'other';
      const variablesPaths = () => {
        try {
          const body: unknown = JSON.parse(request.postData() ?? 'null');
          return keyPaths(
            body && typeof body === 'object' && !Array.isArray(body)
              ? (body as { variables?: unknown }).variables
              : undefined,
          );
        } catch {
          return [];
        }
      };
      // X-UNDO-1: which of the attempt's IDs the variables held, no values.
      const held = () =>
        expectedEntry !== null && expectedTarget !== null
          ? heldIds(request.postData(), expectedEntry, expectedTarget)
          : {};
      if (
        call?.kind === 'graphql' &&
        request.method() === 'POST' &&
        expectedMutation !== null &&
        expectedOperation(expectedMutation, call.operation)
      ) {
        // REV2 / X-API-1: the expected deletion must name the planned status
        // (an undo: the original), whatever name X gave the undo.
        const binding = expectedTarget
          ? mutationBinding(call.operation, request.postData(), expectedTarget)
          : { ok: false, keyPaths: variablesPaths() };
        if (!binding.ok) {
          noteMutation({
            outcome: 'aborted-target',
            operation,
            keyPaths: binding.keyPaths,
            ...held(),
          });
          wrongTarget = true;
          rejectTarget(new CliError('X_MUTATION_TARGET'));
          await route.abort('blockedbyclient');
          return;
        }
        sentShape = { operation, keyPaths: binding.keyPaths, ...held() };
      } else if (deletionLike(request.method(), request.url(), apiOrigins)) {
        // Any other deletion or undo of a repost: never the current attempt.
        noteMutation({
          outcome: 'aborted-unexpected',
          operation,
          keyPaths: variablesPaths(),
          ...held(),
        });
        wrongTarget = true;
        rejectTarget(new CliError('X_MUTATION_TARGET'));
        await route.abort('blockedbyclient');
        return;
      } else if (deniedCall(call)) {
        mutation = true;
        await route.abort('blockedbyclient');
        return;
      }
    }
    await route.fallback();
  });
  context.on('response', (response) => {
    if (
      response.status() === 429 &&
      new URL(response.url()).origin !== options.confirmationOrigin
    ) {
      rateLimited = true;
      rejectRateLimit(rateError());
      options.onRateLimit?.();
    }
    if (rateWindows.accepts(response.url())) {
      rateWindows.observe(
        response.url(),
        response.headers(),
        options.now?.().getTime() ?? Date.now(),
      );
      try {
        options.onWindow?.(response.url(), response.headers());
      } catch (error) {
        projectionError =
          error instanceof Error ? error : new CliError('RUN_STOPPED');
      }
    }
    const record = requestIds.get(response.request());
    if (record)
      observe(options.record({ ...record, status: response.status() }));
  });
  if (!options.desktop) local = await pages.startupPage();
  if (options.desktop) {
    platform = local = await pages.startupPage();
    if (options.onOwnedWindow) {
      try {
        options.onOwnedWindow(await captureOwnedWindow(context, platform));
      } catch {
        console.error('OWNED_WINDOW_UNAVAILABLE');
      }
    }
  }
  const guard = (checkStop = true) => {
    if (rateLimited) throw rateError();
    if (projectionError) throw projectionError;
    if (checkStop && options.signal?.aborted) throw new CliError('CANCELLED');
    if (mutation) throw new CliError('UNEXPECTED_ACTION');
    if (wrongTarget) throw new CliError('X_MUTATION_TARGET');
    if (prohibited || platform?.isClosed())
      throw new CliError('PLATFORM_CHECK');
    // The account and language read-backs stay possible after a tab stop.
    if (checkStop) pages.check();
  };
  const page = async (checkStop = true) => {
    if (!platform) platform = await pages.newPage();
    guard(checkStop);
    return platform;
  };
  // X-MINIMIZED-1: X renders thread items lazily in a minimized window, so
  // a status read or the final click waits while the run window is
  // minimized: 15 s steps, no pace or page count, Stop and HTTP 429 honoured,
  // at most 30 min, then the closed stop window-minimized. Read only.
  const readWindowState =
    options.windowState ??
    (async (target: Page) => {
      try {
        const client = await context.newCDPSession(target);
        try {
          const answer = (await client.send('Browser.getWindowForTarget')) as {
            bounds?: { windowState?: string };
          };
          return answer.bounds?.windowState ?? 'unknown';
        } finally {
          await client.detach().catch(() => undefined);
        }
      } catch {
        return 'unknown';
      }
    });
  const pause =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const minimizedError = () =>
    new CliError('PLATFORM_CHECK', undefined, undefined, 'window-minimized');
  const waitWhileMinimized = async (target: Page) => {
    const step = options.minimizedPollMs ?? 15_000,
      limit = options.minimizedLimitMs ?? 30 * 60_000;
    let waited = 0,
      noticed = false;
    while ((await readWindowState(target)) === 'minimized') {
      if (!noticed) {
        noticed = true;
        options.onNotice?.(
          options.lang === 'de'
            ? 'Das X-Fenster ist minimiert. Der Lauf wartet, bis es wieder offen ist.\n'
            : 'The X window is minimized. The run waits until it is open again.\n',
        );
      }
      if (waited >= limit) throw minimizedError();
      await Promise.race([pause(step), rateStop]);
      waited += step;
      // REV1: the pace interval counts from the real open after the wait.
      options.onMinimizedWait?.(step);
      guard();
    }
    return waited;
  };
  // One guarded status page read: the same navigation, URL check, render
  // wait and sign-in, lock, limit and unknown-page stops for every caller.
  const openStatus = async (id: string, kind: 'post' | 'repost' = 'post') => {
    // Step boundary: no tab outside this run may remain in its window.
    await pages.assertTabs();
    const current = await page();
    await waitWhileMinimized(current);
    try {
      await current.goto(statusUrl(id, options.origin), {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });
    } catch {
      throw new CliError('PLATFORM_CHECK');
    }
    guard();
    if (
      new URL(current.url()).origin !== options.origin ||
      !new URL(current.url()).pathname.endsWith(`/status/${id}`)
    )
      throw new CliError('PLATFORM_CHECK');
    try {
      const state = await Promise.race([
        // REV3: X's not-found text appeared 22 to 47 s after navigation, so
        // a status page waits the whole response bound (30 s by default)
        // for its post, a gone text or a sign-in/limit marker, whichever
        // comes first; markers still stop at once.
        xSelectors.state(
          current,
          id,
          options.statusRenderMs ?? options.responseTimeoutMs,
          kind,
          options.focalSettleMs,
        ),
        rateStop,
        // X-VERIFY-1: a deletion-like request the page sent during the read
        // (aborted by the route guard) stops the read at once.
        targetStop,
      ]);
      guard();
      return { current, state };
    } catch (error) {
      // X-MINIMIZED-1: a render timeout in a minimized window says so.
      if (
        error instanceof CliError &&
        error.code === 'PLATFORM_CHECK' &&
        error.reason === 'render-timeout' &&
        (await readWindowState(current)) === 'minimized'
      )
        throw minimizedError();
      if (
        error instanceof CliError &&
        error.code === 'PLATFORM_CHECK' &&
        error.reason === 'render-timeout' &&
        // Former markup: a timed status link; new markup: any article with
        // a status link (X-UMBAU-1).
        ((await current
          .locator('article[data-testid="tweet"] a[href*="/status/"] time')
          .count()) ||
          (await current.locator('article a[href*="/status/"]').count()))
      )
        throw new CliError(
          'PLATFORM_CHECK',
          undefined,
          undefined,
          'focal-count',
        );
      throw error;
    }
  };
  return {
    abortedHosts,
    rateWindows,
    pages: () => pages.snapshot(),
    mutations: () => mutationRecords.map((record) => ({ ...record })),
    confirmations: () => confirmationRecords.map((record) => ({ ...record })),
    async language() {
      return (await page(false))
        .locator('html')
        .getAttribute('lang')
        .then((value) => value ?? '');
    },
    async showConfirmation(url) {
      await local!.goto(url);
    },
    async account() {
      const current = await page(false);
      if (current.url() === 'about:blank')
        await current.goto(`${options.origin}/home`, {
          waitUntil: 'domcontentloaded',
          timeout: 30_000,
        });
      guard(false);
      const handle = await Promise.race([
        xSelectors.account(
          current,
          Math.min(20_000, options.responseTimeoutMs),
        ),
        rateStop,
      ]);
      // X-NAV-1: only to class a page as the own profile; never recorded.
      accountHandle = handle;
      return handle;
    },
    async inspect(id, kind) {
      return (await openStatus(id, kind)).state;
    },
    async owner(id) {
      const { current, state } = await openStatus(id);
      if (state === 'gone') return { state };
      // X-NEIGHBOUR-1: the author link is read settled, as the focal read
      // in state() is.
      const author = authorFromHref(
        await Promise.race([
          xSelectors.settledFocalLink(
            current,
            id,
            options.statusRenderMs ?? options.responseTimeoutMs,
            options.focalSettleMs,
          ),
          rateStop,
        ]),
        id,
      );
      return { state, author };
    },
    async repostState(id) {
      const { current, state } = await openStatus(id, 'repost');
      if (state === 'gone') return { state, repost: 'unknown' as const };
      return { state, repost: await xSelectors.repostState(current, id) };
    },
    async delete(id, action) {
      guard();
      const current = await page();
      // X-STEPS-1: the step and the time of the click before it, for a
      // content-free diagnostic on a count or hidden stop below.
      let stage: NonNullable<CliError['stepDiagnostic']>['stage'] = 'state';
      let since = Date.now();
      const step = options.stepWaitMs;
      const clicked = () => {
        since = Date.now();
      };
      let target: string, final: Locator;
      try {
        if (
          (await xSelectors.state(
            current,
            id,
            Math.min(20_000, options.responseTimeoutMs),
            action === 'undo-repost' ? 'repost' : 'post',
            options.focalSettleMs,
          )) !== 'present'
        )
          throw new CliError('PLATFORM_CHECK');
        // REV3: an undo names the original post in source_tweet_id; on the
        // measured repost page that is the focal article's single original ID.
        target =
          action === 'undo-repost'
            ? await xSelectors.repostTarget(current, id)
            : id;
        if (action === 'delete-post') {
          stage = 'more';
          await (await xSelectors.more(current, id)).click();
          clicked();
          guard();
          stage = 'menu';
          await (await xSelectors.deleteMenu(current, step)).click();
          clicked();
          stage = 'confirm';
          final = await xSelectors.confirm(current, step);
        } else {
          stage = 'repost';
          await (await xSelectors.repost(current, id, step)).click();
          clicked();
          stage = 'undo';
          final = await xSelectors.undoRepost(current, step);
        }
        // X-MINIMIZED-1 REV1: never press the final control in a minimized
        // window. The wait comes before the answer waiter is armed, so the
        // waiter, the guard and the rate-window check run after it; after a
        // wait the final control must still be the single visible one.
        stage = 'final-recheck';
        if (
          (await waitWhileMinimized(current)) > 0 &&
          ((await final.count()) !== 1 || !(await final.isVisible()))
        )
          throw new CliError('PLATFORM_CHECK', undefined, undefined, 'count');
      } catch (error) {
        if (
          error instanceof CliError &&
          error.code === 'PLATFORM_CHECK' &&
          (error.reason === 'count' || error.reason === 'hidden')
        ) {
          const ms = Math.max(0, Math.round(Date.now() - since));
          const facts = await xSelectors
            .stepFacts(current)
            .catch(() => undefined);
          error.stepDiagnostic = { stage, ms, ...(facts ? { facts } : {}) };
        }
        throw error;
      }
      // X-API-1: the normalized operation, on either API origin and either
      // GraphQL path form (DeleteTweet and deleteTweetMutation alike).
      const operation = normalizeOperation(
        action === 'delete-post' ? 'DeleteTweet' : 'DeleteRetweet',
      );
      const response = current
        .waitForResponse(
          (response) => {
            const call = xApiCall(response.url(), apiOrigins);
            return (
              call?.kind === 'graphql' &&
              // X-UNDO-1: the undo may be named unretweet in any form.
              expectedOperation(operation, call.operation) &&
              response.request().method() === 'POST'
            );
          },
          { timeout: options.responseTimeoutMs },
        )
        .catch(() => null);
      const startingUrl = current.url();
      guard();
      if (
        rateWindows.beforeDeletion(options.now?.().getTime() ?? Date.now())
          .kind !== 'ready'
      )
        throw new CliError(
          'PLATFORM_CHECK',
          undefined,
          undefined,
          'marker-rate-limit',
        );
      expectedMutation = operation;
      expectedTarget = target;
      expectedEntry = id;
      sentShape = null;
      let receipt:
        | { method: string; path: string; status: number; shape: string[] }
        | undefined;
      try {
        try {
          await Promise.race([
            final.click({ timeout: options.responseTimeoutMs }),
            rateStop,
            targetStop,
          ]);
        } catch (error) {
          if (error instanceof CliError) throw error;
          await Promise.race([response, rateStop, targetStop]);
          return { state: 'ambiguous', code: 'CLICK_INTERRUPTED' };
        }
        const answer = await Promise.race([response, rateStop, targetStop]);
        if (wrongTarget) throw new CliError('X_MUTATION_TARGET');
        // X-NAV-1: where the page went after the click, as a closed class.
        const closed = current.isClosed();
        const moved = !closed && current.url() !== startingUrl;
        const where = closed
          ? {}
          : {
              url: urlClass(
                current.url(),
                startingUrl,
                [id, target],
                accountHandle,
              ),
              moved,
            };
        if (!answer || closed) {
          // X-API-1: what left, without values, when no answer matched.
          const sent = sentShape as {
            operation: string;
            keyPaths: string[];
            heldPlanned?: boolean;
            heldOriginal?: boolean;
          } | null;
          noteMutation({
            outcome: 'unanswered',
            operation: sent?.operation ?? null,
            keyPaths: sent?.keyPaths ?? [],
            ...(sent?.heldPlanned === undefined
              ? {}
              : {
                  heldPlanned: sent.heldPlanned,
                  heldOriginal: sent.heldOriginal,
                }),
            ...where,
          });
          return { state: 'ambiguous', code: 'RESPONSE_UNKNOWN' };
        }
        // X-NAV-1: a page that moved after the click can settle deleted only
        // through the answer rule; every other outcome there stays
        // RESPONSE_UNKNOWN, as before, with no toast wait on the new page.
        const unknownIfMoved = (code: string) =>
          moved ? 'RESPONSE_UNKNOWN' : code;
        receipt = {
          method: answer.request().method(),
          path: new URL(answer.url()).pathname,
          status: answer.status(),
          shape: [] as string[],
        };
        let body: unknown;
        try {
          body = await Promise.race([answer.json(), rateStop]);
        } catch {
          guard();
          return {
            state: 'ambiguous',
            code: unknownIfMoved('INVALID_RESPONSE'),
            receipt,
          };
        }
        receipt.shape = bodyShape(body);
        if (
          answer.status() !== 200 ||
          !body ||
          typeof body !== 'object' ||
          Array.isArray(body) ||
          !('data' in body) ||
          'errors' in body
        )
          return {
            state: 'ambiguous',
            code: unknownIfMoved('PLATFORM_RESPONSE'),
            receipt,
          };
        // X-CONFIRM-1: X's own answer confirms when its data names exactly
        // the planned post (an undo: the original); the toast stays the
        // second path, unchanged.
        const answeredAt = Date.now();
        const reading = answerConfirmation(body, target);
        const measure = async (confirmedBy: 'answer' | 'toast' | null) => {
          const facts = await xSelectors
            .confirmationFacts(current)
            .catch(() => undefined);
          noteConfirmation({
            confirmedBy,
            answer: reading,
            ms: Math.max(0, Math.round(Date.now() - answeredAt)),
            ...(facts ?? {}),
            ...where,
          });
        };
        if (reading === 'confirms') {
          // One short read for the diagnostic only; it never decides.
          await xSelectors
            .confirmationLocator(current, action)
            .waitFor({
              state: 'visible',
              timeout: Math.min(X_CONFIRM_READ_MS, options.responseTimeoutMs),
            })
            .catch(() => undefined);
          await measure('answer');
          // REV1: the page's sign-in, lock, limit and warning markers are read
          // as on the toast path (confirmation() begins with check()); a
          // marker ends ambiguous PLATFORM_CHECK with its reason.
          guard();
          await xSelectors.check(current);
          return { state: 'deleted', code: null, receipt };
        }
        if (moved) {
          // X-NAV-1: the answer did not confirm and the page moved; no toast
          // wait on another page.
          await measure(null);
          return { state: 'ambiguous', code: 'RESPONSE_UNKNOWN', receipt };
        }
        try {
          await Promise.race([
            xSelectors.confirmationLocator(current, action).waitFor({
              state: 'visible',
              timeout: options.responseTimeoutMs,
            }),
            rateStop,
          ]);
          guard();
          if (!(await xSelectors.confirmation(current, action))) {
            await measure(null);
            return {
              state: 'ambiguous',
              code: 'CONFIRMATION_MISSING',
              receipt,
            };
          }
        } catch (error) {
          if (error instanceof CliError) throw error;
          await measure(null);
          return { state: 'ambiguous', code: 'CONFIRMATION_MISSING', receipt };
        }
        await measure('toast');
        return { state: 'deleted', code: null, receipt };
      } catch (error) {
        const stop =
          error instanceof CliError ? error : new CliError('RUN_STOPPED');
        return {
          state: 'ambiguous',
          code: stop.code,
          ...(receipt ? { receipt } : {}),
          stop,
        };
      } finally {
        expectedMutation = null;
        expectedTarget = null;
        expectedEntry = null;
      }
    },
    async flush() {
      await Promise.all([...pending]);
      await pages.flush();
      guard(false);
    },
    endPages() {
      // After the run the window is the person's again.
      pages.dispose();
    },
    async close() {
      pages.dispose();
      await context.close();
    },
  };
}

export async function productionDriver(options: {
  profile: string;
  executablePath: string;
  signal?: AbortSignal;
  onClosed?(): void;
  confirmationOrigin?: string;
  onLaunched?(close: () => Promise<void>, closed?: Promise<void>): void;
  onOwnedWindow?(window: OwnedWindow): void;
  record(request: BrowserRequest): Promise<void>;
  windowPlacement?: WindowPlacement;
  desktop?: boolean;
  now?: () => Date;
  onRateLimit?: () => void;
  onWindow?: (url: string, headers: Record<string, string>) => void;
  /** X-MINIMIZED-1: the minimized-window notice. */
  onNotice?: (text: string) => void;
  onMinimizedWait?: (ms: number) => void;
  lang?: 'en' | 'de';
}): Promise<BrowserDriver> {
  const context = await launchRunBrowser(
    options.profile,
    options.executablePath,
    options.windowPlacement,
  );
  options.onLaunched?.(() => context.close(), browserClosed(context));
  context.once('close', () => options.onClosed?.());
  const driver = await pageDriver({
    context,
    origin: X_ORIGIN,
    allowedOrigins: X_ALLOWED_HOSTS.map((host) => `https://${host}`),
    confirmationOrigin: options.confirmationOrigin,
    ...X_PRODUCTION_TIMEOUTS,
    signal: options.signal,
    record: (request) => options.record(request),
    desktop: options.desktop,
    onOwnedWindow: options.onOwnedWindow
      ? (window) => options.onOwnedWindow?.(window)
      : undefined,
    now: options.now,
    onRateLimit: options.onRateLimit,
    onWindow: options.onWindow,
    onNotice: options.onNotice,
    onMinimizedWait: options.onMinimizedWait,
    lang: options.lang,
  });
  return {
    ...driver,
    async close() {
      driver.endPages?.();
      // Keep the visible platform page for the person's inspection. No more
      // clicks, server or workspace access occur while waiting for that close.
      await waitForBrowserClose(context);
    },
  };
}
