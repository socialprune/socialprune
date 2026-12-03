import type { PlatformCheckReason } from '../../cli/errors.ts';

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
/** REV2: the settle wait between the two reads of a new-markup gone page. */
export const GONE_SETTLE_MS = 1500;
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
  urlBound: boolean;
}): 'gone-former' | 'gone-new' | 'not-gone' {
  if (facts.errorDetail > 0 || facts.tweetArticles > 0)
    return facts.errorDetail === 1 && facts.goneTexts === 1
      ? 'gone-former'
      : 'not-gone';
  return facts.articles === 0 && facts.goneTexts === 1 && facts.urlBound
    ? 'gone-new'
    : 'not-gone';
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
 * New (labels unmeasured, X-READ-2): among the focal post's aria-labels,
 * exactly one exact Reposted/Repostet (on) or Repost/Reposten (off) and not
 * both. Anything else is unknown, which the canary check stops on.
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
  const on = facts.controls.filter(({ label }) =>
      /^(Reposted|Repostet)$/.test(label),
    ),
    off = facts.controls.filter(({ label }) =>
      /^(Repost|Reposten)$/.test(label),
    );
  // aria-pressed="true" means reposted: it confirms an on label and makes an
  // off label disagree; aria-pressed="false" contradicts an on label.
  if (on.length === 1 && off.length === 0)
    return on[0]!.pressed === 'false' ? 'unknown' : 'on';
  if (off.length === 1 && on.length === 0)
    return off[0]!.pressed === 'true' ? 'unknown' : 'off';
  return 'unknown';
}

/**
 * REV2: whether a DeleteTweet or DeleteRetweet request targets exactly the
 * planned status. X's web client sends {"variables":{"tweet_id":"<id>",...}}
 * for DeleteTweet and {"variables":{"source_tweet_id":"<id>",...}} for
 * DeleteRetweet (key names to be confirmed at a real deletion, X-READ-2).
 * A missing, unparsable or different value is not the planned target.
 */
export function mutationTarget(
  operation: 'DeleteTweet' | 'DeleteRetweet',
  body: string | null,
  id: string,
): boolean {
  if (!body || body.length > 65536) return false;
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return false;
  }
  const variables =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as { variables?: unknown }).variables
      : undefined;
  if (!variables || typeof variables !== 'object' || Array.isArray(variables))
    return false;
  const key = operation === 'DeleteTweet' ? 'tweet_id' : 'source_tweet_id';
  const target = (variables as Record<string, unknown>)[key];
  return (
    typeof target === 'string' && /^\d{1,40}$/.test(target) && target === id
  );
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
