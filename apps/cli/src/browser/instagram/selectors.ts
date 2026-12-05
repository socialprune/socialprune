import type { Locator, Page } from 'playwright-core';
import type { Item } from '@socialprune/core';
import { ContextStop, PostReadShape } from './report.ts';
import type {
  ListTimeoutDiagnostic,
  RowSignatureDiagnostic,
} from './report.ts';
import { normalize, ownerName } from './plan.ts';
import {
  readRowShapes,
  rowLines,
  rowTrailingClass,
  rowTrailingLabel,
  trailingLineAllowed,
  trailingLineFeatures,
} from './row-shape.ts';
import { mediaAreaFromSnapshot } from './media-source.ts';
import { humanInputFor } from './human-input.ts';
import type { MediaArea } from './media-source.ts';

export const SECOND_SOURCE_KEYS = Object.freeze({
  code: 'code',
  owner: ['user', 'username'],
  time: 'taken_at',
  caption: ['caption', 'text'],
  image: ['image_versions2', 'candidates'],
});
export const CLICK_NAMES = [
  'Sort & filter',
  'Oldest to newest',
  'Newest to oldest',
  'Apply',
  'Load more comments',
  'View replies',
] as const;
export const POST_SCROLL_ACTION = 'post-comments-wheel' as const;
export type Click =
  | { kind: 'named'; name: (typeof CLICK_NAMES)[number] }
  | { kind: 'row'; index: number };
export function rows(page: Page): Locator {
  return page
    .locator('[role="button"][aria-label]')
    .filter({ has: page.locator('img') });
}
export async function clickAllowed(
  page: Page,
  click: Click,
  before: () => void,
  dispatched?: () => void,
): Promise<void> {
  before();
  await checkPage(page);
  let locator: Locator;
  if (
    click.kind === 'named' &&
    CLICK_NAMES.some((name) => name === click.name)
  ) {
    locator = page.getByRole('button', { name: click.name, exact: true });
    if (click.name === 'View replies')
      locator = page
        .locator('main')
        .getByRole('button', { name: click.name, exact: true })
        .first();
  } else if (
    click.kind === 'row' &&
    Number.isSafeInteger(click.index) &&
    click.index >= 0
  )
    locator = rows(page).nth(click.index);
  else throw new ContextStop('UNEXPECTED_ACTION', 'unexpected-action');
  if ((await locator.count()) !== 1 || !(await locator.isVisible()))
    throw new ContextStop('INSTAGRAM_SHAPE_CHANGED', 'filter-control');
  // HUMAN-1: only reading runs whose written order sets humanInput register
  // an input; the allow-list and page checks above ran first either way.
  const human = humanInputFor(page);
  if (human) {
    await human.pause();
    before();
    await checkPage(page);
    if (
      await human.click(page, locator, () => {
        before();
        dispatched?.();
      })
    )
      return;
    // Today's click; it may navigate, so the box is read before it.
    const box = await locator.boundingBox({ timeout: 5000 }).catch(() => null);
    before();
    dispatched?.();
    await locator.click({ timeout: 5000 });
    if (box)
      human.placed(page, {
        x: box.x + box.width / 2,
        y: box.y + box.height / 2,
      });
    return;
  }
  before();
  dispatched?.();
  await locator.click({ timeout: 5000 });
}
export async function checkPage(page: Page): Promise<void> {
  if (page.isClosed())
    throw new ContextStop('PLATFORM_CHECK', 'browser-closed');
  const path = new URL(page.url()).pathname;
  for (const [pattern, token] of [
    [/\/accounts\/login/, 'login'],
    [/\/challenge/, 'challenge'],
    [/\/checkpoint/, 'checkpoint'],
  ] as const)
    if (pattern.test(path)) throw new ContextStop('PLATFORM_CHECK', token);
  const lang = await page.locator('html').getAttribute('lang');
  if (!lang?.toLowerCase().startsWith('en'))
    throw new ContextStop('PAGE_LANGUAGE', 'page-language');
  for (const [text, token] of [
    ['Try again later', 'rate-limit'],
    ['Something went wrong', 'notice-error'],
    ['Your account has been suspended', 'locked'],
    ['Your account has been locked', 'locked'],
  ] as const)
    if (await page.getByText(text, { exact: true }).count())
      throw new ContextStop('PLATFORM_CHECK', token);
  for (const text of [
    'Action Blocked',
    'Try again later',
    'We restrict certain activity',
  ])
    if (
      await instagramNoticeContainers(page)
        .getByText(text, { exact: false })
        .count()
    )
      throw new ContextStop('PLATFORM_CHECK', 'rate-limit');
}
export function instagramNoticeContainers(page: Page): Locator {
  return page
    .locator(
      'xpath=//*[@role="dialog" or @role="alertdialog" or @role="alert"][not(ancestor::main or ancestor::article or ancestor::*[@dir="auto"])]',
    )
    .filter({
      hasNot: page.locator('main, article, a[href*="/c/"]'),
    });
}
const AGE_UNITS =
  '(?:y|w|d|h|m|s|years?|weeks?|days?|hours?|minutes?|seconds?)';
const ROW_PATTERN = new RegExp(
  `^([A-Za-z0-9_.]{1,30})\\s+(.+?)\\s+(\\d+\\s*${AGE_UNITS})$`,
);
const AGE_PATTERN = new RegExp(`^(\\d+)\\s*(${AGE_UNITS})$`);
/**
 * One list row as ROW_PATTERN reads it. ROW-TRAIL-2: a single last line right
 * after the age line is set aside structurally when trailingLineAllowed says
 * so; it never becomes comment text and its words never decide. A row whose
 * age line is followed by a second age is refused. Every other shape is read
 * or refused as before.
 */
export function parseRow(raw: string, handles: readonly string[] = []) {
  const lines = rowLines(raw),
    last = lines.at(-1) ?? '',
    afterAge = lines.length >= 3 && AGE_PATTERN.test(lines.at(-2)!);
  let trailing: string | null = null;
  if (AGE_PATTERN.test(last)) {
    if (afterAge) return null;
  } else if (afterAge && trailingLineAllowed(last, handles)) trailing = last;
  const match = ROW_PATTERN.exec(
    trailing === null
      ? normalize(raw)
      : normalize(lines.slice(0, -1).join('\n')),
  );
  if (!match) return null;
  // The row's own username as its trailing line is a handle line, not a label.
  if (trailing !== null && match[1]!.toLowerCase() === trailing.toLowerCase())
    return null;
  return { username: match[1]!, text: match[2]!, age: match[3]!, trailing };
}
/** Coarse oldest-list diagnostic only; comment confirmation uses permalink time. */
export function relativeAgeMs(value: string): number | null {
  const match = AGE_PATTERN.exec(value);
  if (!match) return null;
  // A displayed year is rounded by Instagram. Use an average calendar year for
  // this diagnostic, never as evidence of a comment's exact creation time.
  const units: Record<string, number> = {
    y: 31557600000,
    w: 604800000,
    d: 86400000,
    h: 3600000,
    m: 60000,
    s: 1000,
  };
  const age = Number(match[1]) * units[match[2]![0]!]!;
  return Number.isFinite(age) ? age : null;
}
export interface RowReadCounts {
  oldestSortStructure?: {
    before: import('./report.ts').SortControlStructure;
    after: import('./report.ts').SortControlStructure;
  };
  rowShapeHandle?: string;
  rowShape?: import('./report.ts').RowShapeDiagnostic;
  /** Maximum simultaneous empty matches seen within one list load. */
  emptySkipped: number;
  /** Exact own-handle and age rows without comment text, never candidates. */
  handleOnlySkipped?: number;
  /** ROW-TRAIL-1/2: maxima of accepted trailing-line rows per class and feature. */
  trailingLabelRows?: import('./report.ts').TrailingLabelRows;
  /** Maximum simultaneous other-name rows within one step's list loads. */
  otherName: number;
  listTimeout?: ListTimeoutDiagnostic;
  rowSignature?: RowSignatureDiagnostic;
  regions?: import('zod').z.infer<
    typeof import('./report.ts').ListRegionsSchema
  >;
  diagnostic?: import('./report.ts').ListRowDiagnostic;
  initialDiagnostic?: import('./report.ts').ListRowDiagnostic;
  unfilteredDiagnostic?: import('./report.ts').ListNavigation;
  unfilteredOldestSortApplied?: boolean;
  dialogClosedDiagnostic?: import('./report.ts').ListNavigation;
  filterDialogClosedObserved?: boolean;
  afterDialogSameAsAfterApply?: boolean;
  windowDiagnostic?: import('./report.ts').ListWindow;
  filteredProbe?: import('./report.ts').FilteredProbe;
  newestProbe?: import('./report.ts').NewestProbe;
  widenedProbes?: import('./report.ts').WidenedProbe[];
  /** B2.3: count-only shapes of the read's text-less rows. */
  textlessRows?: ReturnType<
    typeof import('./matching.ts').textlessDiagnostic
  > & { observationFailed: boolean };
}
export function accountMatches(
  expected: string,
  outsideProfilePaths: readonly string[],
  entries: readonly { username: string }[],
): boolean {
  const handle = expected.toLowerCase();
  return (
    outsideProfilePaths.some(
      (path) =>
        /^\/[A-Za-z0-9_.]{1,30}\/$/.test(path) &&
        path.toLowerCase() === `/${handle}/`,
    ) && entries.some((row) => row.username.toLowerCase() === handle)
  );
}
export async function outsideProfilePaths(page: Page): Promise<string[]> {
  const anchors = page.locator('xpath=//a[@href][not(ancestor::main)]'),
    origin = new URL(page.url()).origin,
    paths: string[] = [];
  for (const anchor of await anchors.all()) {
    const href = await anchor.getAttribute('href');
    if (href === null) continue;
    try {
      const url = new URL(href, origin);
      if (
        url.origin === origin &&
        url.href === url.origin + url.pathname &&
        (href === url.pathname || href === url.href)
      )
        paths.push(url.pathname);
    } catch {
      continue;
    }
  }
  return paths;
}
export async function readRows(
  page: Page,
  counts?: RowReadCounts,
  expectedHandle?: string,
): Promise<{ username: string; text: string; age: string; index: number }[]> {
  const result = [];
  const entries = rows(page);
  const texts = await entries.allInnerTexts();
  const handleOnly = (text: string) => {
    const lines = text
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter(Boolean);
    return (
      expectedHandle !== undefined &&
      lines.length === 2 &&
      lines[0] === expectedHandle &&
      AGE_PATTERN.test(lines[1]!)
    );
  };
  if (counts) {
    counts.emptySkipped = Math.max(
      counts.emptySkipped,
      texts.filter((text) => !normalize(text)).length,
    );
    counts.handleOnlySkipped = Math.max(
      counts.handleOnlySkipped ?? 0,
      texts.filter(handleOnly).length,
    );
  }
  const handles = [
    ...(expectedHandle === undefined ? [] : [expectedHandle]),
    ...(counts?.rowShapeHandle === undefined ? [] : [counts.rowShapeHandle]),
  ];
  const refuse = async (index: number): Promise<never> => {
    if (counts?.rowShapeHandle !== undefined)
      counts.rowShape = await readRowShapes(
        entries,
        texts,
        counts.rowShapeHandle,
        new URL(page.url()).origin,
        (value, at) => at !== index && parseRow(value, handles) !== null,
      );
    const stop = new ContextStop('INSTAGRAM_SHAPE_CHANGED', 'row-structure');
    stop.trailingClass = rowTrailingClass(texts[index]!);
    throw stop;
  };
  const parsed: {
    index: number;
    row: NonNullable<ReturnType<typeof parseRow>>;
  }[] = [];
  for (let index = 0; index < texts.length; index++) {
    const raw = normalize(texts[index]!);
    if (!raw || handleOnly(texts[index]!)) continue;
    const match = parseRow(texts[index]!, handles);
    if (!match) await refuse(index);
    else parsed.push({ index, row: match });
  }
  // ROW-TRAIL-2: a row with a trailing line may carry no link beyond the most
  // any ordinary row of the same read carries.
  if (parsed.some(({ row }) => row.trailing !== null)) {
    const anchors = async (index: number) =>
      entries.nth(index).locator('a[href]').count();
    let ordinary = 0;
    for (const { index, row } of parsed)
      if (row.trailing === null)
        ordinary = Math.max(ordinary, await anchors(index));
    for (const { index, row } of parsed)
      if (row.trailing !== null && (await anchors(index)) > ordinary)
        await refuse(index);
  }
  const read = emptyTrailingRows();
  for (const { index, row } of parsed) {
    if (row.trailing !== null) {
      read[TRAILING_KEYS[rowTrailingLabel(row.trailing)]]++;
      const feature = trailingLineFeatures(row.trailing);
      if (feature.letterOnly) read.features.letterOnly++;
      if (feature.digits) read.features.digits++;
      if (feature.nonAscii) read.features.nonAscii++;
      read.features.words[feature.words]++;
      read.features.lengthBucket[feature.lengthBucket]++;
    }
    result.push({
      username: row.username,
      text: row.text,
      age: row.age,
      index,
    });
  }
  if (counts && parsed.some(({ row }) => row.trailing !== null))
    counts.trailingLabelRows = maxTrailingRows(counts.trailingLabelRows, read);
  return result;
}
type TrailingRows = import('./report.ts').TrailingLabelRows;
const TRAILING_KEYS = {
  edited: 'edited',
  'see-translation': 'seeTranslation',
  pinned: 'pinned',
  translated: 'translated',
  reply: 'reply',
  hidden: 'hidden',
  'liked-by-creator': 'likedByCreator',
  author: 'author',
  creator: 'creator',
  other: 'other',
} as const;
function emptyTrailingRows(): TrailingRows {
  return {
    edited: 0,
    seeTranslation: 0,
    pinned: 0,
    translated: 0,
    reply: 0,
    hidden: 0,
    likedByCreator: 0,
    author: 0,
    creator: 0,
    other: 0,
    features: {
      letterOnly: 0,
      digits: 0,
      nonAscii: 0,
      words: { one: 0, two: 0, threePlus: 0 },
      lengthBucket: { '1-10': 0, '11-20': 0, '21-30': 0 },
    },
  };
}
/** Field-wise maxima over a step's reads, like the other list counts. */
function maxTrailingRows(
  prior: TrailingRows | undefined,
  read: TrailingRows,
): TrailingRows {
  if (!prior) return read;
  const max = <T extends Record<string, number>>(a: T, b: T) =>
    Object.fromEntries(
      Object.keys(a).map((key) => [key, Math.max(a[key]!, b[key]!)]),
    ) as T;
  const { features: priorFeatures, ...priorClasses } = prior,
    { features, ...classes } = read;
  return {
    ...max(priorClasses, classes),
    features: {
      letterOnly: Math.max(priorFeatures.letterOnly, features.letterOnly),
      digits: Math.max(priorFeatures.digits, features.digits),
      nonAscii: Math.max(priorFeatures.nonAscii, features.nonAscii),
      words: max(priorFeatures.words, features.words),
      lengthBucket: max(priorFeatures.lengthBucket, features.lengthBucket),
    },
  };
}
/** Counts only; semantic status/loading roles are not empty-result proof. */
export async function listTimeoutRows(page: Page) {
  try {
    return await listDiagnosticRead(async () => {
      const containers = page.locator('[role="button"][aria-label]');
      const texts = await containers.allInnerTexts();
      let readableRows = 0,
        imageOnlyRows = 0;
      for (const [index, text] of texts.entries()) {
        if (normalize(text)) readableRows++;
        else if ((await containers.nth(index).locator('img').count()) > 0)
          imageOnlyRows++;
      }
      return {
        rowContainers: texts.length,
        readableRows,
        imageOnlyRows,
        statusElementPresent:
          (await page.locator('main [role="status"]').count()) > 0,
        busyElementPresent:
          (await page
            .locator('main [aria-busy="true"],main [role="progressbar"]')
            .count()) > 0,
        rowsObserved: true,
      };
    });
  } catch {
    return {
      rowContainers: 0,
      readableRows: 0,
      imageOnlyRows: 0,
      statusElementPresent: false,
      busyElementPresent: false,
      rowsObserved: false,
    };
  }
}
/** Final selected labels are compared in memory; dates and labels never leave. */
export async function filterWindowMatches(
  page: Page,
  planned: readonly [string, string],
) {
  try {
    return await listDiagnosticRead(async () => {
      const dialog = page
        .getByRole('button', { name: 'Oldest to newest', exact: true })
        .locator('xpath=ancestor::*[@role="dialog"][1]');
      const start = dialog.getByText(/^start date$/i),
        end = dialog.getByText(/^end date$/i),
        all = dialog.locator('select');
      if (
        (await all.count()) !== 6 ||
        (await start.count()) !== 1 ||
        (await end.count()) !== 1
      )
        throw new Error('Filter readback unavailable');
      const groups = [
        all
          .and(start.locator('xpath=following::select'))
          .and(end.locator('xpath=preceding::select')),
        all.and(end.locator('xpath=following::select')),
      ];
      const matches: boolean[] = [];
      const months = [
        'January',
        'February',
        'March',
        'April',
        'May',
        'June',
        'July',
        'August',
        'September',
        'October',
        'November',
        'December',
      ];
      for (const [index, group] of groups.entries()) {
        if ((await group.count()) !== 3)
          throw new Error('Filter group unavailable');
        const values: Partial<Record<'year' | 'month' | 'day', number>> = {};
        for (const select of await group.all()) {
          const labels = await select.locator('option').allInnerTexts(),
            selected = await select.locator('option:checked').allInnerTexts();
          if (selected.length !== 1 || !labels.includes(selected[0]!))
            throw new Error('Filter selection unavailable');
          const kind = labels.every((label) => /^\d{4}$/.test(label))
            ? 'year'
            : labels.every((label) => /^\d{1,2}$/.test(label))
              ? 'day'
              : labels.every((label) => months.includes(label))
                ? 'month'
                : null;
          if (!kind || values[kind] !== undefined)
            throw new Error('Filter selection unknown');
          values[kind] =
            kind === 'month'
              ? months.indexOf(selected[0]!) + 1
              : Number(selected[0]);
        }
        const [year, month, day] = planned[index]!.split('-').map(Number);
        matches.push(
          values.year === year && values.month === month && values.day === day,
        );
      }
      return {
        readbackObserved: true,
        startMatches: matches[0]!,
        endMatches: matches[1]!,
      };
    });
  } catch {
    return { readbackObserved: false, startMatches: false, endMatches: false };
  }
}
/** Diagnostics have a fixed one-second read budget, never a platform retry. */
async function listDiagnosticRead<T>(read: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      read(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error('List diagnostic read expired')),
          1000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
/** CDP DOM events count changes without injecting a page observer or keeping values. */
export async function observeListDomChanges(page: Page) {
  let client:
    | Awaited<ReturnType<ReturnType<Page['context']>['newCDPSession']>>
    | undefined;
  let observed = false,
    failed = false,
    disposed = false,
    appliedAt: number | undefined,
    last: number | null = null,
    changes = 0;
  const change = () => {
    if (observed && appliedAt !== undefined) {
      changes++;
      last = performance.now();
    }
  };
  const events = [
    'DOM.childNodeInserted',
    'DOM.childNodeRemoved',
    'DOM.childNodeCountUpdated',
    'DOM.attributeModified',
    'DOM.attributeRemoved',
    'DOM.characterDataModified',
    'DOM.documentUpdated',
  ] as const;
  const dispose = async () => {
    if (disposed) return;
    disposed = true;
    if (!client) return;
    for (const event of events) client.off(event, change);
    try {
      await listDiagnosticRead(() => client!.detach());
    } catch {
      failed = true;
    }
  };
  try {
    await listDiagnosticRead(async () => {
      client = await page.context().newCDPSession(page);
      if (disposed) {
        try {
          await listDiagnosticRead(() => client!.detach());
        } catch {
          failed = true;
        }
        return;
      }
      await client.send('DOM.enable');
      if (disposed) return;
      await client.send('DOM.getDocument', { depth: -1 });
      if (disposed) return;
      for (const event of events) client.on(event, change);
      observed = true;
    });
  } catch {
    failed = true;
    await dispose();
  }
  return {
    applied() {
      appliedAt = performance.now();
    },
    summary() {
      const now = performance.now();
      return {
        observed,
        changes,
        lastChangeAfterApplyMs:
          last === null || appliedAt === undefined
            ? null
            : Math.max(0, Math.round(last - appliedAt)),
        observedForMs:
          appliedAt === undefined
            ? 0
            : Math.max(0, Math.round(now - appliedAt)),
      };
    },
    get failed() {
      return failed;
    },
    dispose,
  };
}
export function rowCandidate(shown: string, expected: string): boolean {
  const value = normalize(shown),
    target = normalize(expected);
  if (value === target) return true;
  const prefix = value.replace(/(?:\u2026|\.\.\.)$/, '');
  return prefix !== value && prefix.length >= 20 && target.startsWith(prefix);
}
export function utcWindow(at: string): [string, string] {
  const date = new Date(at).getTime();
  return [
    new Date(date - 86400000).toISOString().slice(0, 10),
    new Date(date + 86400000).toISOString().slice(0, 10),
  ];
}
export function postAddress(
  input: string,
  origin: string,
  commentId?: string,
): { kind: 'p' | 'reel'; code: string } | null {
  try {
    const url = new URL(input),
      match = (
        commentId && /^\d{1,40}$/.test(commentId)
          ? new RegExp(`^/(p|reel)/([A-Za-z0-9_-]{1,64})/c/${commentId}/$`)
          : /^\/(p|reel)\/([A-Za-z0-9_-]{1,64})\/?$/
      ).exec(url.pathname);
    return url.origin === origin && input === origin + url.pathname && match
      ? { kind: match[1] as 'p' | 'reel', code: match[2]! }
      : null;
  } catch {
    return null;
  }
}
/**
 * IG-OWNER-DIAG-1 (probe 03557710): which part of ownerMatchesProfile held,
 * as closed booleans, counts and one closed text class. No names, texts, IDs
 * or URLs. Diagnostic only; the rule itself is unchanged.
 */
export interface OwnerProfileFacts {
  firstProfileIsOwner: boolean;
  firstTextProfileExists: boolean;
  firstTextProfileIsOwner: boolean;
  firstTextProfileTextEqualsUsername: boolean;
  profileLinks: number;
  distinctProfileNames: number;
  firstTextProfileText: OwnerTextClass;
  /** REV1: the first profile link with text that names the owner. */
  ownerTextLinkExists: boolean;
  ownerTextLinkTextEqualsUsername: boolean;
  ownerTextLinkClass: OwnerTextClass;
  /** REV1: profile links whose single segment is a known site section. */
  profileLinksSingleSegmentNonAccount: number;
}
type OwnerTextClass =
  'username' | 'username-prefix' | 'display-name-like' | 'empty' | 'other';
// REV1: single path segments that are Instagram sections, not accounts.
const NON_ACCOUNT_SEGMENTS = new Set([
  'explore',
  'reels',
  'direct',
  'accounts',
  'stories',
  'about',
  'legal',
  'p',
  'reel',
]);
function textClassOf(
  link: { username: string; text: string } | undefined,
): OwnerTextClass {
  if (!link) return 'empty';
  if (link.text === link.username) return 'username';
  if (link.text.startsWith(`${link.username} `)) return 'username-prefix';
  if (/\s/.test(link.text) || !/^[a-z0-9_.]{1,30}$/.test(link.text))
    return 'display-name-like';
  return 'other';
}
export function ownerProfileFacts(
  profiles: readonly { username: string; text: string }[],
  owner: string,
): OwnerProfileFacts {
  const first = profiles[0];
  const text = profiles.find((profile) => profile.text !== '');
  const own = ownerName(owner);
  const ownerText = profiles.find(
    (profile) => profile.text !== '' && ownerName(profile.username) === own,
  );
  const textClass = () => textClassOf(text);
  return {
    firstProfileIsOwner:
      first !== undefined && ownerName(first.username) === own,
    firstTextProfileExists: text !== undefined,
    firstTextProfileIsOwner:
      text !== undefined && ownerName(text.username) === own,
    firstTextProfileTextEqualsUsername:
      text !== undefined && text.text === text.username,
    profileLinks: profiles.length,
    distinctProfileNames: new Set(
      profiles.map((profile) => ownerName(profile.username)),
    ).size,
    firstTextProfileText: textClass(),
    ownerTextLinkExists: ownerText !== undefined,
    ownerTextLinkTextEqualsUsername:
      ownerText !== undefined && ownerText.text === ownerText.username,
    ownerTextLinkClass: textClassOf(ownerText),
    profileLinksSingleSegmentNonAccount: profiles.filter((profile) =>
      NON_ACCOUNT_SEGMENTS.has(profile.username.toLowerCase()),
    ).length,
  };
}
export interface PostProjection {
  kind: 'p' | 'reel';
  code: string;
  owner: string;
  ownerCount: number;
  ownerMatchesProfile: boolean;
  /** IG-OWNER-DIAG-1: diagnostics only; absent in hand-built projections. */
  ownerProfile?: OwnerProfileFacts;
  caption: string | null;
  captionComplete: boolean;
  createdAt: string | null;
  comments: { username: string; text: string; id: string; createdAt: string }[];
  element: Locator;
}
function timestamp(value: string | null): string | null {
  return value && Number.isFinite(Date.parse(value))
    ? new Date(value).toISOString()
    : null;
}
export async function readPost(
  page: Page,
  origin: string,
  commentId?: string,
): Promise<PostProjection> {
  // POST-READ-1: same code and token as before, with a closed site.
  const address = postAddress(page.url(), origin, commentId);
  if (!address) throw new PostReadShape('read-address');
  const element = await postElement(page, origin, commentId);
  if (!element) throw new PostReadShape('read-element');
  const ownLinks = await postLinks(element, address);
  if (!ownLinks.length) throw new PostReadShape('read-links');
  const names = new Set(ownLinks.map((link) => ownerName(link.owner)));
  const owner = ownLinks[0]!.owner;
  const profiles = await profileLinks(element);
  const firstProfile = profiles[0];
  const firstTextProfile = profiles.find((profile) => profile.text !== '');
  const ownerMatchesProfile =
    firstProfile !== undefined &&
    ownerName(firstProfile.username) === ownerName(owner) &&
    firstTextProfile !== undefined &&
    ownerName(firstTextProfile.username) === ownerName(owner) &&
    firstTextProfile.text === firstTextProfile.username;
  const times = new Set(ownLinks.map((link) => link.createdAt));
  const createdAt = times.size === 1 ? ownLinks[0]!.createdAt : null;
  const comments = [];
  for (const permalink of await element.locator('a[href*="/c/"]').all()) {
    const match = new RegExp(
      `^/(?:p|reel)/${address.code}/c/([0-9]{1,40})/$`,
    ).exec((await permalink.getAttribute('href')) ?? '');
    const time = permalink.locator('time[datetime]');
    if (!match || (await time.count()) !== 1) continue;
    const at = timestamp(await time.getAttribute('datetime'));
    if (!at) continue;
    const block = permalink.locator('xpath=ancestor::*[3]');
    if ((await block.locator('xpath=ancestor::main').count()) !== 1) continue;
    const content = await textBlock(block);
    if (!content?.text) continue;
    // Each timestamped permalink remains a candidate, including two in one
    // block. Ambiguous matching comments must still settle as several.
    comments.push({
      username: content.username,
      text: content.text,
      id: match[1]!,
      createdAt: at,
    });
  }
  const captions = [];
  let captionBlockSeen = false;
  for (const profile of profiles) {
    if (ownerName(profile.username) !== ownerName(owner) || !profile.text)
      continue;
    const row = profile.element.locator('xpath=ancestor::*[4]');
    if (
      (await row.locator('xpath=ancestor::main').count()) !== 1 ||
      (await row.locator('a[href*="/c/"]').count()) !== 0
    )
      continue;
    captionBlockSeen = true;
    const block = row.locator('xpath=ancestor::*[3]');
    const content = await captionText(block, owner);
    if (content !== null)
      captions.push({
        text: content,
        complete:
          (await block
            .getByRole('button', { name: 'more', exact: true })
            .count()) === 0,
      });
  }
  const caption = captions.length === 1 ? captions[0]! : null;
  return {
    ...address,
    owner,
    ownerCount: names.size,
    ownerMatchesProfile,
    ownerProfile: ownerProfileFacts(profiles, owner),
    caption: caption?.text.slice(0, 10000) ?? null,
    captionComplete: caption
      ? caption.complete && caption.text.length <= 10000
      : !captionBlockSeen,
    createdAt,
    comments,
    element,
  };
}
async function profileLinks(element: Locator, timeout?: number) {
  const profiles = [];
  for (const anchor of await element.locator('a[href]').all()) {
    const match = /^\/([A-Za-z0-9_.]{1,30})\/$/.exec(
      (await anchor.getAttribute('href', { timeout })) ?? '',
    );
    if (match)
      profiles.push({
        username: match[1]!,
        text: normalize(await anchor.innerText({ timeout })),
        element: anchor,
      });
  }
  return profiles;
}
export async function textBlock(block: Locator, timeout?: number) {
  if (
    (await block.locator('xpath=self::div').count()) !== 1 ||
    (await block.locator(':scope > *').count()) !== 2 ||
    (await block.locator(':scope > div').count()) !== 2
  )
    return null;
  const row = block.locator(':scope > div').first();
  if (
    (await row.locator(':scope > *').count()) !== 2 ||
    (await row.locator(':scope > span[dir="auto"]').count()) !== 2
  )
    return null;
  const profiles = await profileLinks(row, timeout);
  if (profiles.length !== 1) return null;
  const profile = profiles[0]!;
  if (
    profile.text !== profile.username ||
    (await profile.element.locator('img').count()) !== 0
  )
    return null;
  // Name and time occupy the first row. Only the separate text row can supply
  // content; its hashtags and mentions remain text, never author evidence.
  const textRow = block.locator(':scope > div').nth(1);
  const text = textRow.locator(':scope > span[dir="auto"]');
  if (
    (await textRow.locator(':scope > *').count()) !== 1 ||
    (await text.count()) !== 1 ||
    (await text
      .locator('xpath=ancestor::a | ancestor::span[@dir="auto"]')
      .count()) !== 0 ||
    (await text
      .locator('time,button,img,[role="button"],a[href*="/c/"]')
      .count()) !== 0
  )
    return null;
  return {
    username: profile.username,
    text: normalize(await text.innerText({ timeout })),
  };
}
async function captionText(
  block: Locator,
  owner: string,
): Promise<string | null> {
  if (
    (await block.locator('xpath=self::div').count()) !== 1 ||
    (await block.locator('xpath=ancestor::main').count()) !== 1 ||
    (await block.locator('a[href*="/c/"]').count()) !== 0 ||
    (await block.locator(':scope > *').count()) !== 2 ||
    (await block.locator(':scope > span[dir="auto"]').count()) !== 1 ||
    (await block.locator(':scope > div').count()) !== 1
  )
    return null;
  const wrapper = block.locator(':scope > span[dir="auto"]');
  const content = wrapper.locator(':scope > div');
  if (
    (await wrapper.locator(':scope > *').count()) !== 1 ||
    (await content.count()) !== 1 ||
    (await content.locator(':scope > *').count()) !== 2 ||
    (await content.locator(':scope > div').count()) !== 1 ||
    (await content.locator(':scope > span:not([dir])').count()) !== 1
  )
    return null;
  const row = content.locator(':scope > div');
  const profiles = await profileLinks(row);
  const time = row.locator('time[datetime]');
  if (
    profiles.length !== 1 ||
    profiles[0]!.text !== profiles[0]!.username ||
    ownerName(profiles[0]!.username) !== ownerName(owner) ||
    (await profiles[0]!.element.locator('img').count()) !== 0 ||
    (await time.count()) !== 1 ||
    (await time.locator('xpath=ancestor::a').count()) !== 0 ||
    timestamp(await time.getAttribute('datetime')) === null
  )
    return null;
  const text = content.locator(':scope > span:not([dir])');
  if (
    (await text
      .locator('time,img,button,[role="button"],a[href*="/c/"]')
      .count()) !== 0
  )
    return null;
  return normalize(await text.innerText());
}
async function postLinks(
  element: Locator,
  address: { kind: 'p' | 'reel'; code: string },
) {
  const links = [];
  const pattern = new RegExp(
    `^/([A-Za-z0-9_.]{1,30})/(?:p|reel)/${address.code}/$`,
  );
  for (const anchor of await element.locator('a[href]').all()) {
    const match = pattern.exec((await anchor.getAttribute('href')) ?? '');
    if (!match) continue;
    const time = anchor.locator('time[datetime]');
    links.push({
      owner: match[1]!,
      createdAt:
        (await time.count()) === 1
          ? timestamp(await time.getAttribute('datetime'))
          : null,
    });
  }
  return links;
}
export async function postElement(
  page: Page,
  origin: string,
  commentId?: string,
): Promise<Locator | null> {
  const address = postAddress(page.url(), origin, commentId);
  const element = page.locator('main');
  if (!address || (await element.count()) !== 1) return null;
  const links = await postLinks(element, address);
  return links.some((link) => link.createdAt !== null) ? element : null;
}
export async function scrollPostComments(
  page: Page,
  origin: string,
  before: () => void,
  commentId?: string,
): Promise<boolean> {
  before();
  await checkPage(page);
  const element = await postElement(page, origin, commentId);
  const address = postAddress(page.url(), origin, commentId);
  if (!element || !address) return false;
  let permalink: Locator | undefined;
  let href: string | null = null;
  for (const link of await element.locator('a[href*="/c/"]').all()) {
    const value = await link.getAttribute('href');
    if (
      new RegExp(`^/(?:p|reel)/${address.code}/c/[0-9]{1,40}/$`).test(
        value ?? '',
      ) &&
      (await link.locator('time[datetime]').count()) === 1
    ) {
      permalink = link;
      href = value;
      break;
    }
  }
  if (!permalink || !href) return false;
  const client = await page.context().newCDPSession(page);
  try {
    await client.send('DOM.enable');
    await client.send('CSS.enable');
    const root = await client.send('DOM.getDocument', { depth: -1 });
    const main = await client.send('DOM.querySelector', {
      nodeId: root.root.nodeId,
      selector: 'main',
    });
    const target = await client.send('DOM.querySelector', {
      nodeId: main.nodeId,
      selector: `a[href="${href}"]`,
    });
    type Node = typeof root.root;
    const pathTo = (node: Node): Node[] | null => {
      if (node.nodeId === target.nodeId) return [node];
      for (const child of node.children ?? []) {
        const path = pathTo(child);
        if (path) return [node, ...path];
      }
      return null;
    };
    const path = pathTo(root.root)?.filter((node) => node.nodeType === 1);
    if (!path) return false;
    const ancestors = permalink.locator('xpath=ancestor::*');
    // Both paths are in document order. Stop at main rather than choosing a
    // page scroller outside the checked post's comment column.
    for (let index = path.length - 2; index >= 0; index--) {
      if (path[index]!.nodeId === main.nodeId) break;
      const style = await client.send('CSS.getComputedStyleForNode', {
        nodeId: path[index]!.nodeId,
      });
      if (
        !style.computedStyle.some(
          ({ name, value }) =>
            name === 'overflow-y' && (value === 'auto' || value === 'scroll'),
        )
      )
        continue;
      const box = await ancestors.nth(index).boundingBox();
      if (!box || box.width <= 0 || box.height <= 0) return false;
      // HUMAN-1: the same column, reached along a path, in an uneven burst.
      const human = humanInputFor(page);
      if (human) {
        await human.wheelBurst(page, box, before);
        return true;
      }
      before();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      before();
      await page.mouse.wheel(0, 700);
      return true;
    }
    return false;
  } finally {
    await client.detach();
  }
}
export type ConfirmationResult =
  | {
      state: 'confirmed';
      comment: PostProjection['comments'][number];
      /** B2.2: how the post's account compares with the export. */
      ownerCheck: 'matched-export' | 'not-in-export' | 'account-differs';
    }
  | {
      state: 'unconfirmed';
      code: 'owner' | 'time' | 'text' | 'several' | 'not-shown';
    };
/**
 * B2.2 (the maintainer's decision of 2026-11-24 13:44 local): the post's
 * own owner links must still name one account that the first profile link
 * names; that account is compared with the export only to classify it. A
 * renamed account (`account-differs`) confirms like a missing owner, by text,
 * username, time within 60 s and exactly one match.
 */
export function postOwnerCheck(
  post: Pick<PostProjection, 'owner' | 'ownerCount' | 'ownerMatchesProfile'>,
  item: Item,
): 'matched-export' | 'not-in-export' | 'account-differs' | null {
  if (post.ownerCount !== 1 || !post.ownerMatchesProfile) return null;
  const exported = ownerName(item.reference.ownerHandle ?? '');
  if (!exported) return 'not-in-export';
  return ownerName(post.owner) === exported
    ? 'matched-export'
    : 'account-differs';
}
export function confirmComment(
  post: PostProjection,
  item: Item,
  handle: string,
): ConfirmationResult {
  const ownerCheck = postOwnerCheck(post, item);
  if (!ownerCheck) return { state: 'unconfirmed', code: 'owner' };
  const own = post.comments.filter(
    (comment) => ownerName(comment.username) === ownerName(handle),
  );
  const text = own.filter((comment) => comment.text === normalize(item.text));
  const passed = text.filter(
    (comment) =>
      Math.abs(Date.parse(comment.createdAt) - Date.parse(item.createdAt)) <=
      60000,
  );
  if (passed.length === 1)
    return { state: 'confirmed', comment: passed[0]!, ownerCheck };
  return {
    state: 'unconfirmed',
    // A differing account without a confirmed comment stays `owner`, as
    // before; only the exact text, time and one-match evidence lifts it.
    code:
      ownerCheck === 'account-differs'
        ? 'owner'
        : passed.length > 1
          ? 'several'
          : text.length
            ? 'time'
            : own.some(
                  (comment) =>
                    Math.abs(
                      Date.parse(comment.createdAt) -
                        Date.parse(item.createdAt),
                    ) <= 60000,
                )
              ? 'text'
              : 'not-shown',
  };
}
/**
 * IMAGE-3: the focal post's media area from one Chromium DOM snapshot, which
 * exposes currentSrc and layout without evaluating page JavaScript. Each
 * address is read from its own snapshot node, never through an index into
 * another list; see media-source.ts for the structural rules.
 */
export async function currentImageSource(page: Page): Promise<MediaArea> {
  const none: MediaArea = { mediaKind: 'unknown', poster: null, image: null };
  const element = await postElement(page, new URL(page.url()).origin);
  if (!element) return none;
  const client = await page.context().newCDPSession(page);
  try {
    const metrics = await client.send('Page.getLayoutMetrics');
    const view = metrics.cssVisualViewport;
    const snapshot = await client.send('DOMSnapshot.captureSnapshot', {
      computedStyles: [],
    });
    const document = snapshot.documents.find((value) =>
      (value.nodes.nodeName ?? []).some(
        (index) => snapshot.strings[index] === 'MAIN',
      ),
    );
    if (!document) return none;
    return mediaAreaFromSnapshot(document, snapshot.strings, page.url(), {
      x: view.pageX,
      y: view.pageY,
      width: view.clientWidth,
      height: view.clientHeight,
    });
  } finally {
    await client.detach();
  }
}
