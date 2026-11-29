import { expect, test, vi } from 'vitest';
import type { PostProjection } from './selectors.ts';
import type { RowReadCounts } from './selectors.ts';
import type { Page } from 'playwright-core';
import {
  confirmComment,
  rowCandidate,
  utcWindow,
  postAddress,
  readRows,
  relativeAgeMs,
  accountMatches,
  outsideProfilePaths,
  listTimeoutRows,
  filterWindowMatches,
  observeListDomChanges,
  checkPage,
} from './selectors.ts';
import {
  instagramFixture,
  IG_FIXTURE,
} from '../../../e2e/fake-instagram/fixture.ts';
import { checkInstagramDeletePage } from './delete-driver.ts';
import { stopDetails, stopDetailText } from './report.ts';

test('realfix skips only exact handle-only age rows and keeps candidate indices and malformed-row stops', async () => {
  let texts = [
    'generated_person A generated comment\n2d',
    'generated_person\n18w',
    '',
    'generated_person Another generated comment\n1d',
  ];
  const locator = {
    filter() {
      return this;
    },
    allInnerTexts: () => Promise.resolve(texts),
  };
  const page = { locator: () => locator } as unknown as Page;
  const counts: RowReadCounts = { emptySkipped: 0, otherName: 0 };
  expect(await readRows(page, counts, 'generated_person')).toEqual([
    {
      username: 'generated_person',
      text: 'A generated comment',
      age: '2d',
      index: 0,
    },
    {
      username: 'generated_person',
      text: 'Another generated comment',
      age: '1d',
      index: 3,
    },
  ]);
  expect(counts.emptySkipped).toBe(1);
  expect(counts.handleOnlySkipped).toBe(1);
  await readRows(page, counts, 'generated_person');
  expect(counts.emptySkipped).toBe(1);
  expect(counts.handleOnlySkipped).toBe(1);
  for (const malformed of [
    'other_person\n18w',
    'Generated_person\n18w',
    'generated_person\n18q',
    'generated_person\n18w\nextra',
  ]) {
    texts = [malformed];
    await expect(
      readRows(page, counts, 'generated_person'),
    ).rejects.toMatchObject({
      token: 'row-structure',
    });
  }
});

function trailingPage(read: () => string[], links: () => number[] = () => []) {
  const locator = {
    filter() {
      return this;
    },
    allInnerTexts: () => Promise.resolve(read()),
    nth: (index: number) => ({
      locator: () => ({ count: () => Promise.resolve(links()[index] ?? 0) }),
    }),
  };
  return { locator: () => locator } as unknown as Page;
}
const noTrailingFeatures = {
  letterOnly: 0,
  digits: 0,
  nonAscii: 0,
  words: { one: 0, two: 0, threePlus: 0 },
  lengthBucket: { '1-10': 0, '11-20': 0, '21-30': 0 },
};
const noTrailingClasses = {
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
};
test('ROW-TRAIL-2 reads a row with one short structural line after its age and never keeps that line as text', async () => {
  let texts = [
    'generated_person A generated comment\n2d\nEdited',
    'generated_person Another generated comment\n1w\nSee translation',
    'generated_person\nA third generated comment\n3w\nPinned',
    'generated_person A fourth generated comment\n4d',
    'generated_person A fifth generated comment\n5d\nEdited',
  ];
  const page = trailingPage(() => texts);
  const counts: RowReadCounts = { emptySkipped: 0, otherName: 0 };
  expect(await readRows(page, counts, 'generated_person')).toEqual([
    {
      username: 'generated_person',
      text: 'A generated comment',
      age: '2d',
      index: 0,
    },
    {
      username: 'generated_person',
      text: 'Another generated comment',
      age: '1w',
      index: 1,
    },
    {
      username: 'generated_person',
      text: 'A third generated comment',
      age: '3w',
      index: 2,
    },
    {
      username: 'generated_person',
      text: 'A fourth generated comment',
      age: '4d',
      index: 3,
    },
    {
      username: 'generated_person',
      text: 'A fifth generated comment',
      age: '5d',
      index: 4,
    },
  ]);
  const labelled = {
    ...noTrailingClasses,
    edited: 2,
    seeTranslation: 1,
    pinned: 1,
    features: {
      ...noTrailingFeatures,
      letterOnly: 4,
      words: { one: 3, two: 1, threePlus: 0 },
      lengthBucket: { '1-10': 3, '11-20': 1, '21-30': 0 },
    },
  };
  expect(counts.trailingLabelRows).toEqual(labelled);
  // A later read with fewer labels keeps the field-wise maximum.
  texts = ['generated_person A generated comment\n2d\nPinned'];
  await readRows(page, counts, 'generated_person');
  expect(counts.trailingLabelRows).toEqual(labelled);
  const plain: RowReadCounts = { emptySkipped: 0, otherName: 0 };
  texts = ['generated_person A generated comment\n2d'];
  await readRows(page, plain, 'generated_person');
  expect(plain.trailingLabelRows).toBeUndefined();
  // Unknown lines up to 30 characters are read structurally, class other.
  const unknown: RowReadCounts = { emptySkipped: 0, otherName: 0 };
  texts = [
    'generated_person A generated comment\n2d\nInvented flag',
    'generated_person Another generated comment\n1w\nedited',
    'generated_person A third generated comment\n3w\nInvent 2 ü label line x',
    'generated_person A fourth generated comment\n4w\nTranslated',
    'generated_person A fifth generated comment\n5w\nLiked by creator',
  ];
  expect(
    (await readRows(page, unknown, 'generated_person')).map((row) => row.text),
  ).toEqual([
    'A generated comment',
    'Another generated comment',
    'A third generated comment',
    'A fourth generated comment',
    'A fifth generated comment',
  ]);
  expect(unknown.trailingLabelRows).toEqual({
    ...noTrailingClasses,
    other: 3,
    translated: 1,
    likedByCreator: 1,
    features: {
      letterOnly: 4,
      digits: 1,
      nonAscii: 1,
      words: { one: 2, two: 1, threePlus: 2 },
      lengthBucket: { '1-10': 2, '11-20': 2, '21-30': 1 },
    },
  });
  for (const [malformed, trailingClass] of [
    // Two trailing lines, a line over 30 characters, an age, the handle and
    // a counted label all still refuse.
    ['generated_person A generated comment\n2d\nEdited\nPinned', 'pinned'],
    ['generated_person A generated comment\n2d\nEdited\nInvented', 'other'],
    ['generated_person A generated comment\n2d\n' + 'x'.repeat(31), 'other'],
    ['generated_person A generated comment\n2d\n3d', 'other'],
    ['generated_person A generated comment\n2d\n3 Std.', 'other'],
    ['generated_person A generated comment\n2d\ngenerated_person', 'other'],
    ['generated_person A generated comment\n2d\nGENERATED_PERSON', 'other'],
    ['generated_person A generated comment\n2d\n3 likes', 'other'],
    ['generated_person\n18w\nEdited', 'edited'],
    ['generated_person A generated comment\n18q', 'none'],
  ] as const) {
    texts = [malformed];
    const failure: unknown = await readRows(
      page,
      counts,
      'generated_person',
    ).catch((error: unknown) => error);
    expect(failure).toMatchObject({
      code: 'INSTAGRAM_SHAPE_CHANGED',
      token: 'row-structure',
      trailingClass,
    });
    expect(stopDetails(failure)).toEqual({
      code: 'INSTAGRAM_SHAPE_CHANGED',
      token: 'row-structure',
      trailingClass,
    });
    expect(stopDetailText(failure)).toBe(
      `row-structure; trailingClass=${trailingClass}`,
    );
  }
});
test('ROW-TRAIL-2 a trailing-line row with more links than the ordinary rows still refuses', async () => {
  const texts = [
    'generated_person A generated comment\n2d',
    'generated_person Another generated comment\n1w\nInvented flag',
  ];
  let links = [1, 1];
  const page = trailingPage(
    () => texts,
    () => links,
  );
  const counts: RowReadCounts = { emptySkipped: 0, otherName: 0 };
  expect(await readRows(page, counts, 'generated_person')).toHaveLength(2);
  links = [0, 1];
  await expect(
    readRows(page, counts, 'generated_person'),
  ).rejects.toMatchObject({ token: 'row-structure', trailingClass: 'other' });
});
test('ROW-TRAIL-1 a label line before the age is read as today, as part of the text', async () => {
  const texts = ['generated_person A generated comment\nEdited\n2d'];
  const page = trailingPage(() => texts);
  const counts: RowReadCounts = { emptySkipped: 0, otherName: 0 };
  expect(await readRows(page, counts, 'generated_person')).toEqual([
    {
      username: 'generated_person',
      text: 'A generated comment Edited',
      age: '2d',
      index: 0,
    },
  ]);
  expect(counts.trailingLabelRows).toBeUndefined();
});
test.each([false, true])(
  'realshape readRows preserves refusal and attaches count-only details only in listDiagnostic=%s',
  async (diagnose) => {
    const texts = ['generated_person\nInvented confidential text\n2d\n3 likes'];
    const entries = {
      filter() {
        return this;
      },
      allInnerTexts: () => Promise.resolve(texts),
      nth: () => ({
        locator: (selector: string) =>
          selector === 'img'
            ? { count: () => Promise.resolve(1) }
            : {
                all: () =>
                  Promise.resolve([
                    {
                      getAttribute: () =>
                        Promise.resolve('/generated_profile/'),
                    },
                  ]),
              },
      }),
    };
    const page = {
      locator: () => entries,
      url: () =>
        'https://www.instagram.com/your_activity/interactions/comments/',
    } as unknown as Page;
    const counts: RowReadCounts = {
      emptySkipped: 0,
      otherName: 0,
      ...(diagnose ? { rowShapeHandle: 'generated_person' } : {}),
    };
    await expect(readRows(page, counts)).rejects.toMatchObject({
      code: 'INSTAGRAM_SHAPE_CHANGED',
      token: 'row-structure',
    });
    if (diagnose)
      expect(counts.rowShape).toMatchObject({
        observed: true,
        total: 1,
        rows: [
          {
            lineCount: 4,
            failurePart: 'extra-trailing-line',
            trailingClass: 'other',
            anchors: 1,
            linkClasses: { profile: 1 },
            imagePresent: true,
          },
        ],
      });
    else expect(counts.rowShape).toBeUndefined();
    for (const value of [
      'generated_person',
      'Invented confidential text',
      'generated_profile',
    ])
      expect(JSON.stringify(counts.rowShape ?? {})).not.toContain(value);
  },
);

test.each(['caption', 'comment', 'dialog', 'alertdialog', 'alert'])(
  'D12 B ordinary warning phrases in %s only stop in owned notice containers',
  async (kind) => {
    const texts = [
      'I will try again later!',
      'my action blocked the door',
      'Your account has been locked in a story',
    ];
    const byText =
      (scoped: boolean) => (needle: string, options: { exact: boolean }) => ({
        count: () =>
          Promise.resolve(
            texts.filter(
              (text) =>
                (!scoped ||
                  ['dialog', 'alertdialog', 'alert'].includes(kind)) &&
                (options.exact
                  ? text === needle
                  : text.toLowerCase().includes(needle.toLowerCase())),
            ).length,
          ),
      });
    const page = {
      isClosed: () => false,
      url: () => 'https://www.instagram.com/p/generated/',
      getByText: byText(false),
      locator: (selector: string) =>
        selector === 'html'
          ? { getAttribute: () => Promise.resolve('en') }
          : selector.includes('role=')
            ? { filter: () => ({ getByText: byText(true) }) }
            : {
                all: () =>
                  Promise.resolve([
                    { getAttribute: () => Promise.resolve('/generated/') },
                  ]),
              },
    } as unknown as Page;
    for (const check of [
      () => checkPage(page),
      () => checkInstagramDeletePage(page, 'generated'),
    ]) {
      if (['caption', 'comment'].includes(kind))
        await expect(check()).resolves.toBeUndefined();
      else
        await expect(check()).rejects.toMatchObject({ code: 'PLATFORM_CHECK' });
    }
  },
);

test.each([false, true])(
  'C27 generated row markup read failure=%s emits counts or an explicit failed observation without values',
  async (failure) => {
    const markup = [
      `<div role="button" aria-label="${IG_FIXTURE.other.username}"><img src="/${IG_FIXTURE.other.code}"></div>`,
      '<div role="button" aria-label="generated empty"> \n </div>',
      `<div role="button" aria-label="generated text"><img>${IG_FIXTURE.other.text}</div>`,
    ];
    const texts = ['', ' \n ', IG_FIXTURE.other.text];
    const containers = {
      allInnerTexts: () => {
        if (failure) throw new Error(IG_FIXTURE.other.text);
        return Promise.resolve(texts);
      },
      nth: (index: number) => ({
        locator: () => ({
          count: () => Promise.resolve(markup[index]!.includes('<img') ? 1 : 0),
        }),
      }),
    };
    const page = {
      locator: (selector: string) =>
        selector === '[role="button"][aria-label]'
          ? containers
          : {
              count: () => Promise.resolve(selector.includes('status') ? 1 : 0),
            },
    } as unknown as Page;
    const result = await listTimeoutRows(page);
    expect(result).toEqual(
      failure
        ? {
            rowContainers: 0,
            readableRows: 0,
            imageOnlyRows: 0,
            statusElementPresent: false,
            busyElementPresent: false,
            rowsObserved: false,
          }
        : {
            rowContainers: 3,
            readableRows: 1,
            imageOnlyRows: 1,
            statusElementPresent: true,
            busyElementPresent: false,
            rowsObserved: true,
          },
    );
    for (const value of Object.values(IG_FIXTURE.other))
      expect(JSON.stringify(result)).not.toContain(value);
  },
);

test.each(['match', 'mismatch', 'missing', 'throw'] as const)(
  'C27 final filter readback %s retains only per-side equality booleans',
  async (mode) => {
    const select = (labels: string[], checked: string) => ({
      locator: (selector: string) => ({
        allInnerTexts: () =>
          Promise.resolve(selector === 'option:checked' ? [checked] : labels),
      }),
    });
    const groups = [
      [
        select(['2024', '2025'], '2025'),
        select(['July', 'August'], 'July'),
        select(['29', '30'], mode === 'mismatch' ? '30' : '29'),
      ],
      [
        select(['2024', '2025'], '2025'),
        select(['July', 'August'], 'July'),
        select(['30', '31'], '31'),
      ],
    ];
    let group = 0;
    const all = {
      count: () => Promise.resolve(mode === 'missing' ? 5 : 6),
      and: () => {
        const index = group++;
        const selected = {
          and: () => selected,
          count: () => Promise.resolve(3),
          all: () => Promise.resolve(groups[index]!),
        };
        return selected;
      },
    };
    const heading = { count: () => Promise.resolve(1), locator: () => ({}) };
    const dialog = { getByText: () => heading, locator: () => all };
    const page = {
      getByRole: () => {
        if (mode === 'throw') throw new Error(IG_FIXTURE.other.text);
        return { locator: () => dialog };
      },
    } as unknown as Page;
    const result = await filterWindowMatches(page, [
      '2025-07-29',
      '2025-07-31',
    ]);
    expect(result).toEqual(
      mode === 'missing' || mode === 'throw'
        ? { readbackObserved: false, startMatches: false, endMatches: false }
        : {
            readbackObserved: true,
            startMatches: mode === 'match',
            endMatches: true,
          },
    );
    expect(JSON.stringify(result)).not.toContain('2025');
  },
);

test.each(['ok', 'attach', 'detach'] as const)(
  'C27 CDP DOM timing %s counts after Apply without retaining event values and disposes once',
  async (mode) => {
    let clock = 10;
    const now = vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const handlers = new Map<string, () => void>();
    const send = vi.fn().mockImplementation(() => {
      if (mode === 'attach') throw new Error(IG_FIXTURE.other.text);
      return Promise.resolve({ root: { nodeId: 1 } });
    });
    const detach = vi.fn().mockImplementation(() => {
      if (mode === 'detach') throw new Error(IG_FIXTURE.other.text);
      return Promise.resolve();
    });
    const client = {
      on: (event: string, handler: () => void) => handlers.set(event, handler),
      off: (event: string) => handlers.delete(event),
      send,
      detach,
    };
    const page = {
      context: () => ({ newCDPSession: () => Promise.resolve(client) }),
    } as unknown as Page;
    try {
      const observer = await observeListDomChanges(page);
      handlers.get('DOM.attributeModified')?.();
      observer.applied();
      clock = 25;
      if (mode !== 'attach') handlers.get('DOM.characterDataModified')?.();
      clock = 40;
      expect(observer.summary()).toEqual({
        observed: mode !== 'attach',
        changes: mode === 'attach' ? 0 : 1,
        lastChangeAfterApplyMs: mode === 'attach' ? null : 15,
        observedForMs: 30,
      });
      await observer.dispose();
      await observer.dispose();
      expect(observer.failed).toBe(mode !== 'ok');
      expect(detach).toHaveBeenCalledTimes(1);
      expect(handlers.size).toBe(0);
      expect(JSON.stringify(observer.summary())).not.toContain(
        IG_FIXTURE.other.text,
      );
    } finally {
      now.mockRestore();
    }
  },
);
test('C27 a stalled diagnostic row read or CDP setup expires without blocking the original run or leaving a late observer', async () => {
  vi.useFakeTimers();
  let release!: () => void;
  const handlers = new Map<string, () => void>();
  const detach = vi.fn().mockResolvedValue(undefined);
  const client = {
    on: (event: string, handler: () => void) => handlers.set(event, handler),
    off: (event: string) => handlers.delete(event),
    send: () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    detach,
  };
  const page = {
    context: () => ({ newCDPSession: () => Promise.resolve(client) }),
    locator: () => ({ allInnerTexts: () => new Promise<string[]>(() => {}) }),
  } as unknown as Page;
  try {
    const rows = listTimeoutRows(page);
    const observer = observeListDomChanges(page);
    await vi.advanceTimersByTimeAsync(1001);
    expect(await rows).toMatchObject({ rowsObserved: false });
    const observation = await observer;
    expect(observation.failed).toBe(true);
    expect(observation.summary().observed).toBe(false);
    release();
    await vi.advanceTimersByTimeAsync(1);
    await observation.dispose();
    expect(handlers.size).toBe(0);
    expect(detach).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

test('C21 IG-15 pure account check requires exact outside profile path and at least one own row', () => {
  const own = 'generated_person',
    other = IG_FIXTURE.other.username;
  for (const [names, expected] of [
    [[own, own, other], true],
    [[own.toUpperCase(), own, own, other], true],
    [[own, other], true],
    [[own, other, other], true],
    [[other, other], false],
    [[], false],
  ] as const)
    expect(
      accountMatches(
        own,
        [`/${own.toUpperCase()}/`],
        names.map((username) => ({ username })),
      ),
    ).toBe(expected);
  for (const path of [
    `/${other}/`,
    `/${own}`,
    `/${own}/extra/`,
    `/${own}/?q=1`,
    `/${own}/#profile`,
    `https://www.instagram.com/${own}/`,
    `//${own}/`,
    '',
  ])
    expect(accountMatches(own, [path], [{ username: own }])).toBe(false);
});

test('C12 revision outside-main locator reads preserve exact path and same-origin href checks', async () => {
  const handle = 'generated_person',
    origin = 'https://www.instagram.com';
  for (const [href, expected] of [
    [`/${handle}/`, true],
    [`${origin}/${handle.toUpperCase()}/`, true],
    [`/${IG_FIXTURE.other.username}/`, false],
    [`/${handle}`, false],
    [`/${handle}/extra/`, false],
    [`/${handle}/?q=1`, false],
    [`/${handle}/?`, false],
    [`/${handle}/#profile`, false],
    [`/${handle}/#`, false],
    [`https://other.invalid/${handle}/`, false],
    [`https://www.instagram.com.other.invalid/${handle}/`, false],
    [`https://user@www.instagram.com/${handle}/`, false],
    [`//www.instagram.com/${handle}/`, false],
    ['http://[', false],
    ['', false],
    [null, false],
  ] as const) {
    const page = {
      url: () => origin + '/your_activity/interactions/comments',
      locator: (selector: string) => {
        expect(selector).toBe('xpath=//a[@href][not(ancestor::main)]');
        return {
          all: () =>
            Promise.resolve([
              {
                getAttribute: (attribute: string) => {
                  expect(attribute).toBe('href');
                  return Promise.resolve(href);
                },
              },
            ]),
        };
      },
    } as unknown as Page;
    expect(
      accountMatches(handle, await outsideProfilePaths(page), [
        { username: handle },
      ]),
    ).toBe(expected);
  }
});

test.each(
  (['p', 'reel'] as const).flatMap((kind) =>
    ['', '/'].map((slash) => ({ kind, slash })),
  ),
)(
  'C7 post address accepts $kind with closing slash "$slash"',
  ({ kind, slash }) => {
    expect(
      postAddress(
        `https://www.instagram.com/${kind}/${IG_FIXTURE.code}${slash}`,
        'https://www.instagram.com',
      ),
    ).toEqual({ kind, code: IG_FIXTURE.code });
  },
);
test.each([
  `https://www.instagram.com/p/${IG_FIXTURE.code}/?q=1`,
  `https://www.instagram.com/p/${IG_FIXTURE.code}?q=1`,
  `https://www.instagram.com/p/${IG_FIXTURE.code}/?`,
  `https://www.instagram.com/p/${IG_FIXTURE.code}/#comment`,
  `https://www.instagram.com/p/${IG_FIXTURE.code}/extra/`,
  `https://www.instagram.com/p/${IG_FIXTURE.code}/c/123/`,
  `https://other.invalid/p/${IG_FIXTURE.code}/`,
  `https://www.instagram.com.other.invalid/p/${IG_FIXTURE.code}/`,
  `https://www.instagram.com:444/p/${IG_FIXTURE.code}/`,
  `https://user@www.instagram.com/p/${IG_FIXTURE.code}/`,
  'https://www.instagram.com/p/a%2Fb/',
  'https://www.instagram.com/p/' + 'a'.repeat(65),
  'https://www.instagram.com/p//',
])('C7 post address refuses noncanonical input %s', (input) => {
  expect(postAddress(input, 'https://www.instagram.com')).toBeNull();
});

test('C4 row scans skip normalized-empty buttons, preserve original indices and reject nonempty unknown ages', async () => {
  let texts = [
    '',
    ' \n ',
    'generated_person A generated first comment\n8y',
    'generated_person Another generated comment\n8 years',
    'generated_person Generated week\n1w',
    'generated_person Generated day\n2d',
  ];
  const locator = {
    filter: () => locator,
    allInnerTexts: () => Promise.resolve(texts),
  };
  const page = { locator: () => locator } as unknown as Page,
    counts = { emptySkipped: 0, otherName: 0 };
  expect(
    (await readRows(page, counts)).map((row) => [
      row.username,
      row.age,
      row.index,
    ]),
  ).toEqual([
    ['generated_person', '8y', 2],
    ['generated_person', '8 years', 3],
    ['generated_person', '1w', 4],
    ['generated_person', '2d', 5],
  ]);
  expect(counts.emptySkipped).toBe(2);
  await readRows(page, counts);
  expect(counts.emptySkipped).toBe(2);
  texts = ['', 'generated_person A generated malformed comment\n8q'];
  await expect(readRows(page, counts)).rejects.toMatchObject({
    code: 'INSTAGRAM_SHAPE_CHANGED',
    token: 'row-structure',
  });
});
test('C4 relative age years use one coarse diagnostic conversion and never alter exact comment checks', () => {
  for (const age of ['1y', '1 year', '1 years'])
    expect(relativeAgeMs(age)).toBe(31557600000);
  expect(relativeAgeMs('8y')).toBe(8 * 31557600000);
  expect(relativeAgeMs('8 years')).toBe(8 * 31557600000);
  for (const [age, expected] of [
    ['2w', 1209600000],
    ['2 weeks', 1209600000],
    ['2d', 172800000],
    ['2 days', 172800000],
    ['2h', 7200000],
    ['2 hours', 7200000],
    ['2m', 120000],
    ['2 minutes', 120000],
    ['2s', 2000],
    ['2 seconds', 2000],
  ] as const)
    expect(relativeAgeMs(age)).toBe(expected);
  for (const age of ['8q', '8months', '8y trailing'])
    expect(relativeAgeMs(age)).toBeNull();
});

test.each(['owner', 'author', 'text', 'time', 'several'] as const)(
  'red-check %s independently rejects a planted wrong match',
  async (field) => {
    const { items } = await instagramFixture(),
      item = items[0]!;
    const comment = {
      username: item.account.handle!,
      text: item.text,
      id: IG_FIXTURE.commentId,
      createdAt: item.createdAt,
    };
    const post = {
      kind: 'p',
      code: IG_FIXTURE.code,
      owner: item.reference.ownerHandle!,
      ownerCount: 1,
      ownerMatchesProfile: true,
      caption: IG_FIXTURE.caption,
      captionComplete: true,
      createdAt: IG_FIXTURE.postAt,
      comments: [comment],
    } as PostProjection;
    // B2.2 (2026-11-24 13:44 local): a differing account alone is a rename
    // and confirms as account-differs; the owner red check is now the
    // structural one, owner links naming more than one account.
    if (field === 'owner') post.ownerCount = 2;
    if (field === 'author') comment.username = IG_FIXTURE.other.username;
    if (field === 'text') comment.text = 'Wrong generated text';
    if (field === 'time')
      comment.createdAt = new Date(
        Date.parse(item.createdAt) + 60001,
      ).toISOString();
    if (field === 'several')
      post.comments.push({ ...comment, id: '2828282828' });
    expect(confirmComment(post, item, item.account.handle!).state).toBe(
      'unconfirmed',
    );
  },
);
test('C29 an ownerless comment confirms only by own exact text, exact time and uniqueness on the post', async () => {
  const { items } = await instagramFixture();
  const item = items[0]!;
  const owner = item.reference.ownerHandle!;
  item.reference.ownerHandle = null;
  const comment = {
    username: item.account.handle!,
    text: item.text,
    id: IG_FIXTURE.commentId,
    createdAt: item.createdAt,
  };
  const post = {
    kind: 'p',
    code: IG_FIXTURE.code,
    owner,
    ownerCount: 1,
    ownerMatchesProfile: true,
    caption: null,
    captionComplete: true,
    createdAt: IG_FIXTURE.postAt,
    comments: [comment],
  } as PostProjection;
  expect(confirmComment(post, item, item.account.handle!).state).toBe(
    'confirmed',
  );
  for (const change of [
    { username: IG_FIXTURE.other.username },
    { text: 'Generated different text' },
    { createdAt: new Date(Date.parse(item.createdAt) + 60_001).toISOString() },
  ])
    expect(
      confirmComment(
        { ...post, comments: [{ ...comment, ...change }] },
        item,
        item.account.handle!,
      ).state,
    ).toBe('unconfirmed');
  expect(
    confirmComment(
      { ...post, comments: [comment, { ...comment, id: '929292' }] },
      item,
      item.account.handle!,
    ),
  ).toMatchObject({ state: 'unconfirmed', code: 'several' });
});
test('author, full normalized text, 60 second time and first owner are independent confirmation checks', async () => {
  const { items } = await instagramFixture(),
    item = items[0]!;
  const base = {
    kind: 'p',
    code: IG_FIXTURE.code,
    owner: item.reference.ownerHandle!,
    ownerCount: 1,
    ownerMatchesProfile: true,
    caption: IG_FIXTURE.caption,
    captionComplete: true,
    createdAt: IG_FIXTURE.postAt,
    comments: [
      {
        username: item.account.handle!,
        text: item.text,
        id: IG_FIXTURE.commentId,
        createdAt: item.createdAt,
      },
    ],
  } as PostProjection;
  expect(confirmComment(base, item, item.account.handle!).state).toBe(
    'confirmed',
  );
  // B2.2: a differing account alone confirms as a rename.
  expect(
    confirmComment({ ...base, owner: 'different' }, item, item.account.handle!),
  ).toMatchObject({ state: 'confirmed', ownerCheck: 'account-differs' });
  for (const [change, code] of [
    [{ ownerCount: 2 }, 'owner'],
    [{ owner: 'different', comments: [] }, 'owner'],
    [
      {
        comments: [
          {
            ...base.comments[0]!,
            createdAt: new Date(
              Date.parse(item.createdAt) + 60001,
            ).toISOString(),
          },
        ],
      },
      'time',
    ],
    [{ comments: [{ ...base.comments[0]!, text: 'Different text' }] }, 'text'],
    [
      {
        comments: [
          { ...base.comments[0]!, username: IG_FIXTURE.other.username },
        ],
      },
      'not-shown',
    ],
    [
      { comments: [...base.comments, { ...base.comments[0]!, id: '282828' }] },
      'several',
    ],
  ] as const)
    expect(
      confirmComment(
        {
          ...base,
          ...change,
          comments: change.comments ? [...change.comments] : base.comments,
        },
        item,
        item.account.handle!,
      ),
    ).toMatchObject({ state: 'unconfirmed', code });
  expect(
    confirmComment(
      {
        ...base,
        comments: [
          {
            ...base.comments[0]!,
            createdAt: new Date(
              Date.parse(item.createdAt) + 60000,
            ).toISOString(),
          },
        ],
      },
      item,
      item.account.handle!,
    ).state,
  ).toBe('confirmed');
  expect(rowCandidate(item.text.slice(0, 23) + '...', item.text)).toBe(true);
  expect(rowCandidate('Short...', item.text)).toBe(false);
  expect(utcWindow('2025-07-31T00:00:00.000Z')).toEqual([
    '2025-07-30',
    '2025-08-01',
  ]);
  expect(
    postAddress(
      'https://www.instagram.com/reel/A_-19/',
      'https://www.instagram.com',
    ),
  ).toEqual({ kind: 'reel', code: 'A_-19' });
  for (const path of [
    '/p/../',
    '/p/a/c/99/',
    '/p/a%2Fb/',
    '/p/' + 'a'.repeat(65) + '/',
  ])
    expect(
      postAddress(
        'https://www.instagram.com' + path,
        'https://www.instagram.com',
      ),
    ).toBeNull();
});
