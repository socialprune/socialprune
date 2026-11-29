import type { DecisionValue } from '@socialprune/core';
import { platformPostUrl } from '@socialprune/core/workspace/desktop-links';

export const decisionMessage = {
  keep: 'review.keep',
  delete: 'review.marked',
  later: 'review.later',
  undecided: 'review.undecided',
} as const;
export const actionMessage = {
  ...decisionMessage,
  delete: 'review.markAction',
} as const;
export function categoryID(value: string) {
  return Object.hasOwn(categoryMessage, value)
    ? categoryMessage[value as keyof typeof categoryMessage]
    : 'review.categoryUnclear';
}
export const kindMessage = {
  post: 'review.post',
  reply: 'review.reply',
  quote: 'review.quote',
  repost: 'review.repost',
  comment: 'review.comment',
} as const;
export const riskMessage = [
  'review.riskNone',
  'review.riskLow',
  'review.riskMedium',
  'review.riskHigh',
] as const;
export const categoryMessage = {
  toxic: 'review.categoryToxic',
  'personal-attack': 'review.categoryAttack',
  political: 'review.categoryPolitical',
  sexual: 'review.categorySexual',
  'drugs-illegal': 'review.categoryDrugs',
  'personal-info': 'review.categoryPersonal',
  embarrassing: 'review.categoryEmbarrassing',
  empty: 'review.categoryEmpty',
  harmless: 'review.categoryHarmless',
  unclear: 'review.categoryUnclear',
  racist: 'reviewFeed.categoryRacist',
  misogynistic: 'reviewFeed.categoryMisogynistic',
  'group-hostility': 'reviewFeed.categoryGroupHostility',
  'politically-incorrect': 'reviewFeed.categoryIncorrect',
} as const;
export function letterDecision(
  key: string,
  gridFocused: boolean,
  enabled: boolean,
): DecisionValue | null {
  if (!gridFocused || !enabled) return null;
  return (
    ({ m: 'delete', k: 'keep', l: 'later', u: 'undecided' } as const)[
      key.toLowerCase() as 'm'
    ] ?? null
  );
}
export function evidenceParts(
  text: string,
  evidence: string | null,
): { before: string; match: string; after: string } | null {
  if (!evidence) return null;
  const index = text.indexOf(evidence);
  return index < 0
    ? null
    : {
        before: text.slice(0, index),
        match: evidence,
        after: text.slice(index + evidence.length),
      };
}
/** B4: the click list's observed Instagram post route, through the closed resolver. */
export function instagramPostLink(value: string | null): string | null {
  return value && /^https:\/\/www\.instagram\.com\//u.test(value)
    ? platformPostUrl(value)
    : null;
}
export function platformLink(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' &&
      ['x.com', 'twitter.com'].includes(url.hostname)
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function evidenceSegments(
  text: string,
  evidence: readonly (string | null)[],
) {
  const ranges = [
    ...new Set(evidence.filter((quote): quote is string => !!quote)),
  ]
    .map((quote) => ({
      start: text.indexOf(quote),
      end: text.indexOf(quote) + quote.length,
    }))
    .filter(({ start }) => start >= 0)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: { start: number; end: number }[] = [];
  for (const range of ranges) {
    const previous = merged.at(-1);
    if (previous && range.start <= previous.end)
      previous.end = Math.max(previous.end, range.end);
    else merged.push({ ...range });
  }
  const result: { text: string; highlight: boolean }[] = [];
  let end = 0;
  for (const range of merged) {
    if (range.start > end)
      result.push({ text: text.slice(end, range.start), highlight: false });
    result.push({ text: text.slice(range.start, range.end), highlight: true });
    end = range.end;
  }
  if (end < text.length || !result.length)
    result.push({ text: text.slice(end), highlight: false });
  return result;
}
