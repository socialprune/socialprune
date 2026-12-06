import type { BrowserContext, Request } from 'playwright-core';
import { browserClosed, captureOwnedWindow } from '../owned-window.ts';
import type {
  BrowserRun,
  BrowserProfileReport,
  InstagramContext,
} from '@socialprune/core';
import { InstagramContextWriter } from '@socialprune/core/workspace/instagram-context-writer';
import { SQLiteStore } from '../../workspace/sqlite-store.ts';
import { CliError } from '../../cli/errors.ts';
import { instagramWarningKind } from './warning.ts';
import { startConfirmation } from '../confirmation.ts';
import {
  validateProfile,
  profileInUse,
  profileSnapshot,
  extensionsChanged,
  changedProfileFiles,
  writeExtensionReport,
} from '../profile.ts';
import type { ProfileSnapshot } from '../profile.ts';
import { profileWarning, EXTENSION_NOTICE } from '../copy.ts';
import { CONTEXT_STEPS, contextEnd, contextFailure } from './copy.ts';
import { planContext, contextSummary, canaryRows, ownerName } from './plan.ts';
import type { ContextPlan } from './plan.ts';
import { validateContextOrder } from './order.ts';
import type { ContextOrder } from './order.ts';
import {
  ContextStop,
  ContextStepReportSchema,
  stopDetails,
  stopDetailText,
  AccountReadbackSchema,
  accountClass,
  RuntimeReportSchema,
  RunMemorySchema,
  combineRunMemory,
  PageRecyclingSchema,
  PostRetriesSchema,
  errorClass,
  keyPaths,
  pairedCode,
  contextCause,
  ContextCauseSchema,
} from './report.ts';
import type {
  AccountClass,
  ContextCauseStage,
  RuntimeReport,
} from './report.ts';
import {
  productionContext,
  loadList,
  openCandidate,
  reopenCandidate,
  postReopenTarget,
  confirmOnPost,
} from './driver.ts';
import type { ContextDependencies } from './driver.ts';
import { pageAnswers, capturePost, writeStructure } from './capture.ts';
import {
  guardInstagramNetwork,
  observeContextRuntime,
  observePageMemory,
  COMMENTS_PATH,
} from './network.ts';
import type { ImageCounts } from './network.ts';
import { imageClassifier } from './image-filter.ts';
import { PostNotReady } from './post-open.ts';
import {
  listConfirmation,
  NO_ROW_WIDEN_DAYS,
  noRowDecision,
  noRowNext,
  observedPost,
} from './matching.ts';
import { PostReadShape } from './report.ts';
import {
  HUMAN_STEP_EXTRA_MS,
  HumanInput,
  useHumanInput,
} from './human-input.ts';
import type { HumanCounts } from './human-input.ts';
import {
  instagramDailyCount,
  CONTEXT_PACE,
  contextPace,
  paceSummary,
  paceText,
} from './pace.ts';
import { LimitSignals } from './signals.ts';
import { dateInZone } from '../pace.ts';
import { uncheckedSettlement } from '@socialprune/core';
import { postObjects } from './answers.ts';
import {
  answerMedia,
  canaryUnchecked,
  imageNotApplicable,
  automaticCanaryCheck,
  automaticReadbackCheck,
  compareSources,
  canaryAudit,
  imageDiagnostic,
} from './canary.ts';
import type { CanaryCheck } from './canary.ts';
import { chooseMediaSource } from './media-source.ts';
import {
  CLICK_NAMES,
  POST_SCROLL_ACTION,
  postAddress,
  checkPage,
  outsideProfilePaths,
} from './selectors.ts';
import {
  PostOpenRetries,
  POST_REOPEN_WAIT_MS,
  RepeatedListResult,
} from './retry.ts';
import type { PostRetry } from './report.ts';
import type { RowReadCounts } from './selectors.ts';
import { listFreshness } from './list-freshness.ts';
import { commentLikes } from './likes.ts';
import {
  commentReplies,
  captureRepliesForMode,
  ReplyReadFailure,
  ReplyDeferred,
  replyScopeDiagnostic,
} from './replies.ts';
/** DEFER-1: consecutive non-rendering reply steps before the run stops. */
export const DEFERRED_STOP_AFTER = 3;
import { refreshOutcome } from './refresh.ts';
import { replySetReport } from './replies-answer.ts';
import { navigateList } from './driver.ts';
import { setTimeout as retryPoll } from 'node:timers/promises';
import { contextPages } from './pages.ts';
import { launchRunBrowser } from '../launch.ts';
import type { WindowPlacement } from '../launch.ts';
import { entryView } from '../run-session.ts';
import type { RunSession } from '../run-session.ts';
import { pageRecycleDue, PAGE_RECYCLE_INTERVAL } from './recycle.ts';
import {
  stepDeadline,
  readingStepBudget,
  postReadingBudget,
} from './step-deadline.ts';
import {
  automaticRun,
  unattendedWaitBudget,
  AutomaticRunEvidenceSchema,
  runWaitTrace,
} from './automatic-run.ts';
import type { RunPhase } from './automatic-run.ts';
import type { ReplyScopeDiagnostic } from './report.ts';

export interface ContextOptions {
  session?: RunSession;
  windowPlacement?: WindowPlacement;
  store: SQLiteStore;
  plan: ContextPlan;
  workspace: string;
  profile: string;
  executablePath: string;
  list: string;
  include: ReadonlySet<string>;
  exclude?: ReadonlySet<string>;
  limit: number;
  order?: ContextOrder;
  signal: AbortSignal;
  lang: 'en' | 'de';
  now(): Date;
  notice(text: string): void;
}
export async function runContextWithDependencies(
  options: ContextOptions,
  deps: ContextDependencies,
) {
  if (options.plan.refreshReplies && !options.order)
    throw new CliError('CONTEXT_ORDER_INVALID');
  validateContextOrder(
    options.order,
    options.plan.handle,
    options.plan.canary,
    Boolean(options.plan.refreshLikes),
    Boolean(options.plan.refreshReplies),
  );
  if (
    options.plan.diagnosticControl &&
    (options.order?.value.listDiagnostic !== true || options.limit !== 1)
  )
    throw new CliError('CONTEXT_ORDER_INVALID');
  const pace = contextPace(options.order, options.plan.canary, {
    ...CONTEXT_PACE,
    ...deps.pace,
  });
  const limitSignals = new LimitSignals();
  const postRetries = new PostOpenRetries();
  let activeReady: { postMs: number } | undefined;
  // POST-READY-1: the step whose row press is open, and that press's time.
  let activePostOpen: Record<string, unknown> | undefined;
  let pressedAt: number | undefined;
  let accountBeforeClass: AccountClass | undefined;
  let accountAfterClass: AccountClass = 'absent';
  deps = {
    ...deps,
    postPressed: (at) => {
      if (activeReady) pressedAt = at;
    },
    postOpenObserved: (value) => {
      if (activePostOpen) activePostOpen['postOpen'] = value;
    },
    navigated: (kind, elapsed) => {
      limitSignals.navigated(kind, elapsed);
      if (kind === 'post' && activeReady)
        activeReady.postMs = Math.max(0, Math.round(elapsed));
    },
    accountObserved: (value) => {
      accountBeforeClass ??= value;
      accountAfterClass = value;
    },
  };
  if (
    (
      await planContext(
        options.store,
        options.plan.accountKey,
        options.include,
        options.exclude,
        Boolean(options.plan.refreshLikes),
        Boolean(options.plan.refreshReplies),
        options.plan.diagnosticControl,
      )
    ).hash !== options.plan.hash
  )
    throw new CliError('STALE_PLAN');
  await validateProfile(options.profile, 'instagram');
  if (await profileInUse(options.profile))
    throw new CliError('PROFILE_INVALID');
  const before = await profileSnapshot(options.profile),
    summary = contextSummary(
      options.plan,
      options.lang,
      pace,
      options.order?.value.humanInput === true,
    );
  const confirmation = await (
    options.session?.confirmation ??
    ((initial) => startConfirmation(initial, deps.port))
  )({
    platform: 'instagram',
    lang: options.lang,
    phase: options.order ? 'running' : 'start',
    expectedHandle: options.plan.handle,
    warning: summary.warning,
    profileWarning:
      profileWarning(options.plan.handle, options.lang) +
      ' ' +
      CONTEXT_STEPS[options.lang] +
      ' ' +
      EXTENSION_NOTICE[options.lang] +
      ' ' +
      paceText(pace, options.lang),
    planned: summary.planned,
    marked: summary.marked,
    bulk: 0,
    estimateMs: summary.estimateMs,
    list: options.list,
    rows: options.plan.rows.slice(0, 20).map(({ item, marked }) => ({
      itemId: item.id,
      date: item.createdAt,
      firstLine: item.text.split(/[\r\n]/, 1)[0],
      owner: item.reference.ownerHandle,
      marked,
    })),
    completed: 0,
    result: options.plan.refreshReplies
      ? options.lang === 'de'
        ? 'Dieser Lauf ergänzt nur die Antworten unter bereits bestätigten Kommentaren.'
        : 'This run only adds replies under already confirmed comments.'
      : options.plan.refreshLikes
        ? options.lang === 'de'
          ? 'Dieser Lauf ergänzt nur die Likes bereits bestätigter Kommentare. Frühere Bestätigungen bleiben unverändert.'
          : 'This run only adds likes to already confirmed comments. Earlier confirmations stay unchanged.'
        : options.lang === 'de'
          ? 'Dieser Lauf liest nur. Die erste Stichprobe endet vor einem vollständigen Lauf.'
          : 'This run only reads. The first canary ends before a full run.',
  });
  const writer = new InstagramContextWriter(options.store),
    runId = crypto.randomUUID();
  const freshness = listFreshness();
  const report: {
    steps: unknown[];
    confirmations: { post: number; list: number };
    stop?: ReturnType<typeof stopDetails>;
    cause?: ReturnType<typeof contextCause>;
    readback?: unknown;
    abortedHosts?: Record<string, number>;
    finalization?: { stage: string; stop: ReturnType<typeof stopDetails> }[];
    pace: ReturnType<typeof paceSummary>;
    limits?: ReturnType<LimitSignals['summary']>;
    pages?: ReturnType<ReturnType<typeof contextPages>['snapshot']>;
    tabChecks?: {
      step: number;
      tabs: number;
      remainingNonOwned: number | null;
    }[];
    windowPlacement?: WindowPlacement | null;
    rows: { emptySkipped: number; otherName: number; imageOnlySkipped: number };
    // DEFER-1: steps whose reply click showed a page that renders no frames.
    deferred: { notRendered: number; consecutiveMax: number };
    // CHECK-SKIP-1: canary steps the page's own answer could not check.
    canaryUnchecked: number;
    // RETAIN-1: comments settled as list-repeated after their fresh read.
    listRepeated: number;
    // REQ-1: run totals of aborted and loaded image downloads.
    images?: ImageCounts;
    // HUMAN-1: whether the written order asked for it, and its run totals.
    humanInput: boolean;
    humanInputTotals?: HumanCounts;
    runtime: RuntimeReport;
    retries: ReturnType<PostOpenRetries['summary']>;
    memory?: ReturnType<ReturnType<typeof observePageMemory>['summary']>;
    phases?: RunPhase[];
    runDeadline?: { phase: RunPhase; budgetMs: number; elapsedMs: number };
    automaticWaits?: {
      phase: RunPhase;
      expectedMs: number;
      budgetMs: number;
    }[];
    recycling: {
      intervalSteps: 20;
      count: number;
      events: {
        afterStep: number;
        nextStep: number;
        reason: 'step-interval';
        checks: 'next-list';
      }[];
    };
  } = {
    steps: [],
    confirmations: { post: 0, list: 0 },
    retries: { used: 0, entries: [] },
    pace: paceSummary(pace),
    rows: { emptySkipped: 0, otherName: 0, imageOnlySkipped: 0 },
    deferred: { notRendered: 0, consecutiveMax: 0 },
    canaryUnchecked: 0,
    listRepeated: 0,
    humanInput: false,
    recycling: { intervalSteps: PAGE_RECYCLE_INTERVAL, count: 0, events: [] },
    runtime: {
      pageCrashes: 0,
      browserDisconnects: 0,
      unexpectedPageCloses: 0,
      browserObserved: false,
      observationFailed: false,
      events: [],
    },
  };
  // A run whose window renders nothing would walk the whole plan blind.
  let deferredInRow = 0,
    stepDeferred = false;
  const countDeferred = () => {
    stepDeferred = true;
    report.deferred.notRendered++;
    deferredInRow++;
    report.deferred.consecutiveMax = Math.max(
      report.deferred.consecutiveMax,
      deferredInRow,
    );
  };
  const checks: CanaryCheck[] = [];
  const checkedAttempts = new Map<string, CanaryCheck>();
  const checkedItemIds: string[] = [];
  // IMAGE-4: checked items whose image field was not applicable.
  const imageNotApplicableIds: string[] = [];
  const chosen = options.plan.canary
    ? canaryRows(options.plan)
    : options.plan.rows;
  const automatic = Boolean(
    options.order &&
    options.plan.canary &&
    (!options.plan.refreshReplies || options.order.value.acceptCanary),
  );
  let repliesAnswerChecked = true;
  // REPLY-SET-2: incomplete sets read in this run; never canary confirmations.
  let unconfirmedReads = 0;
  let context: BrowserContext | undefined,
    network: Awaited<ReturnType<typeof guardInstagramNetwork>> | undefined;
  let pages: ReturnType<typeof contextPages> | undefined;
  let runtime: ReturnType<typeof observeContextRuntime> | undefined;
  let memory: ReturnType<typeof observePageMemory> | undefined;
  let activeStep: Record<string, unknown> | undefined;
  const retiredMemory: ReturnType<
    ReturnType<typeof observePageMemory>['summary']
  >[] = [];
  const memorySummary = () =>
    combineRunMemory([...retiredMemory, ...(memory ? [memory.summary()] : [])]);
  const sampleMemory = async () => {
    if (!memory || !activeStep) return;
    const step = activeStep;
    activeStep = undefined;
    step.memory = await memory.sample();
    report.memory = memorySummary();
  };
  let began = false,
    stopped = false,
    closed = false,
    completed = 0,
    steps = 0,
    commentsTried = 0,
    error: unknown;
  let endReason: NonNullable<BrowserRun['endReason']> = 'done',
    accountBefore: string | null = null,
    accountAfter: string | null = null;
  let pendingAttempt: string | undefined;
  let deletionWarning: BrowserRun['instagramWarning'];
  const deletionWarningWrites = new Set<Promise<void>>();
  let stage: ContextCauseStage = 'run';
  let reading: ReturnType<typeof stepDeadline> | undefined;
  let deadlineClose: Promise<void> | undefined;
  const unattended = options.order?.value.acceptCanary === true;
  const waitTrace = runWaitTrace();
  const auto = automaticRun(unattended, (phase, budgetMs, elapsedMs) => {
    waitTrace.expire();
    waits.abort();
    report.runDeadline = { phase, budgetMs, elapsedMs };
    const step = report.steps.at(-1) as Record<string, unknown> | undefined;
    if (step) step['result'] = 'run-wait-deadline';
    // Abort only this run's browser to settle late Playwright calls.
    if (context) waitTrace.event('watchdog-close-request');
    void context?.close().catch(() => {});
  });
  let lastPhase: RunPhase | undefined;
  const phase = (value: RunPhase, expectedMs = 0) => {
    auto.phase(value, unattendedWaitBudget(expectedMs, deps.responseMs));
    waitTrace.phase(value);
    if (value !== lastPhase) {
      options.notice(`Phase: ${value}\n`);
      lastPhase = value;
    }
    const phases = (report.phases ??= []);
    if (phases.length < 1000 && phases.at(-1) !== value) phases.push(value);
    if (['pace-wait', 'batch-pause', 'reopen-wait'].includes(value)) {
      const budgetMs = unattendedWaitBudget(expectedMs, deps.responseMs);
      options.notice(
        `Wait: ${value}; expectedMs=${Math.round(expectedMs)}; deadlineMs=${Math.round(budgetMs)}\n`,
      );
      const records = (report.automaticWaits ??= []);
      if (records.length < 1000)
        records.push({
          phase: value,
          expectedMs: Math.round(expectedMs),
          budgetMs: Math.round(budgetMs),
        });
    }
  };
  const confirmationWait = (action: 'start' | 'continue' | 'matches') => {
    if (unattended)
      throw new ContextStop('CANARY_CHECK_FAILED', 'canary-auto-undecided');
    phase('confirmation-wait');
    return confirmation.wait(action);
  };
  const recordCause = (caught: unknown, at: ContextCauseStage) => {
    if (!(caught instanceof CliError) && !report.cause)
      report.cause = contextCause(caught, runId, at, steps);
  };
  const profileNames: string[] = [];
  // REQ-1: each step's live image counter, merged when the report is written.
  const imageCountsByStep = new WeakMap<object, ImageCounts>();
  let stepImages: ImageCounts | undefined;
  // HUMAN-1: the same binding for the step's input counts.
  const humanCountsByStep = new WeakMap<object, HumanCounts>();
  let stepHuman: HumanCounts | undefined;
  const countImages = (step: object) => {
    if (stepImages && !imageCountsByStep.has(step))
      imageCountsByStep.set(step, stepImages);
    if (stepHuman && !humanCountsByStep.has(step))
      humanCountsByStep.set(step, stepHuman);
  };
  let cancel!: () => void;
  const cancelled = new Promise<false>((resolve) => {
    cancel = () => resolve(false);
  });
  const waits = new AbortController();
  let networkFailure: ContextStop | undefined;
  let interrupt!: () => void;
  const interrupted = new Promise<void>((resolve) => {
    interrupt = resolve;
  });
  const stop = () => {
    stopped = true;
    waits.abort();
    cancel();
  };
  confirmation.onStop(stop);
  options.signal.addEventListener('abort', stop, { once: true });
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  const guard = () => {
    if (networkFailure) throw networkFailure;
    auto.check();
    reading?.check();
    network?.check();
    pages?.check();
    if (closed) throw new ContextStop('PLATFORM_CHECK', 'browser-closed');
    if (stopped || options.signal.aborted)
      throw new ContextStop('CANCELLED', 'stopped');
  };
  const sleep = deps.sleep.bind(deps);
  const pause = async (ms: number) => {
    try {
      await Promise.race([sleep(ms, waits.signal), cancelled, interrupted]);
    } catch (caught) {
      guard();
      throw caught;
    }
    guard();
  };
  deps = { ...deps, sleep: (ms) => pause(ms) };
  // HUMAN-1: in-step waits go through the run's own guarded pause.
  const human =
    options.order?.value.humanInput === true
      ? new HumanInput(deps.random ?? Math.random, (ms) => pause(ms))
      : undefined;
  const stepBudget = (ms: number) => (human ? ms + HUMAN_STEP_EXTRA_MS : ms);
  const checkpoint = async (checkTabs = false) => {
    waitTrace.checkpoint('guard');
    guard();
    if (pages && checkTabs) {
      waitTrace.checkpoint('guard');
      await pages.assertTabs();
      (report.tabChecks ??= []).push({
        step: steps,
        tabs: pages.counts.targetTabs,
        remainingNonOwned: pages.counts.remainingNonOwned,
      });
    }
    waitTrace.checkpoint('profile-snapshot');
    const snapshot = await profileSnapshot(options.profile);
    waitTrace.checkpoint('extensions-check');
    if (extensionsChanged(before, snapshot))
      throw new ContextStop(
        options.order && options.plan.canary
          ? 'CANARY_CHECK_FAILED'
          : 'PLATFORM_CHECK',
        'extensions-added',
      );
    waitTrace.checkpoint('complete');
  };
  const platformStop = (caught: ContextStop) => {
    const kind = instagramWarningKind(caught);
    if (kind && !deletionWarning)
      deletionWarning = {
        kind,
        at: options.now().toISOString(),
        zone: options.plan.timeZone,
      };
    if (kind && began && deletionWarning) {
      const writing = options.store
        .browserOutcomeWriter()
        .recordXWarning(
          runId,
          deletionWarning.at,
          deletionWarning.zone,
          deletionWarning.kind,
          'instagram',
        );
      deletionWarningWrites.add(writing);
      void writing.then(
        () => deletionWarningWrites.delete(writing),
        (caught: unknown) => {
          deletionWarningWrites.delete(writing);
          error ??= caught;
        },
      );
    }
    networkFailure ??= caught;
    waits.abort();
    interrupt();
    network?.stop(caught);
  };
  let answers: ReturnType<typeof pageAnswers> | undefined;
  let postRequests:
    ReturnType<NonNullable<typeof network>['beginPostRequests']> | undefined;
  let answerReport: (() => void) | undefined;
  let observedAfter: ProfileSnapshot | undefined;
  let observedReport: BrowserProfileReport | null = null;
  const rejectIncomplete = () => {
    if (automatic) throw new ContextStop('CANARY_CHECK_FAILED', 'canary-check');
  };
  const assertAutomaticCanary = async () => {
    if (options.plan.refreshReplies) {
      if (
        !automatic ||
        completed - unconfirmedReads !== 5 ||
        checkedItemIds.length !== 5 ||
        !repliesAnswerChecked
      )
        throw new ContextStop('CANARY_CHECK_FAILED', 'canary-check');
      return;
    }
    if (!automatic || completed !== 5 || checkedAttempts.size !== 5)
      throw new ContextStop('CANARY_CHECK_FAILED', 'canary-check');
    await options.store.read(async (tx) => {
      const attempts = [];
      for await (const attempt of tx.browserAttempts.iterate())
        if (attempt.runId === runId) attempts.push(attempt);
      const sends = attempts.filter((attempt) => attempt.state === 'sending');
      const settled = attempts.filter((attempt) => attempt.settles !== null);
      if (
        sends.length > 15 ||
        sends.length !== settled.length ||
        attempts.length !== sends.length + settled.length ||
        settled.filter((attempt) => attempt.state === 'confirmed').length !== 5
      )
        throw new ContextStop('CANARY_CHECK_FAILED', 'canary-check');
      const ids = new Set<string>();
      for (const send of sends) {
        const settlements = attempts.filter(
            (attempt) => attempt.settles === send.attemptId,
          ),
          check = checkedAttempts.get(send.attemptId);
        if (
          !send.itemId ||
          send.action !== 'confirm-comment' ||
          send.settles !== null ||
          ids.has(send.itemId) ||
          !chosen.some(({ item }) => item.id === send.itemId) ||
          settlements.length !== 1 ||
          settlements[0]!.action !== 'confirm-comment' ||
          settlements[0]!.itemId !== send.itemId ||
          (settlements[0]!.state !== 'confirmed' &&
            settlements[0]!.state !== 'unavailable' &&
            settlements[0]!.state !== 'unconfirmed' &&
            settlements[0]!.state !== 'not-listed' &&
            !uncheckedSettlement(settlements[0]!))
        )
          throw new ContextStop('CANARY_CHECK_FAILED', 'canary-check');
        if (settlements[0]!.state === 'confirmed') {
          const record = await tx.instagramContext.get(send.itemId);
          if (
            !check ||
            !record ||
            record.runId !== runId ||
            record.attemptId !== send.attemptId
          )
            throw new ContextStop('CANARY_CHECK_FAILED', 'canary-check');
          automaticCanaryCheck(check);
        } else if (check)
          throw new ContextStop('CANARY_CHECK_FAILED', 'canary-check');
        ids.add(send.itemId);
      }
    });
  };
  try {
    await auto.run(async () => {
      stage = 'run-start';
      phase('run-start');
      options.session?.before(before, null);
      options.notice(summary.warning + '\n');
      const start = options.order
        ? Promise.resolve(true)
        : confirmationWait('start');
      // Launch itself can resume signed-in pages. Give their guarded requests a
      // durable run identity before opening the context, not after manual Start.
      await options.store.read(async (tx) => {
        for await (const run of tx.browserRuns.iterate())
          if (run.accountKey === options.plan.accountKey && !run.endedAt) {
            if (!run.ownerPid) throw new CliError('WORKSPACE_BUSY');
            let alive = true;
            try {
              process.kill(run.ownerPid, 0);
            } catch (caught) {
              if (
                caught &&
                typeof caught === 'object' &&
                'code' in caught &&
                caught.code === 'ESRCH'
              )
                alive = false;
            }
            if (alive) throw new CliError('WORKSPACE_BUSY');
          }
      });
      await options.store
        .browserOutcomeWriter()
        .recover(options.plan.accountKey, options.now().toISOString());
      await writer.startRun({
        runId,
        accountKey: options.plan.accountKey,
        planHash: options.plan.hash,
        startedAt: options.now().toISOString(),
        canary: options.plan.canary,
        ownerPid: process.pid,
      });
      options.store
        .browserOutcomeWriter()
        .bindXWarningProfile(options.profile, 'instagram');
      began = true;
      if (options.order)
        await options.store
          .browserOutcomeWriter()
          .recordContextOrder(runId, options.order.sha256);
      stage = 'browser-launch';
      phase('browser-launch');
      context = await deps.launch(options.profile, options.executablePath);
      if (auto.expired) {
        void context.close().catch(() => {});
        auto.check();
      }
      stage = 'browser-setup';
      phase('browser-setup');
      runtime = observeContextRuntime(
        context,
        () => ({ step: steps, stage }),
        (event) => {
          if (event !== 'page-crash') waitTrace.event(event);
        },
      );
      options.session?.browser(() => {
        runtime?.closing();
        return context!.close();
      }, browserClosed(context));
      network = await guardInstagramNetwork(
        context,
        options.session ? '' : new URL(confirmation.url).origin,
        (value) => options.store.browserOutcomeWriter().request(runId, value),
        deps.policy,
        limitSignals,
        platformStop,
        (page) => (pages ? pages.allowed(page) : Promise.resolve(true)),
      );
      // REQ-1: every reading, canary, refresh and diagnostic run skips the
      // image downloads it never uses; the answer in use classifies them.
      network.filterImages(imageClassifier(() => answers?.bodies ?? []));
      report.images = network.imageTotals;
      // HUMAN-1: only under a written order that asks for it.
      if (human) {
        useHumanInput(context, human);
        report.humanInput = true;
        report.humanInputTotals = human.totals;
      }
      pages = contextPages(context, platformStop);
      report.pages = pages.counts;
      report.windowPlacement = options.windowPlacement ?? null;
      context.once('close', () => {
        closed = true;
        cancel();
      });
      // Natural close-selection leaves this fresh sole owned page selected.
      // Never reuse an inherited tab, even when its URL is still about:blank.
      let page = await pages.startupPage();
      runtime.own(page);
      const local = await pages.newPage();
      runtime.own(local);
      if (options.session?.ownedWindow) {
        try {
          options.session.ownedWindow(await captureOwnedWindow(context, local));
        } catch {
          console.error('OWNED_WINDOW_UNAVAILABLE');
        }
      }
      await network.flush();
      guard();
      await context.setOffline(false);
      if (!options.session) await local.goto(confirmation.launchUrl);
      options.notice(`Confirmation: ${confirmation.url}\n`);
      stage = 'start';
      if (
        !(await Promise.race([start, cancelled, interrupted.then(() => false)]))
      ) {
        guard();
        throw new ContextStop('CANCELLED', 'stopped');
      }
      guard();
      if (unattended) confirmation.update({ phase: 'running' });
      if (
        (
          await planContext(
            options.store,
            options.plan.accountKey,
            options.include,
            options.exclude,
            Boolean(options.plan.refreshLikes),
            Boolean(options.plan.refreshReplies),
            options.plan.diagnosticControl,
          )
        ).hash !== options.plan.hash
      )
        throw new CliError('STALE_PLAN');
      stage = 'checkpoint';
      phase('checkpoint');
      await checkpoint(true);
      // Confirmation stays in the background; only the selected reader recycles.
      memory = observePageMemory(page);
      answers = pageAnswers(page, deps.policy);
      const day = dateInZone(options.now(), options.plan.timeZone),
        prior = await instagramDailyCount(
          options.store,
          options.plan.accountKey,
          options.now(),
          options.plan.timeZone,
        );
      let used = prior.used,
        last = prior.last,
        batch = prior.used ? ((prior.used - 1) % pace.batch) + 1 : 0;
      const controls = options.session?.controls;
      let lastRecycleAt = 0;
      const resumeChecks = async () => {
        // The next counted, paced list step verifies account and language before
        // opening a post. Resume itself must not navigate an uncounted page.
        stage = 'checkpoint';
        await checkpoint();
      };
      const boundaryWait = async (ms: number, kind: RunPhase = 'pace-wait') => {
        phase(kind, ms);
        if (controls) {
          await Promise.race([
            controls.delay(
              ms,
              (duration, localSignal) =>
                sleep(duration, AbortSignal.any([waits.signal, localSignal])),
              resumeChecks,
              waits.signal,
              (remaining, next) => options.session?.waiting(remaining, next),
            ),
            interrupted,
          ]);
          guard();
        } else await pause(ms);
      };
      const max = Math.min(
        options.limit,
        options.order?.value.maxSteps ?? 600,
        Math.max(0, pace.perDay - prior.used),
      );
      // RETRY-2: raw-timeout reopens belong to main reading runs only.
      const diagnosticRun =
        Boolean(options.plan.diagnosticControl) ||
        options.order?.value.listDiagnostic === true ||
        options.order?.value.replyDiagnostic === true;
      const waitToReopen = async (retry: PostRetry) => {
        reading?.clear();
        phase('reopen-wait', POST_REOPEN_WAIT_MS);
        guard();
        await checkPage(page);
        await checkpoint();
        stage =
          retry.stage === 'list' || retry.stage === 'list-raw'
            ? 'list-read'
            : 'post-open';
        const startedWait = options.now().getTime();
        const watcher = new AbortController();
        const checkWaitingPage = async () => {
          guard();
          await checkPage(page);
          if (
            new URL(page.url()).pathname.replace(/\/$/, '') === COMMENTS_PATH
          ) {
            const value = accountClass(
              options.plan.handle,
              await outsideProfilePaths(page),
            );
            accountAfterClass = value;
            if (value !== 'expected')
              throw new ContextStop('ACCOUNT_MISMATCH', 'account-changed');
          }
        };
        let crash!: () => void;
        const crashed = new Promise<never>((_resolve, reject) => {
          crash = () => {
            const failure = new Error();
            failure.name = 'PageCrashedError';
            reject(failure);
          };
          page.once('crash', crash);
        });
        const watch = (async () => {
          for (;;) {
            await retryPoll(250, undefined, { signal: watcher.signal });
            await checkWaitingPage();
          }
        })();
        options.session?.update({
          phase: 'running',
          remainingMs: POST_REOPEN_WAIT_MS,
          until: new Date(
            options.now().getTime() + POST_REOPEN_WAIT_MS,
          ).toISOString(),
        });
        try {
          await Promise.race([
            boundaryWait(POST_REOPEN_WAIT_MS, 'reopen-wait'),
            watch,
            crashed,
          ]);
          await checkWaitingPage();
          await checkpoint();
        } finally {
          retry.waitedMs = Math.max(
            0,
            Math.round(options.now().getTime() - startedWait),
          );
          watcher.abort();
          page.off('crash', crash);
          // Promise.race already observes a later rejection from the watcher.
        }
      };
      outer: for (const row of chosen) {
        if (options.plan.canary && completed - unconfirmedReads === 5) break;
        if (steps >= max) {
          rejectIncomplete();
          if (used >= pace.perDay) endReason = 'daily-cap';
          break;
        }
        if (
          used >= pace.perDay ||
          dateInZone(options.now(), options.plan.timeZone) !== day
        ) {
          rejectIncomplete();
          endReason = 'daily-cap';
          break;
        }
        stage = 'checkpoint';
        await checkpoint();
        if (
          pageRecycleDue(
            steps,
            lastRecycleAt,
            options.plan.canary,
            pendingAttempt !== undefined,
          )
        ) {
          await sampleMemory();
          postRequests?.close();
          postRequests = undefined;
          answerReport = undefined;
          await answers.flush(deps.responseMs);
          answers.dispose();
          await memory.dispose();
          retiredMemory.push(memory.summary());
          runtime.forget(page);
          page = await pages.resetRenderer(page, deps.responseMs);
          runtime.own(page);
          memory = observePageMemory(page);
          answers = pageAnswers(page, deps.policy);
          lastRecycleAt = steps;
          report.recycling.count++;
          report.recycling.events.push({
            afterStep: steps,
            nextStep: steps + 1,
            reason: 'step-interval',
            checks: 'next-list',
          });
          PageRecyclingSchema.parse(report.recycling);
          report.memory = memorySummary();
          await checkpoint(true);
        }
        options.session?.entry(
          entryView(
            row.item,
            options.plan.refreshReplies
              ? 'refresh-comment-replies'
              : options.plan.refreshLikes
                ? 'refresh-comment-likes'
                : 'confirm-comment',
          ),
        );
        const attemptId = crypto.randomUUID();
        stage = 'attempt';
        phase('attempt');
        if (!options.plan.diagnosticControl)
          await writer.sending({
            runId,
            attemptId,
            itemId: row.item.id,
            at: options.now().toISOString(),
            refreshLikes: options.plan.refreshLikes,
            refreshReplies: options.plan.refreshReplies,
          });
        pendingAttempt = options.plan.diagnosticControl ? undefined : attemptId;
        let settled = false;
        let lastUnconfirmed:
          'owner' | 'time' | 'text' | 'several' | 'not-shown' = 'not-shown';
        let reopening: ReturnType<PostOpenRetries['begin']> = null;
        let reopenTarget: string | null = null;
        // RETAIN-1: the first read's entry while this comment's single fresh
        // read is pending, and the fresh read's own entry for its step report.
        type RepeatedResult = {
          freshRead: boolean;
          outcome: 'candidates' | 'list-repeated' | 'other';
        };
        let repeatedRead: RepeatedResult | null = null;
        let freshResult: RepeatedResult | null = null;
        // B2.4: the first read of a no-row comment while its single widened
        // re-read is pending; counts only.
        let widenRead: { rows: number; filterMatched: boolean } | null = null;
        const settleFresh = (outcome: RepeatedResult['outcome']) => {
          if (!repeatedRead) return;
          repeatedRead.outcome = outcome;
          freshResult = { freshRead: true, outcome };
          repeatedRead = null;
        };
        let abortOuter = false;
        const reportStart = report.steps.length;
        reading = stepDeadline((elapsedMs, budgetMs) => {
          waits.abort();
          const step = (
            report.steps.length > reportStart
              ? report.steps.at(-1)
              : { result: 'step-deadline', confirmed: false }
          ) as Record<string, unknown>;
          if (!report.steps.includes(step)) {
            countImages(step);
            report.steps.push(step);
          }
          step['result'] = 'step-deadline';
          const stages = [
            'attempt',
            'checkpoint',
            'list-read',
            'post-open',
            'post-read',
            'capture',
            'answers',
            'compare',
            'canary-check',
            'settlement',
            'other',
          ] as const;
          step['deadline'] = {
            budgetMs,
            elapsedMs,
            stage: stages.some((value) => value === stage) ? stage : 'other',
            expired: true,
          };
          const scope = step['replyScope'] as ReplyScopeDiagnostic | undefined;
          if (scope?.soleComment) {
            scope.soleComment.observationFailed = true;
            scope.soleComment.observationStop = 'step-deadline';
            if (
              scope.soleComment.firstFailedGate === 'none' ||
              scope.soleComment.firstFailedGate === 'not-evaluated'
            )
              scope.soleComment.firstFailedGate = 'sole-observation';
          }
          const closing = page
            .close({ runBeforeUnload: false })
            .catch(() => {});
          deadlineClose = Promise.race([closing, retryPoll(1000)]);
        });
        const stepAnswers = answers,
          stepNetwork = network;
        await reading.run(async () => {
          const answers = stepAnswers,
            network = stepNetwork;
          for (let candidate = 0; candidate < 3; candidate++) {
            reading!.clear();
            stepImages = network?.beginImageStep();
            stepHuman = human?.beginStep();
            await sampleMemory();
            postRequests?.close();
            stage = 'pace';
            const pausedBefore = controls?.pausedMs ?? 0;
            await controls?.checkpoint(resumeChecks, waits.signal);
            last += (controls?.pausedMs ?? 0) - pausedBefore;
            if (
              used >= pace.perDay ||
              dateInZone(options.now(), options.plan.timeZone) !== day ||
              steps >= max
            ) {
              stage = 'settlement';
              await writer.settle({
                attemptId,
                state:
                  used >= pace.perDay ||
                  dateInZone(options.now(), options.plan.timeZone) !== day
                    ? 'failed'
                    : 'unconfirmed',
                code:
                  used >= pace.perDay ||
                  dateInZone(options.now(), options.plan.timeZone) !== day
                    ? 'daily-cap'
                    : lastUnconfirmed,
                at: options.now().toISOString(),
              });
              pendingAttempt = undefined;
              rejectIncomplete();
              endReason =
                used >= pace.perDay ||
                dateInZone(options.now(), options.plan.timeZone) !== day
                  ? 'daily-cap'
                  : 'done';
              abortOuter = true;
              return;
            }
            if (batch >= pace.batch) {
              if (pace.pauseMs) {
                options.session?.update({
                  phase: 'batch-pause',
                  remainingMs: pace.pauseMs,
                  until: new Date(
                    options.now().getTime() + pace.pauseMs,
                  ).toISOString(),
                });
                await boundaryWait(pace.pauseMs, 'batch-pause');
                options.session?.update({ phase: 'running' });
              }
              batch = 0;
            }
            // HUMAN-1: the ordered pace plus 0 to 50 percent, never less.
            const paceExtra = human ? human.paceExtra(pace.intervalMs) : 0;
            const wait =
              last + pace.intervalMs + paceExtra - options.now().getTime();
            if (wait > 0) {
              if (human && paceExtra > 0) human.countExtraWait(paceExtra);
              options.session?.update({
                nextStepAt: new Date(
                  options.now().getTime() + wait,
                ).toISOString(),
              });
              await boundaryWait(wait);
            }
            stage = 'checkpoint';
            phase('checkpoint');
            await checkpoint(true);
            if (dateInZone(options.now(), options.plan.timeZone) !== day) {
              stage = 'settlement';
              await writer.settle({
                attemptId,
                state: 'failed',
                code: 'daily-cap',
                at: options.now().toISOString(),
              });
              pendingAttempt = undefined;
              rejectIncomplete();
              endReason = 'daily-cap';
              abortOuter = true;
              return;
            }
            await controls?.checkpoint(resumeChecks, waits.signal);
            stage = 'attempt';
            reading!.begin(
              stepBudget(
                readingStepBudget(
                  deps.responseMs,
                  deps.pace,
                  options.order?.value.listDiagnostic === true,
                ),
              ),
            );
            await writer.step(
              runId,
              options.now().toISOString(),
              options.plan.timeZone,
            );
            if (candidate === 0 && !reopening && !repeatedRead && !widenRead)
              commentsTried++;
            steps++;
            used++;
            batch++;
            last = options.now().getTime();
            if (reopening) reopening.retryStep = steps;
            options.session?.progress(
              used,
              completed,
              (await options.store.browserJournal()).attempts.filter(
                (value) => value.runId === runId,
              ),
            );
            answers.reset(
              options.plan.canary ||
                Boolean(options.order?.value.listDiagnostic),
            );
            answerReport = undefined;
            const rowCounts: RowReadCounts = { emptySkipped: 0, otherName: 0 };
            stage = 'list-read';
            phase(
              'list-open',
              stepBudget(
                readingStepBudget(
                  deps.responseMs,
                  deps.pace,
                  options.order?.value.listDiagnostic === true,
                ),
              ),
            );
            // RETRY-2: one reopen of the whole comment from a fresh list for a
            // raw browser timeout; IG-17's filtered empty read keeps its own stage.
            const reopenList = async (caught: unknown) => {
              if (
                reopening &&
                reopening.stage !== 'post-open' &&
                (errorClass(caught) === 'timeout' ||
                  (caught instanceof ContextStop &&
                    caught.token === 'list-timeout'))
              )
                reopening.outcome = 'timeout';
              const retry = postRetries.beginList(
                caught,
                [row.item.id],
                steps,
                options.plan.canary,
                used < pace.perDay &&
                  steps < max &&
                  dateInZone(options.now(), options.plan.timeZone) === day,
                diagnosticRun,
              );
              if (!retry) return false;
              await sampleMemory();
              await waitToReopen(retry);
              reopening = retry;
              return true;
            };
            const listReady = () => {
              if (
                reopening?.stage === 'list' ||
                reopening?.stage === 'list-raw'
              ) {
                reopening.outcome = 'ready';
                reopening = null;
              }
            };
            const list = await (async () => {
              if (options.plan.refreshLikes || options.plan.refreshReplies) {
                if (options.plan.refreshReplies)
                  return {
                    account: options.plan.handle,
                    manualReason: undefined,
                    candidates: [
                      {
                        index: 0,
                        username: options.plan.handle,
                        text: row.item.text,
                        age: '',
                      },
                    ],
                    rowCount: 0,
                    emptySkipped: 0,
                    otherName: 0,
                    scrollLoads: 0,
                    full: false,
                    oldestWithinWeek: false,
                    filterMatched: false,
                  };
                try {
                  await navigateList(
                    page,
                    options.plan.handle,
                    deps,
                    guard,
                    rowCounts,
                  );
                } catch (caught) {
                  if (await reopenList(caught)) return null;
                  throw caught;
                }
                listReady();
                return {
                  account: options.plan.handle,
                  manualReason: undefined,
                  candidates: [
                    {
                      index: 0,
                      username: options.plan.handle,
                      text: row.item.text,
                      age: '',
                    },
                  ],
                  rowCount: 0,
                  emptySkipped: 0,
                  otherName: 0,
                  scrollLoads: 0,
                  full: false,
                  oldestWithinWeek: false,
                  filterMatched: false,
                };
              }
              try {
                const result = await loadList(
                  page,
                  row.item,
                  options.plan.handle,
                  deps,
                  guard,
                  options.plan.canary && steps === 1,
                  options.now(),
                  rowCounts,
                  freshness,
                  answers.bodies,
                  options.order?.value.listDiagnostic,
                  options.plan.timeZone,
                  widenRead ? NO_ROW_WIDEN_DAYS : 0,
                );
                listReady();
                settleFresh(result.candidates.length ? 'candidates' : 'other');
                return result;
              } catch (caught) {
                if (
                  caught instanceof ContextStop &&
                  caught.token === 'list-timeout'
                ) {
                  const timeoutStep = {
                    image: {
                      status: 'not-attempted',
                      bytes: 0,
                      ...imageDiagnostic(null, null, []),
                    },
                    ready: { postMs: 0 },
                    filterByLists:
                      rowCounts.listTimeout?.filter.applied ?? false,
                    listTimeout: rowCounts.listTimeout,
                    rowSignature: rowCounts.rowSignature,
                    listRegions: rowCounts.regions,
                    listRows: rowCounts.diagnostic,
                    rowShape: rowCounts.rowShape,
                    filteredProbe: rowCounts.filteredProbe,
                    newestProbe: rowCounts.newestProbe,
                    widenedProbes: rowCounts.widenedProbes,
                    diagnosticControl: options.plan.diagnosticControl
                      ? true
                      : undefined,
                    oldestSortStructure: rowCounts.oldestSortStructure,
                    listRowsAfterApply: rowCounts.initialDiagnostic,
                    listPageUnfiltered: rowCounts.unfilteredDiagnostic,
                    unfilteredOldestSortApplied:
                      rowCounts.unfilteredOldestSortApplied,
                    listPageAfterDialogClosed: rowCounts.dialogClosedDiagnostic,
                    filterDialogClosedObserved:
                      rowCounts.filterDialogClosedObserved,
                    afterDialogSameAsAfterApply:
                      rowCounts.afterDialogSameAsAfterApply,
                    listWindow: rowCounts.windowDiagnostic,
                    rows: 0,
                    emptySkipped: rowCounts.emptySkipped,
                    handleOnlySkipped: rowCounts.handleOnlySkipped,
                    trailingLabelRows: rowCounts.trailingLabelRows,
                    otherName: rowCounts.otherName,
                    candidates: 0,
                    confirmed: false,
                    result: 'list-timeout',
                  };
                  // RETAIN-1: in a main run a positively repeated filtered
                  // result gets one fresh read of the same comment, without
                  // the 60 s wait and outside the shared reopen budget; the
                  // loop's pace, day-cap, run-limit and page checks run first.
                  const mainRepeat =
                    caught instanceof RepeatedListResult &&
                    !options.plan.canary &&
                    !diagnosticRun;
                  if (mainRepeat && repeatedRead) {
                    // The fresh read repeats it too: a genuine result.
                    settleFresh('list-repeated');
                    return {
                      candidates: [],
                      account: caught.account,
                      rowCount: 0,
                      emptySkipped: rowCounts.emptySkipped,
                      otherName: rowCounts.otherName,
                      scrollLoads: 0,
                      full: false,
                      oldestWithinWeek: null,
                      manualReason: 'list-repeated' as const,
                      filterMatched: false,
                    };
                  }
                  countImages(timeoutStep);
                  report.steps.push(timeoutStep);
                  activeStep = timeoutStep;
                  if (
                    mainRepeat &&
                    used < pace.perDay &&
                    steps < max &&
                    dateInZone(options.now(), options.plan.timeZone) === day
                  ) {
                    if (reopening && reopening.stage !== 'post-open') {
                      reopening.outcome = 'timeout';
                      reopening = null;
                    }
                    repeatedRead = { freshRead: false, outcome: 'other' };
                    Object.assign(timeoutStep, {
                      repeatedResult: repeatedRead,
                    });
                    freshness.rewind();
                    await sampleMemory();
                    return null;
                  }
                  if (repeatedRead) {
                    settleFresh('other');
                    Object.assign(timeoutStep, { repeatedResult: freshResult });
                    freshResult = null;
                  }
                } else if (
                  options.order?.value.listDiagnostic &&
                  (rowCounts.diagnostic || rowCounts.rowShape)
                ) {
                  report.steps.push({
                    result: 'list-diagnostic',
                    confirmed: false,
                    candidates: 0,
                    listRows: rowCounts.diagnostic,
                    rowShape: rowCounts.rowShape,
                    filteredProbe: rowCounts.filteredProbe,
                    newestProbe: rowCounts.newestProbe,
                    widenedProbes: rowCounts.widenedProbes,
                    diagnosticControl: options.plan.diagnosticControl
                      ? true
                      : undefined,
                    oldestSortStructure: rowCounts.oldestSortStructure,
                    listRowsAfterApply: rowCounts.initialDiagnostic,
                    listPageUnfiltered: rowCounts.unfilteredDiagnostic,
                    unfilteredOldestSortApplied:
                      rowCounts.unfilteredOldestSortApplied,
                    listPageAfterDialogClosed: rowCounts.dialogClosedDiagnostic,
                    filterDialogClosedObserved:
                      rowCounts.filterDialogClosedObserved,
                    afterDialogSameAsAfterApply:
                      rowCounts.afterDialogSameAsAfterApply,
                    listWindow: rowCounts.windowDiagnostic,
                  });
                  countImages(report.steps.at(-1)!);
                }
                if (repeatedRead) {
                  // Any other outcome of the fresh read takes today's paths.
                  settleFresh('other');
                  freshResult = null;
                }
                if (await reopenList(caught)) return null;
                throw caught;
              } finally {
                report.rows.emptySkipped += rowCounts.emptySkipped;
                report.rows.otherName += rowCounts.otherName;
              }
            })();
            if (!list) {
              candidate--;
              continue;
            }
            if (accountBefore === null) accountBeforeClass = 'expected';
            accountBefore ??= list.account;
            accountAfter = list.account;
            options.session?.before(before, accountBefore);
            await network?.flush();
            stage = 'answers';
            phase('answers', deps.responseMs);
            await answers.flush(deps.responseMs);
            const stepReport: Record<string, unknown> = {
              image: {
                status: 'not-attempted',
                bytes: 0,
                ...imageDiagnostic(null, null, []),
              },
              ready: { postMs: 0 },
              filterByLists:
                !options.plan.refreshLikes && !options.plan.refreshReplies,
              rowSignature: rowCounts.rowSignature,
              listRegions: rowCounts.regions,
              listRows: rowCounts.diagnostic,
              rowShape: rowCounts.rowShape,
              filteredProbe: rowCounts.filteredProbe,
              newestProbe: rowCounts.newestProbe,
              widenedProbes: rowCounts.widenedProbes,
              diagnosticControl: options.plan.diagnosticControl
                ? true
                : undefined,
              oldestSortStructure: rowCounts.oldestSortStructure,
              listRowsAfterApply: rowCounts.initialDiagnostic,
              listPageUnfiltered: rowCounts.unfilteredDiagnostic,
              unfilteredOldestSortApplied:
                rowCounts.unfilteredOldestSortApplied,
              listPageAfterDialogClosed: rowCounts.dialogClosedDiagnostic,
              filterDialogClosedObserved: rowCounts.filterDialogClosedObserved,
              afterDialogSameAsAfterApply:
                rowCounts.afterDialogSameAsAfterApply,
              listWindow: rowCounts.windowDiagnostic,
              textlessRows: rowCounts.textlessRows,
              rows: list.rowCount,
              emptySkipped: list.emptySkipped,
              handleOnlySkipped: rowCounts.handleOnlySkipped,
              trailingLabelRows: rowCounts.trailingLabelRows,
              otherName: list.otherName,
              candidates: list.candidates.length,
              scrollLoads: list.scrollLoads,
              expansionClicks: 0,
              expansionScrolls: 0,
              confirmed: false,
              roles: ['button', 'dialog', 'combobox'],
              controls: [
                ...CLICK_NAMES,
                POST_SCROLL_ACTION,
                'date-year-list',
                'date-month-list',
                'date-day-list',
              ],
              fields: {},
              listPairing: answers.bodies.some(pairedCode),
              oldestWithinWeek: list.oldestWithinWeek,
              ...(list.manualReason
                ? { listTimeout: rowCounts.listTimeout }
                : {}),
              ...(freshResult ? { repeatedResult: freshResult } : {}),
            };
            freshResult = null;
            countImages(stepReport);
            report.steps.push(stepReport);
            if (list.manualReason) await checkpoint();
            activeStep = stepReport;
            if (options.order?.value.listDiagnostic) {
              // A diagnostic observes the existing list path only. It never opens a
              // candidate, settles a negative lookup or accepts a canary.
              stepReport.result = 'list-diagnostic';
              throw new ContextStop('CANCELLED', 'stopped');
            }
            answers.reset(
              true,
              options.plan.refreshReplies ||
                options.order?.value.captureReplies === true ||
                options.order?.value.replyDiagnostic === true,
            );
            answerReport = options.plan.canary
              ? () => {
                  stepReport.secondSource = answers.summary(
                    postAddress(page.url(), deps.origin)?.code ?? null,
                  );
                }
              : undefined;
            answerReport?.();
            profileNames.push(list.account);
            // B2.4 (2026-11-24 13:44 local): a main run's no-row read gets one
            // widened re-read as its own step, under the same pace and caps.
            const noRow =
              !list.manualReason && !list.full && list.candidates.length === 0;
            if (
              noRowNext({
                noRow,
                pending: widenRead !== null,
                main:
                  !options.plan.canary &&
                  !options.plan.refreshLikes &&
                  !options.plan.refreshReplies &&
                  !diagnosticRun,
                budgetLeft:
                  used < pace.perDay &&
                  steps < max &&
                  dateInZone(options.now(), options.plan.timeZone) === day,
              }) === 'reread'
            ) {
              widenRead = {
                rows: list.rowCount,
                filterMatched: list.filterMatched,
              };
              stepReport.result = 'no-row';
              stepReport.noRowReread = {
                widenedDays: NO_ROW_WIDEN_DAYS,
                filterMatched: list.filterMatched,
                rows: list.rowCount,
              };
              candidate--;
              continue;
            }
            if (list.manualReason || list.full || !list.candidates[candidate]) {
              stage = 'settlement';
              const decision =
                widenRead && noRow
                  ? noRowDecision({
                      first: {
                        readbackMatched: widenRead.filterMatched,
                        rows: widenRead.rows,
                      },
                      widened: {
                        readbackMatched: list.filterMatched,
                        rows: list.rowCount,
                        candidates: 0,
                      },
                    })
                  : null;
              const notVisible =
                decision?.kind === 'not-visible' ? decision : null;
              const code = notVisible
                ? ('not-visible' as const)
                : (list.manualReason ?? (list.full ? 'window-full' : 'no-row'));
              await writer.settle({
                attemptId,
                state: 'not-listed',
                code,
                at: options.now().toISOString(),
                ...(notVisible ? { listEvidence: notVisible.evidence } : {}),
              });
              pendingAttempt = undefined;
              settled = true;
              stepReport.result = code;
              if (list.manualReason === 'list-image-only')
                report.rows.imageOnlySkipped++;
              else if (list.manualReason === 'list-repeated')
                report.listRepeated++;
              break;
            }
            stage = 'post-open';
            const postBudget = postReadingBudget(deps.responseMs, deps.pace);
            const phaseBudget = stepBudget(
              options.plan.refreshReplies
                ? postBudget.budgetMs
                : readingStepBudget(deps.responseMs, deps.pace),
            );
            phase('post-open', phaseBudget);
            activeReady = { postMs: 0 };
            stepReport.ready = activeReady;
            activePostOpen = stepReport;
            pressedAt = undefined;
            const openedAt = performance.now();
            if (options.plan.refreshReplies) {
              stepReport.postReadingBudget = postBudget;
              reading!.begin(postBudget.budgetMs);
            }
            postRequests = network.beginPostRequests(page);
            const postRequestsForStep = postRequests;
            Object.defineProperty(stepReport, 'postRequests', {
              enumerable: true,
              get: () => postRequestsForStep.summary(),
            });
            let opened: boolean;
            let target: string | null = reopenTarget;
            const navigation = (request: Request) => {
              if (
                !request.isNavigationRequest() ||
                request.frame() !== page.mainFrame()
              )
                return;
              const address = postReopenTarget(request.url(), deps.origin);
              if (address) target = address;
            };
            page.on('request', navigation);
            try {
              opened =
                (options.plan.refreshLikes || options.plan.refreshReplies) &&
                row.context
                  ? await reopenCandidate(
                      page,
                      `${deps.origin}/${row.context.post.kind === 'reel' ? 'reel' : 'p'}/${row.context.post.code}/`,
                      deps,
                      guard,
                      options.plan.refreshReplies
                        ? options.plan.handle
                        : undefined,
                    )
                  : reopening && reopenTarget
                    ? await reopenCandidate(page, reopenTarget, deps, guard)
                    : await openCandidate(
                        page,
                        list.candidates[candidate]!.index,
                        deps,
                        guard,
                      );
              // POST-READ-1: a post-read reopen is ready only once read.
              if (reopening && reopening.stage !== 'post-read-shape') {
                reopening.outcome = 'ready';
                reopening = null;
              }
              reopenTarget = null;
            } catch (caught) {
              target ??= postReopenTarget(page.url(), deps.origin);
              activeReady.postMs = Math.max(
                0,
                Math.round(performance.now() - (pressedAt ?? openedAt)),
              );
              if (
                reopening &&
                (errorClass(caught) === 'timeout' ||
                  caught instanceof PostNotReady)
              )
                reopening.outcome = 'timeout';
              const capacity =
                used < pace.perDay &&
                steps < max &&
                dateInZone(options.now(), options.plan.timeZone) === day;
              // RETRY-2: without a validated post target the click never
              // reached the post, so the reopen starts from a fresh list.
              // POST-READY-1: a post element that never appeared after a row
              // press takes IG-16 A's reopen in the same budget.
              const notReady =
                caught instanceof PostNotReady && caught.rowClick
                  ? caught
                  : null;
              const retry = notReady
                ? postRetries.beginNotReady(
                    notReady,
                    [row.item.id, ...(target ? [target] : [])],
                    steps,
                    options.plan.canary,
                    capacity,
                    target !== null,
                    diagnosticRun,
                  )
                : postRetries.begin(
                    caught,
                    [row.item.id, ...(target ? [target] : [])],
                    steps,
                    options.plan.canary,
                    capacity,
                    target !== null,
                    diagnosticRun,
                  );
              if (!retry) throw caught;
              await sampleMemory();
              await waitToReopen(retry);
              reopening = retry;
              reopenTarget =
                notReady && !notReady.navigationStarted ? null : target;
              candidate--;
              continue;
            } finally {
              if (activeReady && activeReady.postMs === 0)
                activeReady.postMs = Math.max(
                  0,
                  Math.round(performance.now() - (pressedAt ?? openedAt)),
                );
              activeReady = undefined;
              activePostOpen = undefined;
              pressedAt = undefined;
              page.off('request', navigation);
            }
            if (!opened) {
              stage = 'settlement';
              await writer.settle({
                attemptId,
                state:
                  options.plan.refreshLikes || options.plan.refreshReplies
                    ? 'failed'
                    : 'unavailable',
                code:
                  options.plan.refreshLikes || options.plan.refreshReplies
                    ? refreshOutcome({ opened: false, context: row.context })
                    : null,
                at: options.now().toISOString(),
              });
              pendingAttempt = undefined;
              settled = true;
              stepReport.result =
                options.plan.refreshLikes || options.plan.refreshReplies
                  ? 'post-unavailable'
                  : 'unavailable';
              break;
            }
            stage = 'post-read';
            phase('post-read', phaseBudget);
            // POST-READ-1: a post-read `post-structure` stop records its
            // closed site; in a main run it takes IG-16 A's one fresh-list
            // reopen inside the shared budget, else it stops as before.
            const postReadReopen = async (caught: unknown) => {
              if (!(caught instanceof PostReadShape)) return false;
              stepReport.postRead = stopDetails(caught).postRead;
              if (reopening?.stage === 'post-read-shape') {
                reopening.outcome = 'shape-changed';
                reopening = null;
                return false;
              }
              const retry = postRetries.beginPostRead(
                caught,
                [row.item.id],
                steps,
                options.plan.canary,
                used < pace.perDay &&
                  steps < max &&
                  dateInZone(options.now(), options.plan.timeZone) === day,
                diagnosticRun,
              );
              if (!retry) return false;
              await sampleMemory();
              await waitToReopen(retry);
              reopening = retry;
              reopenTarget = null;
              return true;
            };
            let read: Awaited<ReturnType<typeof confirmOnPost>>;
            try {
              if (
                options.plan.refreshReplies &&
                row.context?.confirmedBy === 'post'
              ) {
                phase('reply-scope', phaseBudget);
                stepReport.replyScope = await replyScopeDiagnostic(
                  page,
                  {
                    id: row.context.comment.id,
                    createdAt: row.context.comment.createdAt,
                    exportCreatedAt: row.item.createdAt,
                    username: options.plan.handle,
                    text: row.item.text,
                  },
                  guard,
                  answers.bodies,
                  answers.scriptValues(),
                  (value) => {
                    stepReport.replyScope = value;
                  },
                );
              }
              phase('post-read', phaseBudget);
              read = await confirmOnPost(
                page,
                row.item,
                options.plan.handle,
                deps,
                guard,
              );
            } catch (caught) {
              if (await postReadReopen(caught)) {
                candidate--;
                continue;
              }
              throw caught;
            }
            if (reopening?.stage === 'post-read-shape') {
              reopening.outcome = 'ready';
              reopening = null;
            }
            stepReport.expansionClicks = read.expandClicks;
            stepReport.expansionScrolls = read.expansionScrolls;
            stepReport.ownerCount = read.post.ownerCount;
            // IG-OWNER-DIAG-1: on every read post, owner results and
            // confirmations alike; closed fields only.
            if (read.post.ownerProfile)
              stepReport.ownerProfile = read.post.ownerProfile;
            await answers.flush(deps.responseMs);
            // IMAGE-3: a video's poster only when its response body arrived;
            // a profile picture is never the post image.
            // IMAGE-4: a cover only from an image response the page already
            // received whose exact address is in the single qualifying
            // object's first-media list; no new request. IMAGE-5: for a
            // video that cover comes before the poster and the media img.
            const answer = answerMedia(read.post.code, answers.bodies);
            const receivedCandidates = [
              ...new Set(
                (answer.firstMedia ?? []).filter((address) =>
                  answers.images.has(address),
                ),
              ),
            ];
            const media = chooseMediaSource(
              read.media,
              (address) => answers.images.has(address),
              receivedCandidates.length === 1 ? receivedCandidates[0]! : null,
            );
            read.source = media.source;
            const mediaFields = {
              mediaKind: media.mediaKind,
              element: media.element,
              ...(media.reason ? { missingReason: media.reason } : {}),
              ...(media.alsoAvailable
                ? { alsoAvailable: media.alsoAvailable }
                : {}),
              answerDeclaresVideo: answer.declaresVideo,
              receivedCandidateImages: receivedCandidates.length,
            };
            stepReport.image = {
              status: 'not-attempted',
              bytes: 0,
              ...imageDiagnostic(read.post.code, read.source, answers.bodies),
              ...mediaFields,
            };
            if (options.plan.canary) {
              await answers.flush(deps.responseMs);
              stepReport.secondSource = answers.summary(read.post.code);
            }
            await checkpoint();
            if (options.plan.refreshLikes || options.plan.refreshReplies) {
              const outcome = refreshOutcome({
                opened: true,
                context: row.context,
                post: read.post,
                result: read.result,
              });
              if (outcome) {
                stage = 'settlement';
                await writer.settle({
                  attemptId,
                  state: 'failed',
                  code: outcome,
                  at: options.now().toISOString(),
                });
                pendingAttempt = undefined;
                settled = true;
                stepReport.result = outcome;
                break;
              }
              if (read.result.state !== 'confirmed')
                throw new ContextStop('PLATFORM_CHECK', 'post-structure');
              if (options.plan.refreshReplies) {
                phase('reply-read', deps.responseMs);
                const replyDeadline = performance.now() + deps.responseMs;
                let answerChecked = false;
                const match = {
                  ...read.result.comment,
                  exportCreatedAt: row.item.createdAt,
                  username: options.plan.handle,
                  text: row.item.text,
                };
                let replies:
                  Awaited<ReturnType<typeof commentReplies>> | undefined;
                try {
                  replies = await captureRepliesForMode(
                    () =>
                      commentReplies(
                        page,
                        answers.bodies,
                        match,
                        guard,
                        replyDeadline,
                        (ms) => deps.sleep(ms),
                        deps.pace.expandMs,
                        (value) => {
                          answerChecked = value;
                        },
                        () =>
                          answers.flush(
                            Math.max(1, replyDeadline - performance.now()),
                          ),
                        (value) => {
                          stepReport.replyScope = value;
                        },
                        (value) => {
                          stepReport.replyAnswer = value;
                        },
                        () => answers.bodyPaths,
                        () => answers.htmlDiagnostic(match),
                        () => answers.scriptValues(),
                        (value) => {
                          stepReport.replyControls = value;
                        },
                        (value) => {
                          stepReport.replyExpansion = value;
                        },
                      ),
                    true,
                    false,
                    (reason) => {
                      stepReport.replies = {
                        read: 0,
                        moreCount: 0,
                        capped: false,
                        reason,
                      };
                    },
                  );
                } catch (caught) {
                  if (await postReadReopen(caught)) {
                    candidate--;
                    continue;
                  }
                  // A canary keeps today's stop on the original driver error.
                  if (!(caught instanceof ReplyDeferred)) throw caught;
                  if (options.plan.canary) throw caught.original;
                  // Nothing was observed: no replies stored, the comment stays
                  // planned for a later run and missing for deletion.
                  stage = 'settlement';
                  phase('settlement');
                  await writer.settle({
                    attemptId,
                    state: 'failed',
                    code: 'deferred-not-rendered',
                    at: options.now().toISOString(),
                  });
                  pendingAttempt = undefined;
                  settled = true;
                  stepReport.result = 'deferred-not-rendered';
                  countDeferred();
                  if (deferredInRow >= DEFERRED_STOP_AFTER)
                    throw new ContextStop(
                      'CONTEXT_FAILED',
                      'window-not-rendering',
                    );
                  break;
                }
                if (!replies) throw new ReplyReadFailure('reply-read-failed');
                phase('canary-check');
                if (unattended && !answerChecked)
                  throw new ContextStop(
                    'CANARY_CHECK_FAILED',
                    'canary-auto-undecided',
                  );
                await checkpoint();
                phase('settlement');
                const written = await writer.fillReplies(
                  attemptId,
                  replies,
                  options.now().toISOString(),
                );
                pendingAttempt = undefined;
                settled = true;
                stepReport.replies = {
                  read: replies.entries.length,
                  moreCount: replies.moreCount,
                  capped: replies.capped,
                  answerChecked,
                  ...replySetReport(replies),
                };
                if (written === 'reply-set-conflict') {
                  // The stored incomplete set stays; the step is settled.
                  stepReport.result = 'reply-set-conflict';
                  break;
                }
                completed++;
                stepReport.result = 'replies-refreshed';
                // REPLY-SET-2: an incomplete set is stored but confirms nothing.
                if (replies.set?.state === 'incomplete') {
                  unconfirmedReads++;
                  break;
                }
                checkedItemIds.push(row.item.id);
                repliesAnswerChecked &&= answerChecked;
                break;
              }
              const likes = await commentLikes(page, answers.bodies, {
                ...read.result.comment,
                username: options.plan.handle,
                text: row.item.text,
              });
              await checkpoint();
              await writer.fillLikes(
                attemptId,
                likes,
                options.now().toISOString(),
              );
              pendingAttempt = undefined;
              settled = true;
              completed++;
              stepReport.result = 'likes-refreshed';
              break;
            }
            // IG-8, widened by B2.1 (2026-11-24 13:44 local): a comment
            // without an exported owner may also confirm through the list.
            const listOwnerCheck = listConfirmation({
              result: read.result,
              candidates: list.candidates,
              handle: options.plan.handle,
              item: row.item,
              post: read.post,
            });
            const fromList = listOwnerCheck !== null;
            if (read.result.state !== 'confirmed' && !fromList) {
              lastUnconfirmed = read.result.code;
              stepReport.result = read.result.code;
              if (candidate + 1 < Math.min(list.candidates.length, 3)) continue;
              const code =
                list.candidates.length > 3 ? 'several' : read.result.code;
              stage = 'settlement';
              // B4.2: keep the opened post for the click-list link.
              const opened = observedPost(code, read.post);
              await writer.settle({
                attemptId,
                state: 'unconfirmed',
                code,
                at: options.now().toISOString(),
                ...(opened ? { post: opened } : {}),
              });
              pendingAttempt = undefined;
              settled = true;
              if (options.plan.canary && code === 'owner')
                Object.assign(stepReport, {
                  ownerLinksOneAccount: read.post.ownerCount === 1,
                  ownerEqualsExport:
                    ownerName(read.post.owner) ===
                    ownerName(row.item.reference.ownerHandle ?? ''),
                  firstProfileNamesOwner: read.post.ownerMatchesProfile,
                });
              break;
            }
            stage = 'capture';
            phase('capture', deps.responseMs);
            const captures = await (deps.capture ?? capturePost)(
              options.workspace,
              read.post.code,
              read.post.element,
              read.source,
              answers.images,
              deps.policy,
            );
            let capturedReplies: InstagramContext['replies'];
            if (read.result.state === 'confirmed') {
              const match = {
                ...read.result.comment,
                exportCreatedAt: row.item.createdAt,
                username: options.plan.handle,
                text: row.item.text,
              };
              capturedReplies = await captureRepliesForMode(
                () =>
                  commentReplies(
                    page,
                    answers.bodies,
                    match,
                    guard,
                    openedAt + deps.responseMs,
                    (ms) => deps.sleep(ms),
                    deps.pace.expandMs,
                    () => {},
                    () =>
                      answers.flush(
                        Math.max(
                          1,
                          openedAt + deps.responseMs - performance.now(),
                        ),
                      ),
                    options.order?.value.replyDiagnostic === true
                      ? (value) => {
                          stepReport.replyScope = value;
                        }
                      : undefined,
                    (value) => {
                      stepReport.replyAnswer = value;
                    },
                    () => answers.bodyPaths,
                    () => answers.htmlDiagnostic(match),
                    () => answers.scriptValues(),
                    (value) => {
                      stepReport.replyControls = value;
                    },
                    (value) => {
                      stepReport.replyExpansion = value;
                    },
                  ),
                false,
                options.order?.value.captureReplies === true,
                (reason) => {
                  stepReport.replies = {
                    read: 0,
                    moreCount: 0,
                    capped: false,
                    reason,
                  };
                  // The confirmation stands; only its replies wait, as before.
                  if (reason === 'deferred-not-rendered') countDeferred();
                },
              );
              await checkpoint();
            }
            const record: InstagramContext = {
              ...(capturedReplies ? { replies: capturedReplies } : {}),
              ...(read.result.state === 'confirmed'
                ? {
                    likes: await commentLikes(page, answers.bodies, {
                      ...read.result.comment,
                      username: options.plan.handle,
                      text: row.item.text,
                    }),
                  }
                : {}),
              itemId: row.item.id,
              accountKey: options.plan.accountKey,
              ...(read.result.state === 'confirmed'
                ? {
                    ownerCheck: read.result.ownerCheck,
                    confirmedBy: 'post' as const,
                    comment: {
                      id: read.result.comment.id,
                      createdAt: read.result.comment.createdAt,
                      expandClicks: read.expandClicks,
                    },
                  }
                : {
                    ownerCheck: listOwnerCheck!,
                    confirmedBy: 'list' as const,
                    comment: {
                      id: null,
                      createdAt: null,
                      expandClicks: read.expandClicks,
                    },
                  }),
              post: {
                kind: read.post.kind,
                code: read.post.code,
                owner: read.post.owner,
                ownerCount: read.post.ownerCount,
                createdAt: read.post.createdAt,
                caption: read.post.caption,
                captionComplete: read.post.captionComplete,
              },
              image: captures.image,
              screenshot: captures.screenshot,
              confirmedAt: options.now().toISOString(),
              runId,
              attemptId,
            };
            stage = 'answers';
            phase('answers', deps.responseMs);
            await answers.flush(deps.responseMs);
            if (options.plan.canary)
              stepReport.secondSource = answers.summary(read.post.code);
            await checkpoint();
            stage = 'compare';
            const fields = compareSources(record, read.source, answers.bodies);
            // IMAGE-4: a video the DOM and the page's own answer both show,
            // with no image at all, leaves the image field not applicable.
            fields.image.notApplicable =
              media.mediaKind === 'video' &&
              media.source === null &&
              record.image.status !== 'stored' &&
              answerMedia(read.post.code, answers.bodies).declaresVideo === true
                ? 'video-without-image'
                : null;
            const check: CanaryCheck = {
              confirmed: true,
              fields,
              ownerShown: Boolean(read.post.owner),
              timeShown: read.post.createdAt !== null,
              imageStored: record.image.status === 'stored',
              screenshotStored: record.screenshot.status === 'stored',
            };
            // CHECK-SKIP-1: a step the page's own answer cannot check stops
            // nothing, writes no record and stays planned for the main run.
            const unchecked =
              options.order && options.plan.canary
                ? canaryUnchecked(
                    check,
                    postObjects(answers.bodies, read.post.code).objects.length,
                  )
                : null;
            if (options.plan.canary && !unchecked) checks.push(check);
            Object.assign(stepReport, {
              ...(record.replies
                ? {
                    replies: {
                      read: record.replies.entries.length,
                      moreCount: record.replies.moreCount,
                      capped: record.replies.capped,
                      ...replySetReport(record.replies),
                    },
                  }
                : {}),
              confirmed: true,
              result: 'confirmed',
              confirmedBy: record.confirmedBy,
              fields: check.fields,
              ownerShown: check.ownerShown,
              timeShown: check.timeShown,
              image: {
                status: record.image.status,
                bytes: captures.imageBytes,
                ...imageDiagnostic(read.post.code, read.source, answers.bodies),
                ...mediaFields,
              },
              screenshot: {
                status: record.screenshot.status,
                bytes: captures.shotBytes,
              },
              paths: [
                ...new Set(answers.bodies.flatMap((body) => keyPaths(body))),
              ],
            });
            stage = 'canary-check';
            phase('canary-check');
            if (unchecked) {
              Object.assign(stepReport, {
                confirmed: false,
                result: 'canary-unchecked',
                canaryUnchecked: unchecked,
              });
              report.canaryUnchecked++;
              await checkpoint();
              stage = 'settlement';
              phase('settlement');
              await writer.settle({
                attemptId,
                state: 'failed',
                code: 'canary-unchecked',
                at: options.now().toISOString(),
              });
              pendingAttempt = undefined;
              settled = true;
              break;
            }
            if (options.order && options.plan.canary)
              automaticCanaryCheck(check);
            await checkpoint();
            stage = 'settlement';
            phase('settlement');
            await writer.confirm(record);
            if (automatic) {
              checkedAttempts.set(attemptId, check);
              checkedItemIds.push(row.item.id);
              if (imageNotApplicable(check))
                imageNotApplicableIds.push(row.item.id);
            }
            pendingAttempt = undefined;
            settled = true;
            completed++;
            report.confirmations[record.confirmedBy]++;
            break;
          }
        });
        if (abortOuter) break outer;
        phase('progress');
        if (!stepDeferred) deferredInRow = 0;
        stepDeferred = false;
        await sampleMemory();
        if (!settled) throw new ContextStop('CONTEXT_FAILED', 'post-structure');
        stage = 'progress';
        options.session?.progress(
          used,
          completed,
          (await options.store.browserJournal()).attempts.filter(
            (value) => value.runId === runId,
          ),
        );
        options.session?.instagram(limitSignals.summary());
        if (options.plan.canary && !options.order) {
          const continuing = confirmationWait('continue');
          confirmation.update({
            phase: 'canary',
            completed,
            result: JSON.stringify(report.steps.at(-1)),
          });
          if (
            !(await Promise.race([
              continuing,
              cancelled,
              interrupted.then(() => false),
            ]))
          ) {
            guard();
            throw new ContextStop('CANCELLED', 'stopped');
          }
        } else
          confirmation.update({
            completed,
            result: options.plan.refreshReplies
              ? options.lang === 'de'
                ? `${steps} Schritte gelesen, ${completed} Antwort-Beobachtungen ergänzt.`
                : `${steps} steps read, ${completed} reply observations added.`
              : options.plan.refreshLikes
                ? options.lang === 'de'
                  ? `${steps} Schritte gelesen, ${completed} Likes-Angaben ergänzt.`
                  : `${steps} steps read, ${completed} like observations added.`
                : options.lang === 'de'
                  ? `${steps} Schritte gelesen, ${completed} Kommentare bestätigt.`
                  : `${steps} steps read, ${completed} comments confirmed.`,
          });
      }
      await sampleMemory();
      if (
        options.plan.canary &&
        commentsTried === 15 &&
        completed - unconfirmedReads < 5
      )
        throw new ContextStop('CANARY_CHECK_FAILED', 'canary-check');
      stage = 'canary-check';
      phase('canary-check');
      if (
        automatic &&
        chosen.length &&
        !(options.plan.refreshReplies && !repliesAnswerChecked)
      )
        await assertAutomaticCanary();
      if (unattended && options.plan.refreshReplies && !repliesAnswerChecked)
        throw new ContextStop('CANARY_CHECK_FAILED', 'canary-auto-undecided');
      if (
        options.plan.canary &&
        report.steps.length > 0 &&
        endReason === 'done'
      )
        endReason = 'canary';
    });
    endReason = String(endReason) as NonNullable<BrowserRun['endReason']>;
  } catch (caught) {
    recordCause(caught, stage);
    error = caught;
    endReason =
      caught instanceof CliError && caught.code === 'CANCELLED'
        ? 'stopped-by-person'
        : caught instanceof CliError &&
            caught.code === 'INSTAGRAM_SHAPE_CHANGED'
          ? 'shape-changed'
          : caught instanceof CliError && caught.code === 'PLATFORM_CHECK'
            ? 'platform-check'
            : caught instanceof CliError && caught.code === 'STEP_DEADLINE'
              ? 'step-deadline'
              : caught instanceof CliError &&
                  caught.code === 'RUN_WAIT_DEADLINE'
                ? 'run-wait-deadline'
                : caught instanceof CliError && caught.code === 'TAB_INVENTORY'
                  ? 'tab-inventory'
                  : 'error';
  } finally {
    auto.close();
    reading?.clear();
    if (reading?.expired && deadlineClose) await deadlineClose;
    options.notice('Phase: finalization\n');
    if (!(reading?.expired || auto.expired || unattended)) {
      await sampleMemory();
      await memory?.dispose();
    }
    if (memory) report.memory = RunMemorySchema.parse(memorySummary());
    let matches = false,
      reportPath: string | undefined;
    let persistedCause: ReturnType<typeof contextCause> | undefined;
    let announcedCause: ReturnType<typeof contextCause> | undefined;
    let persistedRuntime = -1;
    type FinalStage =
      | 'answers'
      | 'settlement'
      | 'network'
      | 'manual-match'
      | 'snapshot'
      | 'read-back'
      | 'structure-report'
      | 'extension-report'
      | 'automatic-check'
      | 'audit'
      | 'end-run'
      | 'acceptance'
      | 'browser-close'
      | 'confirmation-close';
    const retain = (caught: unknown, at: ContextCauseStage = 'projection') => {
      if (error !== undefined) return;
      recordCause(caught, at);
      error = caught;
      endReason =
        caught instanceof CliError && caught.code === 'CANCELLED'
          ? 'stopped-by-person'
          : caught instanceof CliError &&
              caught.code === 'INSTAGRAM_SHAPE_CHANGED'
            ? 'shape-changed'
            : caught instanceof CliError && caught.code === 'PLATFORM_CHECK'
              ? 'platform-check'
              : caught instanceof CliError && caught.code === 'STEP_DEADLINE'
                ? 'step-deadline'
                : caught instanceof CliError &&
                    caught.code === 'RUN_WAIT_DEADLINE'
                  ? 'run-wait-deadline'
                  : caught instanceof CliError &&
                      caught.code === 'TAB_INVENTORY'
                    ? 'tab-inventory'
                    : 'error';
    };
    const finalize = async (
      at: FinalStage,
      action: () => Promise<void> | void,
    ): Promise<boolean> => {
      stage = at;
      try {
        if (
          (reading?.expired || auto.expired || unattended) &&
          [
            'network',
            'snapshot',
            'answers',
            'read-back',
            'automatic-check',
            'browser-close',
            'confirmation-close',
          ].includes(at)
        ) {
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            await Promise.race([
              Promise.resolve().then(action),
              new Promise<never>((_resolve, reject) => {
                timer = setTimeout(
                  () =>
                    reject(
                      new ContextStop(
                        reading?.expired && !auto.expired
                          ? 'STEP_DEADLINE'
                          : 'RUN_WAIT_DEADLINE',
                        auto.expired
                          ? 'run-wait-deadline'
                          : reading?.expired
                            ? 'step-deadline'
                            : 'run-wait-deadline',
                      ),
                    ),
                  reading?.expired || auto.expired
                    ? 1000
                    : Math.max(30000, deps.responseMs),
                );
              }),
            ]);
          } finally {
            if (timer) clearTimeout(timer);
          }
        } else await action();
        return true;
      } catch (caught) {
        retain(caught, at);
        (report.finalization ??= []).push({
          stage: at,
          stop: stopDetails(caught),
        });
        return false;
      }
    };
    const structure = async () => {
      if (pages) report.pages = pages.snapshot();
      if (error) report.stop = stopDetails(error);
      report.limits = limitSignals.summary();
      report.retries = PostRetriesSchema.parse(postRetries.summary());
      report.runtime =
        runtime?.summary() ?? RuntimeReportSchema.parse(report.runtime);
      const runtimeVersion = runtime?.version ?? 0;
      reportPath = await writeStructure(
        options.workspace,
        runId,
        {
          ...report,
          ...AutomaticRunEvidenceSchema.parse({
            phases: report.phases ?? [],
            automaticWaits: report.automaticWaits ?? [],
            runWaitTrace: waitTrace.summary(),
            ...(report.runDeadline ? { runDeadline: report.runDeadline } : {}),
          }),
          steps: report.steps.map((step) => {
            const key = step && typeof step === 'object' ? step : undefined;
            const images = key ? imageCountsByStep.get(key) : undefined,
              humanCounts = key ? humanCountsByStep.get(key) : undefined;
            return ContextStepReportSchema.parse({
              ...(step as object),
              ...(images
                ? {
                    imagesAborted: { ...images.imagesAborted },
                    imagesLoaded: images.imagesLoaded,
                  }
                : {}),
              ...(humanCounts
                ? { humanInput: structuredClone(humanCounts) }
                : {}),
            });
          }),
          ...(report.cause
            ? { cause: ContextCauseSchema.parse(report.cause) }
            : {}),
        },
        Boolean(reportPath),
      );
      persistedCause = report.cause;
      persistedRuntime = runtimeVersion;
    };
    // Deadline evidence must reach disk before any browser/network readback.
    // A frozen renderer cannot be allowed to withhold the partial step report.
    if ((reading?.expired || auto.expired || unattended) && began) {
      if (reading?.expired || auto.expired)
        await finalize('structure-report', structure);
      let disposalTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          memory?.dispose(),
          new Promise<void>((resolve) => {
            disposalTimer = setTimeout(resolve, 1000);
          }),
        ]);
      } finally {
        if (disposalTimer) clearTimeout(disposalTimer);
      }
      if (pendingAttempt && (reading?.expired || auto.expired))
        await finalize('settlement', async () => {
          await writer.settle({
            attemptId: pendingAttempt!,
            state: 'failed',
            at: options.now().toISOString(),
            code: auto.expired ? 'run-wait-deadline' : 'step-deadline',
          });
          pendingAttempt = undefined;
        });
    }
    await finalize('answers', async () => {
      postRequests?.close();
      await answers?.flush(deps.responseMs);
      answerReport?.();
      answers?.dispose();
    });
    if (began) {
      if (pendingAttempt)
        await finalize('settlement', async () => {
          await writer.settle({
            attemptId: pendingAttempt!,
            state: 'failed',
            at: options.now().toISOString(),
            code:
              error instanceof ContextStop &&
              [
                'step-deadline',
                'run-wait-deadline',
                'canary-auto-undecided',
              ].includes(error.token)
                ? error.token
                : error instanceof CliError
                  ? error.code
                  : 'CONTEXT_FAILED',
          });
          pendingAttempt = undefined;
        });
      await finalize('network', async () => {
        await network?.flush();
        await pages?.flush();
      });
      if (
        endReason === 'canary' &&
        !error &&
        (!options.order ||
          (options.plan.refreshReplies &&
            (!automatic || !repliesAnswerChecked))) &&
        completed > 0
      ) {
        const written = await finalize('structure-report', structure);
        if (written)
          await finalize('manual-match', async () => {
            options.notice(`Structure report: ${reportPath}\n`);
            const accepting = confirmationWait('matches');
            confirmation.update({
              phase: 'match',
              result:
                options.lang === 'de'
                  ? 'Vergleiche die Beiträge mit der Prüfung. Passt akzeptiert die Stichprobe; Passt nicht lehnt sie ab.'
                  : 'Compare the posts with review. Matches accepts the canary; Does not match rejects it.',
            });
            matches = await Promise.race([
              accepting,
              cancelled,
              interrupted.then(() => false),
            ]);
            if (networkFailure) throw networkFailure;
            if (!matches) endReason = 'stopped-by-person';
          });
      }
      await finalize('network', async () => {
        await network?.flush();
      });
      let after: ProfileSnapshot | undefined;
      await finalize('snapshot', async () => {
        after = await profileSnapshot(options.profile);
        observedAfter = after;
      });
      const added =
        after?.extensionIds.filter((id) => !before.extensionIds.includes(id))
          .length ?? 0;
      const removed = after
        ? before.extensionIds.filter((id) => !after!.extensionIds.includes(id))
            .length
        : 0;
      await finalize('read-back', () => {
        if (automatic && endReason === 'canary' && !error)
          automaticReadbackCheck(
            accountBefore,
            accountAfter,
            added,
            removed,
            0,
          );
        else if (
          added ||
          accountBefore?.toLowerCase() !== accountAfter?.toLowerCase()
        )
          throw new ContextStop(
            'PLATFORM_CHECK',
            added ? 'extensions-added' : 'account-changed',
          );
      });
      const profileReport: BrowserProfileReport = {
        // These names come only from the last loaded list, never the open post.
        accountBefore,
        accountAfter,
        extensionsBefore: before.extensions,
        extensionsAfter: after?.extensions ?? before.extensions,
        changedFiles: after ? changedProfileFiles(before, after) : [],
        unexpectedRequests: network?.requests ?? [],
      };
      observedReport = profileReport;
      const bodyShapes: Record<string, string[]> = after
        ? {}
        : { profileReadback: ['unavailable'] };
      const groups = new Map<string, number>();
      for (const request of profileReport.unexpectedRequests) {
        const shape = `${request.method}|${request.operation ?? '*'}`;
        groups.set(shape, (groups.get(shape) ?? 0) + 1);
      }
      report.readback = {
        ...AccountReadbackSchema.parse({
          accountBeforeClass: accountBeforeClass ?? 'absent',
          accountAfterClass,
        }),
        accountSame:
          accountBefore !== null &&
          String(accountBefore).toLowerCase() ===
            (accountAfter as string | null)?.toLowerCase() &&
          profileNames.every(
            (name) => name.toLowerCase() === accountBefore?.toLowerCase(),
          ),
        profileObserved: Boolean(after),
        extensionsAdded: after ? added : null,
        extensionsRemoved: after ? removed : null,
        changedFiles: after ? profileReport.changedFiles.length : null,
        operations: [
          ...new Set(
            profileReport.unexpectedRequests
              .map((request) => request.operation)
              .filter(Boolean),
          ),
        ],
        requestGroups: [...groups].map(([shape, count]) => ({ shape, count })),
        readingRequestsNotice:
          'Instagram sends non-GET requests while reading. This rule does not identify every write.',
      };
      report.abortedHosts = network?.abortedHosts ?? {};
      await finalize('network', async () => {
        await network?.flush();
      });
      if (
        automatic &&
        !error &&
        !(options.plan.refreshReplies && !repliesAnswerChecked)
      )
        await finalize('automatic-check', assertAutomaticCanary);
      await finalize('structure-report', structure);
      await finalize('extension-report', async () => {
        // A failed snapshot must not masquerade as an unchanged profile. The
        // read-back report explicitly marks the last-known fallback as unobserved.
        await writeExtensionReport(
          options.profile,
          runId,
          before,
          after ?? before,
          { ...profileReport, profileObserved: Boolean(after) },
          network?.abortedHosts,
          'instagram',
        );
      });
      let ended = false,
        accepted = false;
      await finalize('network', async () => {
        await network?.flush();
      });
      await finalize('structure-report', structure);
      if (
        automatic &&
        endReason === 'canary' &&
        !error &&
        !(options.plan.refreshReplies && !repliesAnswerChecked)
      ) {
        accepted = await finalize('acceptance', async () => {
          guard();
          await options.store.browserOutcomeWriter().recordContextAudit(
            runId,
            options.plan.refreshReplies
              ? {
                  ...canaryAudit([], added, removed, 0),
                  commentsConfirmed: completed,
                }
              : canaryAudit(checks, added, removed, 0),
            undefined,
            true,
            {
              at: options.now().toISOString(),
              itemIds: checkedItemIds,
              imageNotApplicableIds,
              profileReport,
              ...(options.plan.refreshReplies
                ? {
                    refreshReplies: true,
                    repliesChecked: repliesAnswerChecked,
                  }
                : {}),
            },
          );
          ended = true;
        });
      }
      if (options.order && !accepted)
        await finalize('audit', async () => {
          await options.store
            .browserOutcomeWriter()
            .recordContextAudit(
              runId,
              canaryAudit(
                checks,
                added,
                removed,
                error instanceof CliError && error.code === 'UNEXPECTED_ACTION'
                  ? 1
                  : 0,
              ),
              error instanceof CliError
                ? error.code
                : error
                  ? 'CONTEXT_FAILED'
                  : undefined,
            );
        });
      if (!ended)
        ended = await finalize('end-run', async () => {
          await Promise.all([...deletionWarningWrites]);
          const kind = network?.warning ?? instagramWarningKind(error);
          if (!deletionWarning && kind)
            deletionWarning = {
              kind,
              at: options.now().toISOString(),
              zone: options.plan.timeZone,
            };
          if (deletionWarning) {
            endReason = 'platform-check';
            await options.store
              .browserOutcomeWriter()
              .recordXWarning(
                runId,
                deletionWarning.at,
                deletionWarning.zone,
                deletionWarning.kind,
                'instagram',
              );
          }
          await writer.endRun({
            runId,
            endedAt: options.now().toISOString(),
            endReason,
            bodyShapes,
            profileReport,
            ...(deletionWarning ? { instagramWarning: deletionWarning } : {}),
          });
        });
      if (
        ended &&
        (!options.order || options.plan.refreshReplies) &&
        endReason === 'canary' &&
        !error &&
        matches
      )
        await finalize('acceptance', async () => {
          await writer.acceptCanary(runId, options.now().toISOString());
        });
      if (error) await finalize('structure-report', structure);
      options.notice(`Read-back: ${JSON.stringify(report.readback)}\n`);
    }
    if (error) {
      report.stop = stopDetails(error);
      options.notice(
        `Stop detail: ${stopDetailText(error)}${report.cause ? `; stage=${report.cause.stage}; step=${report.cause.step}; run=${report.cause.runId}${report.cause.timedOut ? `; timedOut=${report.cause.timedOut}` : ''}` : ''}${report.stop.errorClass ? `; pageCrashes=${report.runtime.pageCrashes}; browserDisconnects=${report.runtime.browserDisconnects}; unexpectedPageCloses=${report.runtime.unexpectedPageCloses}` : ''}; retriesUsed=${report.retries.used}; retries=${JSON.stringify(report.retries.entries)}\n`,
      );
      announcedCause = report.cause;
    }
    if (reportPath) options.notice(`Structure report: ${reportPath}\n`);
    options.notice('Phase: ended\n');
    const text = contextEnd(
      options.order?.value.listDiagnostic &&
        error instanceof ContextStop &&
        error.code === 'CANCELLED'
        ? 'list-diagnostic'
        : endReason,
      options.lang,
      Boolean(options.order),
      error instanceof ContextStop ? error.token : undefined,
    );
    stage = 'projection';
    try {
      confirmation.update({ phase: 'ended', completed, result: text });
      options.session?.instagram(limitSignals.summary());
      options.session?.progress(
        (
          await instagramDailyCount(
            options.store,
            options.plan.accountKey,
            options.now(),
            options.plan.timeZone,
          )
        ).used,
        completed,
        (await options.store.browserJournal()).attempts.filter(
          (value) => value.runId === runId,
        ),
      );
      options.session?.finish(
        { endReason, profileReport: observedReport },
        error,
        observedAfter,
      );
      options.notice(text + '\n');
    } catch (projectionError) {
      retain(projectionError);
      options.session?.failed(projectionError);
    } finally {
      waits.abort();
      await finalize('browser-close', async () => {
        if (options.order) runtime?.closing();
        if (context) await deps.close(context, Boolean(options.order));
      });
      network?.dispose();
      pages?.dispose();
      await finalize('confirmation-close', () => confirmation.close());
      options.signal.removeEventListener('abort', stop);
      process.removeListener('SIGINT', stop);
      process.removeListener('SIGTERM', stop);
    }
    if (report.cause && persistedCause !== report.cause)
      await finalize('structure-report', structure);
    runtime?.dispose();
    if (runtime && persistedRuntime !== runtime.version)
      await finalize('structure-report', structure);
    if (report.cause && announcedCause !== report.cause) {
      report.stop = stopDetails(error);
      options.notice(
        `Stop detail: ${stopDetailText(error)}; stage=${report.cause.stage}; step=${report.cause.step}; run=${report.cause.runId}${report.cause.timedOut ? `; timedOut=${report.cause.timedOut}` : ''}${report.stop.errorClass ? `; pageCrashes=${report.runtime.pageCrashes}; browserDisconnects=${report.runtime.browserDisconnects}; unexpectedPageCloses=${report.runtime.unexpectedPageCloses}` : ''}; retriesUsed=${report.retries.used}; retries=${JSON.stringify(report.retries.entries)}\n`,
      );
    }
  }
  if (error) throw contextFailure(error, options.lang);
  return {
    completed,
    steps: options.plan.canary ? commentsTried : steps,
    runId,
    endReason,
  };
}
export function runContext(options: ContextOptions) {
  return runContextWithDependencies(
    options,
    options.windowPlacement
      ? {
          ...productionContext,
          launch: (profile, executable) =>
            launchRunBrowser(
              profile,
              executable,
              options.windowPlacement,
              true,
            ),
        }
      : productionContext,
  );
}
