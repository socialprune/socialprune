import type { PlatformCheckReason } from '../../cli/errors.ts';
import { CliError } from '../../cli/errors.ts';
import { mutationBinding, normalizeOperation } from './api.ts';

/**
 * X-UMBAU-1 (card C-1929 A, 2026-12-03): X's web markup without the former
 * data-testid attributes and without <time>. Every decision here is pure,
 * taken from closed facts the selectors read through locators; the old
 * testid markup keeps its path, and anything else fails closed.
 *
 * Measured on 2026-12-03 (X-DIAG-1, X-READ-1): status articles without
 * data-testid and without <time>; the focal article holds exactly one link
 * whose path ends /<handle>/status/<id>; one control with aria-label exactly
 * "More". NOT measured yet (X-READ-2): the menu after More, the confirm
 * dialog, the toast, a deleted post's page, the reposted state's label and
 * where a signed-in page names the account.
 */

/**
 * REV2: which focal rule applies. Any article with data-testid="tweet" on
 * the page selects the former rule alone (the selectors run it exactly as at
 * b33266e). Otherwise the new rule: exactly one testid-less article links to
 * the id, with exactly one such link; the caller then uses that article's
 * strict locator, which stays bound to a single match at click time.
 */
export function focalDecision(facts: {
  tweetArticles: number;
  newMatches: number;
  newIdLinks: number;
}):
  | 'former'
  | 'new'
  | { reason: Extract<PlatformCheckReason, 'focal-count' | 'focal-time'> } {
  if (facts.tweetArticles > 0) return 'former';
  if (facts.newMatches !== 1) return { reason: 'focal-count' };
  return facts.newIdLinks === 1 ? 'new' : { reason: 'focal-time' };
}

/** The exact texts of a status page whose post is gone (unchanged list). */
export const GONE_TEXT =
  /^(This Post was deleted by the Post author\.?|This Post doesn’t exist\.?|This Post doesn't exist\.?|Dieser Post wurde vom Autor gelöscht\.?|Dieser Post existiert nicht\.?)$/;
/**
 * REV3 (X-READ-2, 2026-12-03): the page-not-found text X shows for a post
 * that no longer exists, measured in German; the English form is X's
 * counterpart. Accepted for the new-markup gone rule only, after Playwright's
 * whitespace normalisation, with "..." or "…" and either apostrophe.
 */
export const NOT_FOUND_TEXT =
  /^Hmm(?:\.\.\.|…) ?(?:Diese Seite gibt es nicht\. Probiere es mit einer anderen Suche\.|[Tt]his page doesn['’]t exist\. Try searching for something else\.)$/;
/**
 * X-SETTLE-1 (runs 6c013655 and 0e7e3f3e stopped focal-count 5 to 8 s after
 * the page opened): X is still rebuilding the thread when the page first
 * looks ready. A focal decision counts only when two reads at least
 * FOCAL_SETTLE_MS apart pass with the same facts.
 */
export const FOCAL_SETTLE_MS = 1500;
export interface FocalFacts {
  articles: number;
  tweetArticles: number;
  newMatches: number;
  newIdLinks: number;
  nested: number;
}
export type FocalRead =
  | { pass: true; facts: FocalFacts }
  | {
      pass: false;
      reason: 'focal-count' | 'focal-time' | 'hidden';
      facts: FocalFacts;
    };
/** Whether this read confirms the previous one: both pass with equal facts. */
export function focalSettled(
  previous: FocalRead | undefined,
  current: FocalRead,
): boolean {
  return (
    previous !== undefined &&
    previous.pass &&
    current.pass &&
    JSON.stringify(previous.facts) === JSON.stringify(current.facts)
  );
}
/**
 * X-SETTLE-1: read until two consecutive reads, FOCAL_SETTLE_MS apart, pass
 * with equal facts. Reads continue until the render bound (counted by the
 * caller from navigation); a passing read may take one confirming read past
 * the bound. Then the last reason stops the run, with a counts-only
 * diagnostic. Errors a read throws (sign-in, limit and other markers)
 * propagate at once.
 */
export async function settleFocal(steps: {
  read(): Promise<FocalRead>;
  wait(ms: number): Promise<void>;
  elapsed(): number;
  boundMs: number;
  /** REV1: the step; production FOCAL_SETTLE_MS, fakes a short one. */
  stepMs?: number;
}): Promise<{ reads: number }> {
  const step = steps.stepMs ?? FOCAL_SETTLE_MS;
  let previous: FocalRead | undefined,
    reads = 0,
    changed = false,
    overran = false;
  for (;;) {
    const current = await steps.read();
    reads++;
    if (
      previous &&
      JSON.stringify(previous.facts) !== JSON.stringify(current.facts)
    )
      changed = true;
    if (focalSettled(previous, current)) return { reads };
    previous = current;
    if (steps.elapsed() + step > steps.boundMs) {
      if (current.pass && !overran) overran = true;
      else {
        const error = new CliError(
          'PLATFORM_CHECK',
          undefined,
          undefined,
          current.pass ? 'focal-count' : current.reason,
        );
        error.focalDiagnostic = {
          reads,
          ms: Math.round(steps.elapsed()),
          ...current.facts,
          changed,
        };
        throw error;
      }
    }
    await steps.wait(step);
  }
}
/** One content-free line for the stop output. */
export function focalDiagnosticLine(diagnostic: {
  reads: number;
  ms: number;
  articles: number;
  tweetArticles: number;
  newMatches: number;
  newIdLinks: number;
  nested: number;
  changed: boolean;
}): string {
  return `Focal detail: reads=${diagnostic.reads} ms=${diagnostic.ms} articles=${diagnostic.articles} tweetArticles=${diagnostic.tweetArticles} newMatches=${diagnostic.newMatches} newIdLinks=${diagnostic.newIdLinks} nested=${diagnostic.nested} changed=${diagnostic.changed}\n`;
}
/**
 * X-STEPS-1: how long deleteMenu(), confirm(), repost() and undoRepost() wait
 * for a candidate of their step after the click before them, as more() does.
 */
export const X_STEP_WAIT_MS = 5000;
export type XStepDiagnostic = NonNullable<CliError['stepDiagnostic']>;
export type XStepFacts = NonNullable<XStepDiagnostic['facts']>;
/** X-STEPS-1: one content-free line for a step stop inside delete(). */
export function stepDiagnosticLine(diagnostic: XStepDiagnostic): string {
  const facts = diagnostic.facts;
  return `Step detail: stage=${diagnostic.stage} ms=${diagnostic.ms} ${
    facts
      ? `menus=${facts.menus} menuitems=${facts.menuitems} deleteItems=${facts.deleteItems} dialogs=${facts.dialogs} deleteButtons=${facts.deleteButtons} dialogDeleteButtons=${facts.dialogDeleteButtons} caret=${facts.caret} delete=${facts.delete} confirmationSheetConfirm=${facts.confirmationSheetConfirm} unretweetConfirm=${facts.unretweetConfirm}`
      : 'facts=unread'
  }\n`;
}
/** REV2: the settle wait between the two reads of a new-markup gone page. */
export const GONE_SETTLE_MS = 1500;
/**
 * X-NAV-1 (run 39ec314c): where the page went after the final click, as a
 * closed class without IDs, handles or URLs. ids are the attempt's own IDs
 * (the planned entry and, for an undo, the original).
 */
export type XUrlClass =
  | 'same'
  | 'status-same-id'
  | 'status-other-id'
  | 'home'
  | 'own-profile'
  | 'other';
export function urlClass(
  url: string,
  startingUrl: string,
  ids: readonly string[],
  handle: string | null,
): XUrlClass {
  if (url === startingUrl) return 'same';
  let parsed: URL, start: URL;
  try {
    parsed = new URL(url);
    start = new URL(startingUrl);
  } catch {
    return 'other';
  }
  if (parsed.origin !== start.origin) return 'other';
  const status =
    /^\/(?:[A-Za-z0-9_]{1,50}|i\/web)\/status\/(\d{1,40})(?:\/.*)?$/.exec(
      parsed.pathname,
    );
  if (status)
    return ids.includes(status[1]!) ? 'status-same-id' : 'status-other-id';
  if (/^\/home\/?$/.test(parsed.pathname)) return 'home';
  if (
    handle &&
    parsed.pathname.replace(/\/$/, '').toLowerCase() ===
      `/${handle.toLowerCase()}`
  )
    return 'own-profile';
  return 'other';
}
/** The page URL still points at /<name>/status/<id> or /i/web/status/<id>. */
export function statusUrlBound(url: string, id: string): boolean {
  try {
    return new RegExp(`^/(?:[A-Za-z0-9_]{1,50}|i/web)/status/${id}/?$`).test(
      new URL(url).pathname,
    );
  } catch {
    return false;
  }
}
/**
 * A gone status page (REV2). Former markers present (an error-detail or a
 * tweet-testid article): the former rule alone, exactly one error-detail and
 * one exact gone text, as at b33266e. Otherwise new markup: no post on the
 * page at all (no article, no role=article), exactly one exact gone text and
 * the URL still bound to the id; the caller must see the same on a second
 * read after GONE_SETTLE_MS. A deleted parent's tombstone above a live reply
 * therefore is never gone. Anything else is not gone.
 */
export function goneDecision(facts: {
  errorDetail: number;
  tweetArticles: number;
  articles: number;
  goneTexts: number;
  /** REV3: exact page-not-found texts; counted by the new rule only. */
  notFoundTexts?: number;
  urlBound: boolean;
}): 'gone-former' | 'gone-new' | 'not-gone' {
  if (facts.errorDetail > 0 || facts.tweetArticles > 0)
    return facts.errorDetail === 1 && facts.goneTexts === 1
      ? 'gone-former'
      : 'not-gone';
  return facts.articles === 0 &&
    facts.goneTexts + (facts.notFoundTexts ?? 0) === 1 &&
    facts.urlBound
    ? 'gone-new'
    : 'not-gone';
}
/**
 * X-QUOTE-1 (runs 00cb5d0a, 8b25f40f; X-READ-12): the repost focal is the one
 * article holding exactly one repost control of its own (not inside a nested
 * article) and none inside its nested articles. A reposted post that quotes
 * another post renders the quote as a nested article without controls, so
 * "the innermost article with a control" found nothing. Exactly one such
 * article, else null (focal-count). counts per article: own = controls not
 * in a nested article, nested = controls inside nested articles.
 */
export function repostFocalIndex(
  articles: readonly { own: number; nested: number }[],
): number | null {
  // Every article holding any own control counts, so a quoted post with a
  // control of its own makes the page ambiguous instead of picking one.
  const holders = articles.flatMap((article, index) =>
    article.own > 0 ? [index] : [],
  );
  if (holders.length !== 1) return null;
  const chosen = articles[holders[0]!]!;
  return chosen.own === 1 && chosen.nested === 0 ? holders[0]! : null;
}
/**
 * X-QUOTE-1: hrefs minus those inside nested articles, as a multiset, so a
 * quoted post's own status link never counts for the repost's original.
 */
export function ownHrefs(
  all: readonly (string | null)[],
  nested: readonly (string | null)[],
): (string | null)[] {
  const left = [...nested];
  return all.filter((href) => {
    const at = left.indexOf(href);
    if (at === -1) return true;
    left.splice(at, 1);
    return false;
  });
}
/**
 * REV3 (X-READ-2 fact 5): on a repost's own status page no article links the
 * repost ID; the reposted post sits in an inner article. The original ID is
 * the single distinct ID among that article's links that end exactly
 * /<name>/status/<id>, and it must differ from the repost ID; with two or
 * more such ids, the id of the single /<name>/status/<id>/analytics link
 * among them (REV1 below). Anything else is null, which stops the run.
 */
export function repostOriginal(
  hrefs: readonly (string | null)[],
  repostId: string,
): string | null {
  const ids = new Set(
    hrefs.flatMap((href) => {
      const match = /^\/[A-Za-z0-9_]{1,50}\/status\/(\d{1,40})$/.exec(
        href ?? '',
      );
      return match ? [match[1]!] : [];
    }),
  );
  if (ids.size === 1) {
    const [id] = [...ids];
    return id !== repostId ? id! : null;
  }
  // X-REPOST-1 REV1 (run 6c0edf6e, X-READ-10): a reposted video post links a
  // second exact status (the account the video is credited to). The original
  // is then the id of the single /<name>/status/<id>/analytics link, only
  // when that id is one of the exact ids and not the repost id. Any other
  // shape stays null; the request binding still checks the undo's target.
  if (ids.size < 2) return null;
  const analytics = hrefs.flatMap((href) => {
    const match = /^\/[A-Za-z0-9_]{1,50}\/status\/(\d{1,40})\/analytics$/.exec(
      href ?? '',
    );
    return match ? [match[1]!] : [];
  });
  if (analytics.length !== 1) return null;
  const [id] = analytics;
  return ids.has(id!) && id !== repostId ? id! : null;
}

/**
 * The signed-in account. Former: the account switcher's single @handle.
 * New (unmeasured, X-READ-2): exactly one link labelled exactly Profile or
 * Profil inside a nav or header landmark, whose href is /<handle>. Anything
 * else is no handle; the caller stops with account-handle.
 */
export const PROFILE_LABEL = /^(Profile|Profil)$/;
export function accountFromProfileLinks(
  hrefs: readonly (string | null)[],
): string | null {
  if (hrefs.length !== 1) return null;
  return /^\/([A-Za-z0-9_]{1,50})\/?$/.exec(hrefs[0] ?? '')?.[1] ?? null;
}

/** The author from the focal status link /<handle>/status/<id>. */
export function authorFromHref(href: string | null, id: string): string | null {
  const match = /^\/([A-Za-z0-9_]{1,50})\/status\/(\d{1,40})$/.exec(href ?? '');
  return match && match[2] === id ? match[1]! : null;
}

/**
 * The focal post's repost state. Former: the unretweet or retweet testid.
 * New: exactly one control in the focal post whose aria-label names the
 * repost control (REPOST_CONTROL); aria-pressed "true" is on, "false" is
 * off; anything else is unknown, which the canary check stops on.
 */
export function repostFrom(facts: {
  unretweet: number;
  retweet: number;
  /** REV2: each labelled control with its aria-pressed value, or null. */
  controls: readonly { label: string; pressed: string | null }[];
}): 'on' | 'off' | 'unknown' {
  if (facts.unretweet || facts.retweet)
    return facts.unretweet === 1 && facts.retweet === 0
      ? 'on'
      : facts.retweet === 1 && facts.unretweet === 0
        ? 'off'
        : 'unknown';
  // REV2b (measured 2026-12-03): the repost control's label is not exactly
  // "Repost" (a count plus the word), and it carries aria-pressed. The label
  // only identifies the single repost control; aria-pressed gives the state.
  const repost = facts.controls.filter(({ label }) =>
    REPOST_CONTROL.test(label),
  );
  if (repost.length !== 1) return 'unknown';
  return repost[0]!.pressed === 'true'
    ? 'on'
    : repost[0]!.pressed === 'false'
      ? 'off'
      : 'unknown';
}
/** REV2b: a label that names the repost control (word match, any count). */
export const REPOST_CONTROL =
  /(?:^|[^A-Za-z])(?:Repost|Reposten|Reposted|Repostet)(?:$|[^A-Za-z])/;

/**
 * REV2: whether a deletion request targets exactly the planned status.
 * X-API-1: the key of deleteTweetMutation is unmeasured, so the binding is
 * mutationBinding (api.ts): the planned ID as an exact string in variables,
 * no other status-like ID, and a present REV2 key (tweet_id for DeleteTweet,
 * source_tweet_id for DeleteRetweet) must be the operation's own.
 */
export function mutationTarget(
  operation: string,
  body: string | null,
  id: string,
): boolean {
  return mutationBinding(normalizeOperation(operation), body, id).ok;
}

/** The exact confirmation texts (unchanged). */
export function confirmationText(
  action: 'delete-post' | 'undo-repost',
): RegExp {
  return action === 'delete-post'
    ? /^(Your post was deleted|Dein Post wurde gelöscht)\.?$/
    : /^(Your repost was undone|Dein Repost wurde rückgängig gemacht)\.?$/;
}
/**
 * The confirmation after a deletion. Former: the single toast testid with
 * the exact text. New (unmeasured, X-READ-2): no toast testid, and exactly
 * one status or alert element with the exact text.
 */
export function confirmed(
  facts: { toast: string[]; statusTexts: string[] },
  action: 'delete-post' | 'undo-repost',
): boolean {
  const text = confirmationText(action);
  if (facts.toast.length)
    return facts.toast.length === 1 && text.test(facts.toast[0]!.trim());
  return (
    facts.statusTexts.filter((value) => text.test(value.trim())).length === 1
  );
}
