import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { createMemoryArchive } from '../archive/index.ts';
import { openArchivePaths } from '../node/index.ts';
import { describeStructure } from './index.ts';

const synthetic = new URL('../../../../fixtures/synthetic/', import.meta.url);
const fixture = new URL(
  'instagram/no-match/unrelated-synthetic-archive/',
  synthetic,
);

// The platform-wide sweep checks the planted names independently. Verify the
// positive shape here, where no unrelated exports share this file pattern.
test.each([
  ['.', '<root>/<segment>/<file>.json'],
  ['..', '<root>/<segment>/<segment>/<file>.json'],
])(
  'unknown maps in a folder or its parents (%s) retain types without names',
  async (relative, expectedPattern) => {
    const archive = await openArchivePaths([
      fileURLToPath(new URL(relative, fixture)),
    ]);
    try {
      const report = await describeStructure(archive);
      const file = report.files.find(
        ({ pattern }) => pattern === expectedPattern,
      );
      expect(file?.paths).toEqual([
        { path: '$', types: ['object'] },
        { path: '$.<key>', types: ['null', 'object'] },
        { path: '$.<key>.<key>', types: ['boolean', 'number'] },
      ]);
    } finally {
      await archive.close();
    }
  },
);

test.each([1, 50, 51])(
  'a map with %i names cannot disclose even its first key',
  async (size) => {
    const map: Record<string, boolean> = { plainsparrow: false };
    for (let i = 1; i < size; i++) map[`finch_${i}`] = true;
    const archive = createMemoryArchive(
      'renamed',
      {
        'data/unknown.json': JSON.stringify([map]),
      },
      { chunkSize: 1 },
    );
    const report = await describeStructure(archive);
    expect(JSON.stringify(report)).not.toMatch(/plainsparrow|finch_/);
    expect(report.files[0]?.paths).toContainEqual({
      path: '$[].<key>',
      types: ['boolean'],
    });
  },
);

test('a known filename does not authorize unrelated keys, nested maps or JS targets', async () => {
  const comments = await readFile(
    new URL('incoming/fern_folder/fern_file.json', fixture),
    'utf8',
  );
  const archive = createMemoryArchive(
    'renamed',
    {
      'data/fern_subdir/foreign.json': comments,
      'data/tweets.js':
        'window.bluejay = [{"tweet":{"full_text":"invented","field\\u005fmouse":{"text":true},"constructor":false}}]',
      'data/manifest.js':
        'orchid.branch = {"archiveInfo":{"generationDate":null,"othername":true}}',
      'comments/post_comments_7.json': JSON.stringify([
        {
          string_map_data: {
            Comment: { value: 'invented' },
            tealbird: { value: true },
          },
          full_text: 123,
        },
      ]),
      'media/photo.fern_extension': 'unused',
    },
    { chunkSize: 1 },
  );
  const report = await describeStructure(archive);
  const serialized = JSON.stringify(report);
  for (const name of [
    'fern_subdir',
    'fern_extension',
    'bluejay',
    'field_mouse',
    'constructor',
    'orchid',
    'branch',
    'othername',
    'tealbird',
    'invented',
  ])
    expect(serialized).not.toContain(name);
  const paths = (name: string) =>
    report.files.find(({ pattern }) => pattern === name)?.paths;
  expect(paths('data/tweets.js')).toContainEqual({
    path: '$[].tweet.full_text',
    types: ['string'],
  });
  expect(paths('data/tweets.js')).toContainEqual({
    path: '$[].tweet.<key>.<key>',
    types: ['boolean'],
  });
  expect(paths('data/manifest.js')).toContainEqual({
    path: '$.archiveInfo.generationDate',
    types: ['null'],
  });
  expect(paths('comments/post_comments_N.json')).toContainEqual({
    path: '$[].string_map_data.Comment.value',
    types: ['string'],
  });
  expect(paths('comments/post_comments_N.json')).toContainEqual({
    path: '$[].<key>',
    types: ['number'],
  });
  expect(report.otherFiles).toEqual([
    { directory: 'media', extension: '<extension>', count: 1 },
  ]);
});

test.each([
  'instagram-text-2026-07-31-abc',
  'instagram-text-2026-07-31-abc (1)',
  'instagram-text-2026-07-31-abc_2(3).zip',
])('the identity in %s still overrides permitted field names', async (name) => {
  const archive = createMemoryArchive(name, {
    'posts.json': '[{"text":"invented","title":"second"}]',
    'data/tweets.js': '[{"tweet":{"full_text":"invented","id_str":"third"}}]',
  });
  const report = await describeStructure(archive);
  const serialized = JSON.stringify(report);
  expect(serialized).not.toContain('text');
  expect(serialized).toContain('$[].title');
  expect(serialized).toContain('$[].tweet.id_str');
});

test('known paths survive a combined report across synthetic export formats', async () => {
  const archive = await openArchivePaths(
    [
      'instagram/current-parts-reels/instagram-synth_fern-2026-07-31-a1b2c3/',
      'instagram/personal-german/instagram-profile-german/',
      'x/note-tweets/archive/',
      'x/grailbird/archive/',
    ].map((path) => fileURLToPath(new URL(path, synthetic))),
  );
  try {
    const report = await describeStructure(archive);
    const file = (name: string) =>
      report.files.find(({ pattern }) => pattern === name);
    expect(file('data/js/tweets/N_N.js')).toMatchObject({
      assignments: ['Grailbird.data.tweets_N_N'],
    });
    expect(file('data/js/tweets/N_N.js')?.paths).toContainEqual({
      path: '$[].user.screen_name',
      types: ['string'],
    });
    expect(file('data/note-tweet.js')?.paths).toContainEqual({
      path: '$[].noteTweet.core.text',
      types: ['string'],
    });
    expect(
      file('your_instagram_activity/comments/reels_comments.json')?.paths,
    ).toContainEqual({
      path: '$.comments_reels_comments[].string_map_data.Time.timestamp',
      types: ['number'],
    });
    expect(
      file(
        'personal_information/personal_information/personal_information.json',
      )?.paths,
    ).toContainEqual({
      path: '$.profile_user[].string_map_data.Benutzername.value',
      types: ['string'],
    });
  } finally {
    await archive.close();
  }
});

test('combining numbered parts cannot reopen a collapsed map or lose a type', async () => {
  const rows = (offset: number) =>
    JSON.stringify([
      {
        title: 'invented',
        ...Object.fromEntries(
          Array.from(
            { length: 25 },
            (_, index) =>
              [`bird_${index + offset}`, offset ? null : true] as const,
          ),
        ),
      },
    ]);
  const archive = createMemoryArchive('multiple', {
    'post_comments_1.json': rows(0),
    'post_comments_2.json': rows(25),
    'post_comments_3.json': '[{"title":5}]',
  });
  const report = await describeStructure(archive);
  expect(report.files).toHaveLength(1);
  expect(report.files[0]).toMatchObject({
    pattern: 'post_comments_N.json',
    count: 3,
    parsed: 3,
    paths: [
      { path: '$', types: ['array'] },
      { path: '$[]', types: ['object'] },
      { path: '$[].<key>', types: ['boolean', 'null', 'number', 'string'] },
    ],
  });
});
