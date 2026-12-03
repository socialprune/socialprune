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

/** What the selectors read about one <article> on a status page. */
export interface ArticleFacts {
  /** data-testid="tweet" (the former markup). */
  tweetTestId: boolean;
  /** Links whose href ends with /status/<id>. */
  idLinks: number;
  /** Of those, links that contain a <time> element (the former markup). */
  idTimeLinks: number;
}
/**
 * The focal article. The former markup decides when any article carries
 * data-testid="tweet" with a timed link to the id: exactly one such article
 * and exactly one timed link. Otherwise the new markup: exactly one article
 * holds a link to the id, and exactly one such link.
 */
export function focalArticle(
  articles: readonly ArticleFacts[],
):
  | { index: number }
  | { reason: Extract<PlatformCheckReason, 'focal-count' | 'focal-time'> } {
  const old = articles
    .map((article, index) => ({ article, index }))
    .filter(({ article }) => article.tweetTestId && article.idTimeLinks > 0);
  if (old.length) {
    if (old.length !== 1) return { reason: 'focal-count' };
    return old[0]!.article.idTimeLinks === 1
      ? { index: old[0]!.index }
      : { reason: 'focal-time' };
  }
  const found = articles
    .map((article, index) => ({ article, index }))
    .filter(({ article }) => article.idLinks > 0);
  if (found.length !== 1) return { reason: 'focal-count' };
  return found[0]!.article.idLinks === 1
    ? { index: found[0]!.index }
    : { reason: 'focal-time' };
}

/** The exact texts of a status page whose post is gone (unchanged list). */
export const GONE_TEXT =
  /^(This Post was deleted by the Post author\.?|This Post doesn’t exist\.?|This Post doesn't exist\.?|Dieser Post wurde vom Autor gelöscht\.?|Dieser Post existiert nicht\.?)$/;
/**
 * A gone status page. Former: exactly one error-detail element and one exact
 * gone text. New: no error-detail element, no article linking to the id and
 * exactly one element with an exact gone text. The caller has bound the URL
 * to the id. The new texts are unmeasured; a different text is not gone.
 */
export function goneState(facts: {
  errorDetail: number;
  goneTexts: number;
  idArticles: number;
}): boolean {
  if (facts.errorDetail === 1) return facts.goneTexts === 1;
  return (
    facts.errorDetail === 0 && facts.goneTexts === 1 && facts.idArticles === 0
  );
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
  labels: readonly string[];
}): 'on' | 'off' | 'unknown' {
  if (facts.unretweet || facts.retweet)
    return facts.unretweet === 1 && facts.retweet === 0
      ? 'on'
      : facts.retweet === 1 && facts.unretweet === 0
        ? 'off'
        : 'unknown';
  const on = facts.labels.filter((label) =>
      /^(Reposted|Repostet)$/.test(label),
    ),
    off = facts.labels.filter((label) => /^(Repost|Reposten)$/.test(label));
  if (on.length === 1 && off.length === 0) return 'on';
  if (off.length === 1 && on.length === 0) return 'off';
  return 'unknown';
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
