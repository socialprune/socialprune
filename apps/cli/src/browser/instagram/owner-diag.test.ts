import { expect, test } from 'vitest';
import { ownerProfileFacts } from './selectors.ts';
import { ContextStepReportSchema } from './report.ts';

/**
 * IG-OWNER-DIAG-1 (probe 03557710): 14 of 15 steps ended result=owner with
 * ownerCount 1, so ownerMatchesProfile was false; which part failed was not
 * recorded. Generated names only.
 */
const owner = 'synth_moss';
const avatar = { username: owner, text: '' };
const header = { username: owner, text: owner };
test('IG-OWNER-DIAG-1 the measured fake header holds every condition', () => {
  expect(ownerProfileFacts([avatar, header], owner)).toEqual({
    firstProfileIsOwner: true,
    firstTextProfileExists: true,
    firstTextProfileIsOwner: true,
    firstTextProfileTextEqualsUsername: true,
    profileLinks: 2,
    distinctProfileNames: 1,
    firstTextProfileText: 'username',
    ownerTextLinkExists: true,
    ownerTextLinkTextEqualsUsername: true,
    ownerTextLinkClass: 'username',
    profileLinksSingleSegmentNonAccount: 0,
  });
});
// REV1: the owner's own text link, read apart from the first text link.
const foreign = { username: 'synth_other', text: 'synth_other' };
test('IG-OWNER-DIAG-1 REV1 a foreign text link first and a clean owner link', () => {
  expect(ownerProfileFacts([foreign, header], owner)).toMatchObject({
    firstTextProfileIsOwner: false,
    ownerTextLinkExists: true,
    ownerTextLinkTextEqualsUsername: true,
    ownerTextLinkClass: 'username',
  });
});
test('IG-OWNER-DIAG-1 REV1 a foreign text link first and an owner link with a display name', () => {
  expect(
    ownerProfileFacts(
      [foreign, { username: owner, text: 'Synth Moss' }],
      owner,
    ),
  ).toMatchObject({
    firstTextProfileIsOwner: false,
    ownerTextLinkExists: true,
    ownerTextLinkTextEqualsUsername: false,
    ownerTextLinkClass: 'display-name-like',
  });
});
test('IG-OWNER-DIAG-1 REV1 a navigation link first takes the first text slot and is counted', () => {
  expect(
    ownerProfileFacts(
      [
        { username: 'explore', text: 'Explore' },
        { username: 'reels', text: '' },
        header,
      ],
      owner,
    ),
  ).toMatchObject({
    firstProfileIsOwner: false,
    firstTextProfileIsOwner: false,
    firstTextProfileText: 'display-name-like',
    ownerTextLinkExists: true,
    ownerTextLinkTextEqualsUsername: true,
    profileLinksSingleSegmentNonAccount: 2,
  });
});
test('IG-OWNER-DIAG-1 REV1 no owner text link', () => {
  expect(ownerProfileFacts([avatar, foreign], owner)).toMatchObject({
    ownerTextLinkExists: false,
    ownerTextLinkTextEqualsUsername: false,
    ownerTextLinkClass: 'empty',
  });
});
test('IG-OWNER-DIAG-1 a first profile link on another account', () => {
  expect(
    ownerProfileFacts([{ username: 'synth_other', text: '' }, header], owner),
  ).toMatchObject({
    firstProfileIsOwner: false,
    firstTextProfileIsOwner: true,
    distinctProfileNames: 2,
  });
});
test('IG-OWNER-DIAG-1 no profile link with text', () => {
  expect(ownerProfileFacts([avatar], owner)).toMatchObject({
    firstProfileIsOwner: true,
    firstTextProfileExists: false,
    firstTextProfileIsOwner: false,
    firstTextProfileTextEqualsUsername: false,
    firstTextProfileText: 'empty',
  });
});
test('IG-OWNER-DIAG-1 the first text link names another account', () => {
  expect(
    ownerProfileFacts(
      [avatar, { username: 'synth_other', text: 'synth_other' }, header],
      owner,
    ),
  ).toMatchObject({
    firstProfileIsOwner: true,
    firstTextProfileIsOwner: false,
    firstTextProfileTextEqualsUsername: true,
    firstTextProfileText: 'username',
  });
});
test.each([
  ['a display name', 'Synth Moss', 'display-name-like'],
  ['a capitalised name', 'SynthMoss', 'display-name-like'],
  ['the username and a badge word', 'synth_moss Verified', 'username-prefix'],
  ['another plain name', 'synth_fern', 'other'],
] as const)(
  'IG-OWNER-DIAG-1 the owner text link showing %s fails only the text check',
  (_name, text, textClass) => {
    expect(
      ownerProfileFacts([avatar, { username: owner, text }], owner),
    ).toMatchObject({
      firstProfileIsOwner: true,
      firstTextProfileExists: true,
      firstTextProfileIsOwner: true,
      firstTextProfileTextEqualsUsername: false,
      firstTextProfileText: textClass,
    });
  },
);
test('IG-OWNER-DIAG-1 no profile links at all', () => {
  expect(ownerProfileFacts([], owner)).toMatchObject({
    firstProfileIsOwner: false,
    firstTextProfileExists: false,
    profileLinks: 0,
    distinctProfileNames: 0,
  });
});
test('IG-OWNER-DIAG-1 owner case and @ follow the rule', () => {
  expect(
    ownerProfileFacts(
      [{ username: 'Synth_Moss', text: 'Synth_Moss' }],
      '@synth_moss',
    ),
  ).toMatchObject({ firstProfileIsOwner: true, firstTextProfileIsOwner: true });
});
test('IG-OWNER-DIAG-1 the step report keeps the facts closed', () => {
  const facts = ownerProfileFacts([avatar, header], owner);
  expect(
    ContextStepReportSchema.parse({ result: 'owner', ownerProfile: facts }),
  ).toEqual({ result: 'owner', ownerProfile: facts });
  expect(() =>
    ContextStepReportSchema.parse({
      result: 'owner',
      ownerProfile: { ...facts, text: 'synth_moss' },
    }),
  ).toThrow();
  expect(() =>
    ContextStepReportSchema.parse({
      result: 'owner',
      ownerProfile: { ...facts, firstTextProfileText: 'synth_moss' },
    }),
  ).toThrow();
  expect(JSON.stringify(facts)).not.toContain(owner);
});
