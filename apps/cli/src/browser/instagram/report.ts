import { CLI_ERRORS, CliError } from '../../cli/errors.ts';
import type { CliErrorCode } from '../../cli/errors.ts';
import { z } from 'zod';
import { POST_PATH_CLASSES } from './signals.ts';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { listImageOnlyManual } from './list-image-only.ts';
import { REPLY_CLICK_FAILURES } from './replies-click.ts';
import {
  MEDIA_ELEMENTS,
  MEDIA_KINDS,
  MEDIA_MISSING_REASONS,
  VIDEO_CANDIDATES,
} from './media-source.ts';

const count = z.number().int().nonnegative();
/** HUMAN-1: counts only; no coordinates, selectors, texts or addresses. */
export const HumanCountsSchema = z.strictObject({
  clicks: count,
  fallbacks: count,
  pathMsBucket: z.strictObject({ lt300: count, lt700: count, lt1500: count }),
  scrollBursts: count,
  extraWaitMsBucket: z.strictObject({
    lt1000: count,
    lt5000: count,
    lt16000: count,
  }),
});
/** ROW-TRAIL-1/2: closed classes of a list row's line after its age. */
export const ROW_TRAILING_CLASSES = [
  'edited',
  'see-translation',
  'pinned',
  'translated',
  'reply',
  'hidden',
  'liked-by-creator',
  'author',
  'creator',
  'other',
  'none',
] as const;
export type RowTrailingClass = (typeof ROW_TRAILING_CLASSES)[number];
/** Per step, maxima of accepted trailing-line rows per class and feature. */
export const TrailingLabelRowsSchema = z.strictObject({
  edited: count,
  seeTranslation: count,
  pinned: count,
  translated: count,
  reply: count,
  hidden: count,
  likedByCreator: count,
  author: count,
  creator: count,
  other: count,
  features: z.strictObject({
    letterOnly: count,
    digits: count,
    nonAscii: count,
    words: z.strictObject({ one: count, two: count, threePlus: count }),
    lengthBucket: z.strictObject({
      '1-10': count,
      '11-20': count,
      '21-30': count,
    }),
  }),
});
export type TrailingLabelRows = z.infer<typeof TrailingLabelRowsSchema>;
const sourceCountSchema = z.strictObject({
  responses: count,
  bodies: count,
  single: count,
  sequence: count,
  failed: count,
  responsesWithCode: count,
  bodiesWithCode: count,
});
const sourceFieldsSchema = z.strictObject({
  owner: z.boolean(),
  time: z.boolean(),
  caption: z.boolean(),
  image: z.boolean(),
});
export const SecondSourceReportSchema = z.strictObject({
  contentTypes: z.strictObject({
    json: sourceCountSchema,
    javascript: sourceCountSchema,
  }),
  objects: z
    .array(
      z.strictObject({
        path: z
          .string()
          .max(1024)
          .refine((path) =>
            path.split('.').every((part) => {
              const stem = part.replace(/(?:\[\])+$/u, '');
              return (
                /^(?:[a-z_]+|\*)?(?:\[\])*$/u.test(part) &&
                (REPORT_KEYS.has(stem) || (stem === '' && part.length > 0))
              );
            }),
          ),
        keys: z.array(z.string().refine((key) => REPORT_KEYS.has(key))).max(64),
        keysCapped: z.boolean(),
        fields: sourceFieldsSchema,
      }),
    )
    .max(64),
  objectsCapped: z.boolean(),
  skippedParameters: count,
});
export type SecondSourceReport = z.infer<typeof SecondSourceReportSchema>;
export const BODY_CLASSES = [
  'bare-not-found',
  'json',
  'html',
  'empty',
  'other',
  'unreadable',
  'large',
  'not-classified',
] as const;
export type BodyClass = (typeof BODY_CLASSES)[number];
export const PostRequestsSchema = z
  .array(
    z
      .strictObject({
        path: z.enum(POST_PATH_CLASSES),
        status: z.number().int().min(100).max(599),
        count: z.number().int().positive(),
        bodyClasses: z
          .array(
            z.strictObject({
              class: z.enum(BODY_CLASSES),
              count: z.number().int().positive(),
            }),
          )
          .max(BODY_CLASSES.length)
          .optional(),
      })
      .refine((group) => {
        if (group.status < 400 || group.status > 499)
          return group.bodyClasses === undefined;
        return (
          group.bodyClasses !== undefined &&
          new Set(group.bodyClasses.map((body) => body.class)).size ===
            group.bodyClasses.length &&
          group.bodyClasses.reduce((sum, body) => sum + body.count, 0) ===
            group.count
        );
      }),
  )
  .max(POST_PATH_CLASSES.length * 500);
export type PostRequestStatus = z.infer<typeof PostRequestsSchema>[number];
/** POST-READY-1: counts and booleans only; never a URL, ID or text. */
export const POST_OPEN_PATH_CLASSES = [
  'post',
  'reel',
  'comments-list',
  'other-instagram',
  'other-host',
  'about-blank',
  'unknown',
] as const;
export type PostOpenPathClass = (typeof POST_OPEN_PATH_CLASSES)[number];
export const PostOpenDiagnosticSchema = z.strictObject({
  navigationStarted: z.boolean(),
  navigationMs: count.nullable(),
  documentResponse: z.boolean(),
  documentStatus: z.number().int().min(100).max(599).nullable(),
  pagePathClass: z.enum(POST_OPEN_PATH_CLASSES),
  pressPosition: z.enum(['left', 'middle', 'right']).optional(),
  hoverPassed: z.boolean().optional(),
});
export type PostOpenDiagnostic = z.infer<typeof PostOpenDiagnosticSchema>;
const PostRetrySchema = z.strictObject({
  step: z.number().int().positive(),
  retryStep: z.number().int().positive().nullable(),
  stage: z.enum([
    'post-open',
    'list',
    'list-raw',
    'post-no-target',
    'post-not-ready',
    'post-read-shape',
  ]),
  waitedMs: count,
  // POST-READ-1: `shape-changed` when the reopened post-read failed again.
  outcome: z.enum(['ready', 'timeout', 'shape-changed']).nullable(),
});
export type PostRetry = z.infer<typeof PostRetrySchema>;
export const PostRetriesSchema = z
  .strictObject({
    used: z.number().int().min(0).max(3),
    entries: z.array(PostRetrySchema).max(3),
  })
  .refine((value) => value.used === value.entries.length);

export const RowSignatureDiagnosticSchema = z
  .strictObject({
    observed: z.boolean(),
    sameAsBeforeApply: z.boolean().nullable(),
    sameAsPreviousStep: z.boolean().nullable(),
    previousWindowDifferent: z.boolean().nullable(),
  })
  .refine(
    (value) =>
      value.observed === (value.sameAsBeforeApply !== null) &&
      (value.sameAsPreviousStep === null ||
        value.previousWindowDifferent !== null),
  );
export type RowSignatureDiagnostic = z.infer<
  typeof RowSignatureDiagnosticSchema
>;
export const ListRegionsSchema = z.strictObject({
  observed: z.boolean(),
  main: count,
  dialog: count,
  elsewhere: count,
  distinctParents: count,
  ignoredTextMatches: count,
  ignoredDatedWindowMatches: count,
  ignoredDatedWindowRows: count,
  afterApply: z.strictObject({
    readbackObserved: z.boolean(),
    startMatches: z.boolean(),
    endMatches: z.boolean(),
  }),
});
const NavigationContainerSchema = z
  .strictObject({
    links: z.strictObject({
      post: count,
      profile: count,
      yourActivity: count,
      other: count,
    }),
    timeElements: count,
    timesWithinWindow: count,
    handleElements: count,
    images: count,
    checkboxes: count,
    scrollContainers: count,
  })
  .refine((value) => value.timesWithinWindow <= value.timeElements);
export const ListNavigationSchema = z
  .strictObject({
    observed: z.boolean(),
    observationFailed: z.boolean(),
    waitedForReadiness: z.boolean().optional(),
    filterDialogPresent: z.boolean().optional(),
    pageKind: z
      .enum([
        'dated-rows',
        'handles-images-no-times',
        'empty-marker',
        'no-times',
        'filter-dialog',
        'unobserved',
      ])
      .optional(),
    listContainerScrollable: z.boolean().nullable().optional(),
    knownEmptyStatePresent: z.boolean(),
    containers: z.strictObject({
      main: NavigationContainerSchema,
      dialog: NavigationContainerSchema,
      navAside: NavigationContainerSchema,
      elsewhere: NavigationContainerSchema,
    }),
  })
  .refine((value) => value.observed !== value.observationFailed);
export type ListNavigation = z.infer<typeof ListNavigationSchema>;
export const ListRowDiagnosticSchema = z.strictObject({
  observed: z.boolean(),
  waitedForReadiness: z.boolean().optional(),
  capped: z.boolean(),
  total: count,
  displayNameObserved: z.boolean(),
  displayNameAmbiguous: z.boolean(),
  page: ListNavigationSchema.optional(),
  rows: z
    .array(
      z
        .strictObject({
          container: z.enum(['main', 'dialog', 'elsewhere']),
          shape: z.enum(['counted', 'listitem', 'unlabelled-button']),
          visible: z.boolean(),
          textPresent: z.boolean(),
          textLength: count,
          textEqualsExport: z.boolean(),
          textContainsExport: z.boolean(),
          authorParsed: z.boolean(),
          authorLength: count,
          authorEqualsHandle: z.boolean(),
          authorEqualsDisplayName: z.boolean().nullable(),
          commentTextLength: count,
          commentTextEqualsExport: z.boolean(),
          matcherExportStartsWithRow: z.boolean(),
          matcherRowStartsWithExport: z.boolean(),
          broadExportStartsWithRow: z.boolean(),
          broadRowStartsWithExport: z.boolean(),
          exportTextLengthBucket: z.enum(['0-20', '21-60', '61-120', '>120']),
          labelRelativeTimePresent: z.boolean(),
          listContainerScrollable: z.boolean().nullable(),
          rowTextStartsWithHandle: z.boolean(),
          exportStartsWithCommentText: z.boolean(),
          commentTextStartsWithExport: z.boolean(),
          exportStartsWithCommentPrefix: z.boolean(),
          trailingEllipsisPresent: z.boolean(),
          imagePresent: z.boolean(),
          ancestry: z.strictObject({
            nav: z.boolean(),
            aside: z.boolean(),
            header: z.boolean(),
            navigation: z.boolean(),
            tablist: z.boolean(),
            dialog: z.boolean(),
          }),
          singleLinkPathClass: z.enum([
            'post',
            'profile',
            'your-activity',
            'other',
            'none',
            'multiple',
          ]),
          anchorCount: count,
          firstHandleAnchorIndex: z.number().int().min(-1),
          handleElementPresent: z.boolean(),
          timeElementPresent: z.boolean(),
          labelPresent: z.boolean(),
          labelLength: count,
          labelContainsExport: z.boolean(),
          exactTimeObserved: z.boolean(),
          timestampWithinWindow: z.boolean().nullable(),
        })
        .refine(
          (row) =>
            row.firstHandleAnchorIndex < row.anchorCount &&
            (!row.exactTimeObserved || row.timeElementPresent),
        ),
    )
    .max(40),
});
export type ListRowDiagnostic = z.infer<typeof ListRowDiagnosticSchema>;
const ShapeAgeSchema = z.enum([
  'en-s',
  'en-m',
  'en-h',
  'en-d',
  'en-w',
  'en-y',
  'de-s',
  'de-m',
  'de-h',
  'de-d',
  'de-w',
  'de-y',
  'none',
]);
const LineBucketSchema = z.enum(['0', '1-20', '21-60', '61-120', '>120']);
export const RowShapeDiagnosticSchema = z.strictObject({
  observed: z.boolean(),
  total: count,
  capped: z.boolean(),
  rows: z
    .array(
      z.strictObject({
        lineCount: count,
        linesCapped: z.boolean(),
        lineLengths: z.array(LineBucketSchema).max(64),
        handleLinePresent: z.boolean(),
        lines: z
          .array(
            z.strictObject({
              lengthBucket: LineBucketSchema,
              equalsHandle: z.boolean(),
              ageClass: ShapeAgeSchema,
              countedLabel: z.boolean(),
            }),
          )
          .max(64),
        ageClasses: z.array(ShapeAgeSchema).max(13),
        countedLabelPresent: z.boolean(),
        failurePart: z.enum([
          'none',
          'username',
          'text',
          'age',
          'extra-trailing-line',
        ]),
        /** ROW-TRAIL-1: refused rows only; a closed class, never the line. */
        trailingClass: z.enum(ROW_TRAILING_CLASSES).optional(),
        anchors: count,
        linkClasses: z.strictObject({
          post: count,
          profile: count,
          yourActivity: count,
          other: count,
        }),
        imagePresent: z.boolean(),
      }),
    )
    .max(30),
});
export type RowShapeDiagnostic = z.infer<typeof RowShapeDiagnosticSchema>;
export const SoleCommentDiagnosticSchema = z.strictObject({
  observed: z.boolean(),
  observationFailed: z.boolean(),
  observationStop: z.literal('step-deadline').optional(),
  answerNamesFocal: z.boolean(),
  answerValid: z.boolean(),
  childCountProofSource: z.enum(['network', 'script', 'conflict', 'absent']),
  childCountProofClass: z.enum([
    'absent',
    'zero',
    'positive',
    'invalid',
    'mixed',
  ]),
  answerCommentSetSize: count,
  /** The post's own caption object, not counted as a comment (REPLY-SOLE-1 B). */
  captionEntriesExcluded: count,
  answerSetValid: z.boolean(),
  answerExtraEntries: z
    .strictObject({
      captionObjects: count,
      otherParentReferences: count,
      focalChildReferences: count,
      unresolvedObjects: count,
      duplicateFocalObjects: count,
    })
    .optional(),
  /**
   * REPLY-SOLE-3: caption objects outside the post's own caption key, by their
   * relation to this post: the same caption ID as the excluded one, the
   * caption of an item in this post's own carousel list, or anything else
   * (which still refuses). Counts only, absent when there were none.
   */
  captionRelations: z
    .strictObject({ sameId: count, samePostMedia: count, other: count })
    .optional(),
  answerTraversalCapped: z.boolean(),
  declaredCountSeen: count,
  declaredCountsAllOne: z.boolean().nullable(),
  pageMainCount: count.nullable(),
  pageFocalPermalinks: count.nullable(),
  pagePermalinks: count.nullable(),
  pageSamePostPermalinks: count.nullable(),
  pageReplyControls: count.nullable(),
  pageOwnReplyControls: count.nullable(),
  pageForeignReplyControls: count.nullable(),
  pageExpandControls: count.nullable(),
  /** Visible reply counters or expand texts, button or not. */
  pageReplyCounters: count.nullable(),
  pageRows: count.nullable(),
  focalPresent: z.boolean().nullable(),
  focalPermalinks: count.nullable(),
  focalTimes: count.nullable(),
  focalTimeKinds: z
    .strictObject({
      observed: z.boolean(),
      capped: z.boolean(),
      inFocalPermalink: count,
      inOtherCommentPermalink: count,
      inPostPermalink: count,
      /** Subset of inPostPermalink whose link is exactly this post's address. */
      inSamePostPermalink: count,
      unlinked: count,
    })
    .optional(),
  /**
   * REPLY-SOLE-2 D: where the one unlinked time beside the sole comment sits
   * and whether it equals the post caption object's time to the second, as
   * closed values only. Absent until the isolated comment's times were read.
   */
  unlinkedTime: z
    .strictObject({
      /** Exactly one unlinked time was examined. */
      evaluated: z.boolean(),
      /** The child, at the level where the time and the focal comment meet, that holds the time. */
      locationClass: z.enum([
        'not-evaluated',
        'focal-row',
        'image-sibling',
        'sibling-without-image',
        'sibling-with-permalink',
        'sibling-with-several-times',
      ]),
      /** Nearest enclosing link: none, a post or comment permalink, or another link. */
      ancestorLink: z.enum(['not-evaluated', 'none', 'permalink', 'other']),
      outsideFocalRow: z.boolean().nullable(),
      outsidePermalinks: z.boolean().nullable(),
      datetimeEqualsCaption: z.boolean().nullable(),
      notComparable: z
        .enum([
          'no-unlinked-time',
          'several-unlinked-times',
          'caption-absent',
          'caption-ambiguous',
          'caption-time-unreadable',
          'datetime-unreadable',
        ])
        .optional(),
      /** All REPLY-SOLE-2 B time conditions hold for this time. */
      admitted: z.boolean(),
    })
    .optional(),
  focalRows: count.nullable(),
  focalControls: count.nullable(),
  /** A reply control, counter or row at the focal comment forbids a zero. */
  replyControlDecision: z.enum(['not-evaluated', 'absent', 'read-normally']),
  firstFailedGate: z.enum([
    'not-evaluated',
    'none',
    'sole-answer-focal',
    'sole-child-proof',
    'sole-answer-set',
    'sole-declared-count',
    'sole-page-main',
    'sole-page-permalinks',
    'sole-page-controls',
    'sole-page-rows',
    'sole-focal',
    'sole-observation',
  ]),
});
export type SoleCommentDiagnostic = z.infer<typeof SoleCommentDiagnosticSchema>;
export const ReplyScopeDiagnosticSchema = z.strictObject({
  observed: z.boolean(),
  soleComment: SoleCommentDiagnosticSchema.optional(),
  scopeKind: z.enum(['structural', 'sole-comment']).optional(),
  /** With a zero child count: zero written, or replies read normally. */
  zeroDecision: z.enum(['sole-zero', 'read-normally']).optional(),
  failedCheck: z.enum([
    'none',
    'address',
    'focal-count',
    'focal-time',
    'focal-time-match',
    'author-text',
    'single-root',
    'avatar',
    'outer-shape',
    'reply-group',
    'scope-depth',
  ]),
  addressResolved: z.boolean(),
  addressWithMatchId: z.boolean(),
  pageUrlMatchIdPresent: z.boolean(),
  focalCount: count.nullable(),
  focalTimeCount: count.nullable(),
  nearbyTimeCount: count.nullable(),
  focalTimePresent: z.boolean().nullable(),
  focalTimeExact: z.boolean().nullable(),
  focalTimeWithinExportTolerance: z.boolean().nullable(),
  contentObserved: z.boolean().nullable(),
  authorMatches: z.boolean().nullable(),
  textMatches: z.boolean().nullable(),
  rootCount: count.nullable(),
  rootMainCount: count.nullable(),
  rootFocalCount: count.nullable(),
  avatarCount: count.nullable(),
  avatarMatches: z.boolean().nullable(),
  parentChildrenCount: count.nullable(),
  outerDivCount: count.nullable(),
  avatarObserved: z.boolean(),
  chosenDepth: z.number().int().min(1).max(12).nullable(),
  levels: z
    .array(
      z.strictObject({
        depth: z.number().int().min(1).max(12),
        childrenCapped: z.boolean(),
        zeroBoundary: z
          .strictObject({
            observed: z.boolean(),
            overBound: z.boolean(),
            totalChildren: count,
            inspectedElements: count,
            focalChildren: count,
            focalOtherPermalinks: count,
            foreignChildren: count,
            directAnchors: count,
          })
          .optional(),
        children: z
          .array(
            z.strictObject({
              containsFocal: z.boolean(),
              otherPermalinks: count,
              times: count,
              expandControls: count.nullable(),
              images: count,
            }),
          )
          .max(32),
      }),
    )
    .max(12),
});
export type ReplyScopeDiagnostic = z.infer<typeof ReplyScopeDiagnosticSchema>;
const ProbeRowSchema = z.strictObject({
  authorEqualsHandle: z.boolean(),
  matcherExportStartsWithRow: z.boolean(),
  matcherRowStartsWithExport: z.boolean(),
  broadExportStartsWithRow: z.boolean(),
  broadRowStartsWithExport: z.boolean(),
  targetMatched: z.boolean(),
  ageClass: z.enum(['same-day', 'within-3-days', 'older', 'unknown']),
});
export const ListProbeViewSchema = z.strictObject({
  observed: z.boolean(),
  ownRows: count,
  targetMatched: z.boolean(),
  capped: z.boolean(),
  rows: z.array(ProbeRowSchema).max(30),
  scrollContainerObserved: z.boolean(),
  scrollHeightGreaterThanClient: z.boolean().nullable(),
});
export const PROBE_WAITS = [
  'probe-attach',
  'filtered-read',
  'filtered-scroll',
  'filtered-settle',
  'newest-navigation-load',
  'newest-navigation-rows',
  'newest-navigation-account',
  'newest-open-sort',
  'newest-select-sort',
  'newest-sort-readback',
  'newest-apply',
  'newest-reload-load',
  'newest-reload-rows',
  'newest-reload-account',
  'newest-settle',
  'newest-read',
  'wider-navigation-load',
  'wider-navigation-rows',
  'wider-navigation-account',
  'wider-open-filter',
  'wider-select-filter',
  'wider-filter-readback',
  'wider-apply',
  'wider-settle',
  'probe-close',
] as const;
export type ProbeWait = (typeof PROBE_WAITS)[number];
const probeFailure = {
  observationFailed: z.boolean(),
  timeoutWait: z.enum(PROBE_WAITS).nullable(),
};
export const FilteredProbeSchema = z.strictObject({
  ...probeFailure,
  zeroRows: z
    .strictObject({
      emptyStatePresent: z.boolean(),
      loadingPresent: z.boolean(),
      listContainerPresent: z.boolean(),
      waitedMs: z.number().int().min(0).max(5000),
      secondObserved: z.boolean(),
      secondOwnRows: count,
      changed: z.boolean(),
      observationFailed: z.boolean(),
    })
    .optional(),
  initial: ListProbeViewSchema,
  scrolls: z
    .array(
      z.strictObject({
        rowsBefore: count,
        rowsAfter: count,
        targetMatched: z.boolean(),
        observed: z.boolean(),
        rows: z.array(ProbeRowSchema).max(30),
      }),
    )
    .max(3),
});
const SortElementSchema = z.strictObject({
  tag: z.enum([
    'button',
    'div',
    'span',
    'input',
    'label',
    'select',
    'option',
    'li',
    'ul',
    'section',
    'form',
    'main',
    'body',
    'html',
    'other',
  ]),
  role: z
    .enum([
      'button',
      'radio',
      'option',
      'radiogroup',
      'listbox',
      'checkbox',
      'dialog',
      'other',
    ])
    .nullable(),
  checked: z.boolean().nullable(),
  ariaChecked: z.boolean().nullable(),
  ariaSelected: z.boolean().nullable(),
  ariaPressed: z.boolean().nullable(),
  dataSelected: z.boolean().nullable(),
});
export const SortControlStructureSchema = z.strictObject({
  observed: z.boolean(),
  capped: z.boolean(),
  element: SortElementSchema.nullable(),
  descendants: z.strictObject({ input: count, label: count, radio: count }),
  ancestors: z.strictObject({ input: count, label: count, radio: count }),
  nearestDescendant: SortElementSchema.nullable(),
  nearestAncestor: SortElementSchema.nullable(),
  applyEnabled: z.boolean().nullable(),
});
export type SortControlStructure = z.infer<typeof SortControlStructureSchema>;
const SortStructuresSchema = z.strictObject({
  before: SortControlStructureSchema,
  after: SortControlStructureSchema,
});
export const NewestProbeSchema = z.strictObject({
  ...probeFailure,
  sort: z
    .strictObject({
      menuControlFound: z.boolean().optional(),
      controlFound: z.boolean(),
      optionsOffered: count,
      selectedBefore: z.boolean(),
      clickTarget: z.enum(['not-clicked', 'named-role-button']).optional(),
      structure: SortStructuresSchema.optional(),
      chosenReadback: z.boolean(),
      readback: z.enum(['none', 'attributes', 'row-order']).optional(),
      rowOrderRequired: z.boolean().optional(),
      rowOrder: z
        .strictObject({
          required: z.literal(3),
          rows: count,
          timesKnown: count,
          nonIncreasing: z.boolean(),
          distinct: z.boolean(),
          proved: z.boolean(),
        })
        .optional(),
      applyFound: z.boolean(),
      applyEnabled: z.boolean().nullable(),
      applySkipped: z.boolean(),
      listChangeObserved: z.boolean().nullable(),
      elapsedMs: count,
      failedStep: z.enum([
        'none',
        'open',
        'options',
        'select',
        'readback',
        'apply',
        'reload',
        'settle',
        'read',
      ]),
    })
    .optional(),
  sortReadback: z.boolean(),
  settledReload: z.boolean(),
  view: ListProbeViewSchema,
});
export type FilteredProbe = z.infer<typeof FilteredProbeSchema>;
export const WidenedProbeSchema = FilteredProbeSchema.extend({
  radiusDays: z.union([z.literal(7), z.literal(31)]),
  subsetGap: z.boolean().optional(),
  filter: z.strictObject({
    readbackObserved: z.boolean(),
    startMatches: z.boolean(),
    endMatches: z.boolean(),
    applied: z.boolean(),
  }),
  scrollCount: z.number().int().min(0).max(3),
  failedStep: z.enum([
    'none',
    'navigation',
    'filter',
    'readback',
    'apply',
    'settle',
    'read',
  ]),
}).refine(
  (value) =>
    value.scrollCount === value.scrolls.length &&
    (value.filter.readbackObserved ||
      (!value.filter.startMatches && !value.filter.endMatches)),
);
export type WidenedProbe = z.infer<typeof WidenedProbeSchema>;
export type NewestProbe = z.infer<typeof NewestProbeSchema>;
export const ReplyControlsDiagnosticSchema = z.strictObject({
  count,
  capped: z.boolean(),
  controls: z
    .array(
      z.strictObject({
        shape: z.enum([
          'exact-view-replies',
          'view-all-n-replies',
          'view-replies-n',
          'hide-replies',
          'hide-all-replies',
          'view-more-replies',
          'other',
        ]),
        digitsPresent: z.boolean(),
        numberEqualsAnswer: z.boolean().nullable(),
        accepted: z.boolean(),
        tag: z.enum(['button', 'div', 'other']),
        role: z.enum(['button', 'other']).nullable(),
      }),
    )
    .max(20),
});
export type ReplyControlsDiagnostic = z.infer<
  typeof ReplyControlsDiagnosticSchema
>;
export const REPLY_STOP_SITES = [
  'initial-window',
  'scope',
  'page-address',
  'reply-group',
  'row-window',
  'row-block',
  'row-text',
  'controls',
  'postclick-no-growth',
  'window',
  'control-visible',
  'expansion-window',
  'click',
  'postclick-wait',
  'answer-check',
] as const;
export const ReplyExpansionDiagnosticSchema = z.strictObject({
  stopAt: z.enum(REPLY_STOP_SITES).nullable(),
  rows: z
    .array(
      z.strictObject({
        index: z.number().int().min(0).max(49),
        observed: z.boolean(),
        observationFailed: z.boolean(),
        directChildCount: count,
        childrenCapped: z.boolean(),
        children: z
          .array(
            z.strictObject({
              tag: z.enum([
                'div',
                'span',
                'a',
                'time',
                'button',
                'ul',
                'li',
                'other',
              ]),
              role: z
                .enum(['button', 'link', 'list', 'listitem', 'other'])
                .nullable(),
            }),
          )
          .max(20),
        divBlocks: count,
        spansByDepth: z.array(count).length(12),
        ownHandleLinks: count,
        authorLinks: count,
        authorDistinctHrefs: count,
        permalinks: count,
        times: count,
        permalinkDepths: z.array(z.number().int().min(1).max(12)).max(20),
        deeperPermalinks: count,
        extraction: z.enum(['legacy', 'adjacent', 'answer', 'none']),
        failedStep: z.enum([
          'none',
          'author',
          'text',
          'time',
          'permalink',
          'answer-id',
          'answer-time',
          'answer-author',
          'answer-text',
        ]),
      }),
    )
    .max(50)
    .optional(),
  clicks: z
    .array(
      z.strictObject({
        clicked: z.boolean(),
        rowsBefore: count,
        rowsAfter: count.nullable(),
        controlsAfter: ReplyControlsDiagnosticSchema.nullable(),
        candidatesAfter: z
          .strictObject({
            li: count,
            ul: count,
            roleLists: count,
            divButtons: count,
            commentPermalinks: count,
            datedTimes: count,
            ownHandleLinks: count,
          })
          .nullable(),
        nestedListAppeared: z.boolean().nullable(),
        observationFailed: z.boolean(),
        // The one bounded click on the focal comment's own control. Closed
        // classes from the driver's own phases only; never page content.
        dispatch: z
          .strictObject({
            failure: z.enum(REPLY_CLICK_FAILURES),
            timeoutMs: count,
            elapsedMs: count,
            attempts: z.number().int().min(0).max(100),
            visibleBefore: z.boolean().nullable(),
            enabledBefore: z.boolean().nullable(),
            boxStableBefore: z.boolean().nullable(),
          })
          .optional(),
        poll: z
          .strictObject({
            maxMs: z.literal(5000),
            elapsedMs: count,
            firstGrowthMs: count.nullable(),
            timeout: z.boolean(),
            observationFailed: z.boolean(),
            samples: z.number().int().min(0).max(51),
            after: z
              .array(
                z.strictObject({
                  location: z.enum([
                    'scope',
                    'parent',
                    'next-sibling',
                    'elsewhere-in-main',
                  ]),
                  li: count,
                  ul: count,
                  otherCommentPermalinks: count,
                  datedTimes: count,
                  progressbars: count,
                  loadingSvgs: count,
                }),
              )
              .max(4),
          })
          .optional(),
      }),
    )
    .max(10),
});
export type ReplyRowDiagnostic = NonNullable<
  z.infer<typeof ReplyExpansionDiagnosticSchema>['rows']
>[number];
export type ReplyExpansionDiagnostic = z.infer<
  typeof ReplyExpansionDiagnosticSchema
>;
export const ReplyAnswerDiagnosticSchema = z.strictObject({
  source: z.enum(['network', 'script', 'absent', 'conflict']).optional(),
  script: z
    .strictObject({
      objectsInspected: count,
      focalMatches: count,
      qualified: count,
      parameterObjectsSkipped: count,
      failedChecks: z.strictObject({
        id: count,
        author: count,
        time: count,
        text: count,
      }),
      childCountClass: z.enum([
        'absent',
        'zero',
        'positive',
        'invalid',
        'mixed',
      ]),
      capped: z.boolean(),
      observationFailed: z.boolean(),
    })
    .optional(),
  answerPresent: z.boolean(),
  answerValid: z.boolean(),
  answerTotal: count,
  rowsShown: count,
  // REPLY-SET-1 counts: answer entries bound to the focal comment, shown rows
  // that claim exactly one of them, entries no shown row claimed, and
  // declared replies the answer carries no entry for. Never IDs or values.
  answerEntries: count.optional(),
  shownRowsMatched: count.optional(),
  answerOnlyEntries: count.optional(),
  hiddenCount: count.optional(),
  bodiesInspected: count,
  matchIdBodies: count,
  parameterMatchIdBodies: count,
  focalObjects: count,
  traversalCapped: z.boolean(),
  childCountSeen: z.boolean(),
  childCountClasses: z.array(z.enum(['zero', 'positive', 'invalid'])).max(3),
  childCountClass: z.enum(['zero', 'positive', 'absent', 'invalid', 'mixed']),
  paths: z
    .array(z.strictObject({ path: z.enum(POST_PATH_CLASSES), bodies: count }))
    .max(POST_PATH_CLASSES.length),
  html: z.strictObject({
    documents: count,
    jsonScripts: count,
    matchIdDocuments: count,
    observationFailed: z.boolean(),
  }),
});
export type ReplyAnswerDiagnostic = z.infer<typeof ReplyAnswerDiagnosticSchema>;
// Same values as ACCOUNT_CLASSES below, declared here because the schema
// is built before that constant.
const ACCOUNT_CLASS_VALUES = ['expected', 'absent', 'other'] as const;
export const IMAGE_ONLY_OUTCOMES = [
  'list-image-only',
  'not-filtered',
  'no-initial-account-row',
  'first-check-failed',
  'second-read-account',
  'second-read-candidate',
  'second-check-failed',
  'dom-changed',
] as const;
export const ListTimeoutDiagnosticSchema = z
  .strictObject({
    rowContainers: count,
    readableRows: count,
    imageOnlyRows: count,
    statusElementPresent: z.boolean(),
    busyElementPresent: z.boolean(),
    // No real empty-result class has been established for this reader.
    emptyStateClassKnown: z.literal(false),
    emptyStatePresent: z.literal(false),
    rowsObserved: z.boolean(),
    filter: z.strictObject({
      applied: z.boolean(),
      readbackObserved: z.boolean(),
      startMatches: z.boolean(),
      endMatches: z.boolean(),
    }),
    dom: z.strictObject({
      observed: z.boolean(),
      changes: count,
      lastChangeAfterApplyMs: count.nullable(),
      observedForMs: count,
    }),
    observationFailed: z.boolean(),
    rowSignature: RowSignatureDiagnosticSchema.optional(),
    regions: ListRegionsSchema.optional(),
    /**
     * LIST-DIAG: which input of the image-only settlement decided this list,
     * as closed values only (no handle, ID, text or time).
     */
    imageOnlyDecision: z
      .strictObject({
        filteredTimeout: z.boolean(),
        initialAccountRow: z.boolean(),
        firstReadAccountClass: z.enum(ACCOUNT_CLASS_VALUES).nullable(),
        firstCheck: z.boolean(),
        secondRead: z.boolean(),
        secondReadAccountClass: z.enum(ACCOUNT_CLASS_VALUES).nullable(),
        secondReadCandidates: count.nullable(),
        secondCheck: z.boolean().nullable(),
        domChangesSame: z.boolean().nullable(),
        lastChangeSame: z.boolean().nullable(),
        retainedResult: z.boolean(),
        outcome: z.enum(IMAGE_ONLY_OUTCOMES),
      })
      .optional(),
  })
  .refine(
    (value) =>
      value.readableRows + value.imageOnlyRows <= value.rowContainers &&
      (value.dom.lastChangeAfterApplyMs === null ||
        (value.dom.observed &&
          value.dom.lastChangeAfterApplyMs <= value.dom.observedForMs)) &&
      (value.filter.readbackObserved ||
        (!value.filter.startMatches && !value.filter.endMatches)),
  );
export type ListTimeoutDiagnostic = z.infer<typeof ListTimeoutDiagnosticSchema>;
const memoryFields = {
  jsHeapUsedMB: count,
  jsHeapTotalMB: count,
  nodes: count,
  documents: count,
  jsEventListeners: count,
  frames: count,
};
export const MemoryValuesSchema = z
  .strictObject(memoryFields)
  .refine((value) => value.jsHeapUsedMB <= value.jsHeapTotalMB);
export type MemoryValues = z.infer<typeof MemoryValuesSchema>;
export const MemorySampleSchema = z.union([
  z
    .strictObject({
      observed: z.literal(true),
      observationFailed: z.literal(false),
      ...memoryFields,
    })
    .refine((value) => value.jsHeapUsedMB <= value.jsHeapTotalMB),
  z.strictObject({
    observed: z.literal(false),
    observationFailed: z.literal(true),
    jsHeapUsedMB: z.null(),
    jsHeapTotalMB: z.null(),
    nodes: z.null(),
    documents: z.null(),
    jsEventListeners: z.null(),
    frames: z.null(),
  }),
]);
export type MemorySample = z.infer<typeof MemorySampleSchema>;
export const RunMemorySchema = z
  .strictObject({
    samples: count,
    failedSamples: count,
    sessionAttached: z.boolean(),
    observationFailed: z.boolean(),
    peak: MemoryValuesSchema.nullable(),
  })
  .refine(
    (value) =>
      value.failedSamples <= value.samples &&
      (value.failedSamples === 0 || value.observationFailed) &&
      (value.peak !== null) === value.samples > value.failedSamples,
  );
export type RunMemory = z.infer<typeof RunMemorySchema>;
export function combineRunMemory(values: readonly RunMemory[]): RunMemory {
  let peak: MemoryValues | null = null;
  for (const value of values)
    if (value.peak) {
      if (!peak) peak = { ...value.peak };
      else
        for (const key of Object.keys(memoryFields) as (keyof MemoryValues)[])
          peak[key] = Math.max(peak[key], value.peak[key]);
    }
  return RunMemorySchema.parse({
    samples: values.reduce((n, value) => n + value.samples, 0),
    failedSamples: values.reduce((n, value) => n + value.failedSamples, 0),
    sessionAttached: values.some((value) => value.sessionAttached),
    observationFailed: values.some((value) => value.observationFailed),
    peak,
  });
}
export const PageRecyclingSchema = z
  .strictObject({
    intervalSteps: z.literal(20),
    count: count,
    events: z.array(
      z.strictObject({
        afterStep: count,
        nextStep: count,
        reason: z.literal('step-interval'),
        checks: z.literal('next-list'),
      }),
    ),
  })
  .refine(
    (value) =>
      value.count === value.events.length &&
      value.events.every(
        (event, index) =>
          event.nextStep === event.afterStep + 1 &&
          event.afterStep >=
            (index ? value.events[index - 1]!.afterStep : 0) + 20,
      ),
  );
const imageDiagnosticFields = {
  /** IMAGE-2: 1-based carousel slide holding the exact address, or null. */
  // Optional so reports written before IMAGE-2 still parse.
  carouselPosition: z.number().int().positive().nullable().optional(),
  carouselFirstSlide: z.boolean().nullable().optional(),
  qualifyingObjects: count,
  matchingLists: count,
  distinctListLengths: z.array(count),
  source: z.enum(['img-current-src', 'none']),
};
export const ImageDiagnosticSchema = z
  .strictObject(imageDiagnosticFields)
  .refine(
    (value) =>
      value.matchingLists <= value.qualifyingObjects &&
      value.distinctListLengths.length <= value.qualifyingObjects &&
      value.distinctListLengths.every(
        (length, index) =>
          index === 0 || length > value.distinctListLengths[index - 1]!,
      ) &&
      (value.source !== 'none' || value.matchingLists === 0) &&
      ((value.carouselPosition ?? null) === null) ===
        ((value.carouselFirstSlide ?? null) === null) &&
      ((value.carouselPosition ?? null) === null ||
        (value.qualifyingObjects === 1 &&
          value.source !== 'none' &&
          value.carouselFirstSlide === (value.carouselPosition === 1))),
  );
export type ImageDiagnostic = z.infer<typeof ImageDiagnosticSchema>;
const StepImageSchema = z
  .strictObject({
    status: z.enum([
      'stored',
      'not-captured',
      'too-large',
      'not-image',
      'not-attempted',
    ]),
    bytes: count,
    ...imageDiagnosticFields,
    // IMAGE-3, optional so earlier reports still parse.
    mediaKind: z.enum(MEDIA_KINDS).optional(),
    element: z.enum(MEDIA_ELEMENTS).optional(),
    missingReason: z.enum(MEDIA_MISSING_REASONS).optional(),
    // IMAGE-4, optional.
    answerDeclaresVideo: z.boolean().nullable().optional(),
    receivedCandidateImages: count.optional(),
    // IMAGE-5, optional: which video candidates existed, in choice order.
    alsoAvailable: z.array(z.enum(VIDEO_CANDIDATES)).max(3).optional(),
  })
  .refine(
    (value) =>
      ImageDiagnosticSchema.safeParse({
        ...(value.carouselPosition === undefined
          ? {}
          : { carouselPosition: value.carouselPosition }),
        ...(value.carouselFirstSlide === undefined
          ? {}
          : { carouselFirstSlide: value.carouselFirstSlide }),
        qualifyingObjects: value.qualifyingObjects,
        matchingLists: value.matchingLists,
        distinctListLengths: value.distinctListLengths,
        source: value.source,
      }).success,
  );
export const ListWindowSchema = z
  .strictObject({
    observed: z.boolean(),
    observationFailed: z.boolean(),
    windowLengthDays: z.number().int().positive().nullable(),
    exportInsideWorkspaceWindow: z.boolean().nullable(),
    exportInsideUtcWindow: z.boolean().nullable(),
    startEndSameDay: z.boolean().nullable(),
    startYearOffset: z.number().int().nullable(),
    endYearOffset: z.number().int().nullable(),
  })
  .refine(
    (value) =>
      value.observed !== value.observationFailed &&
      Object.entries(value)
        .filter(([key]) => !['observed', 'observationFailed'].includes(key))
        .every(([, field]) => (field !== null) === value.observed),
  );
export type ListWindow = z.infer<typeof ListWindowSchema>;
// IG-OWNER-DIAG-1: the closed class of a profile link's text.
const OwnerTextClassSchema = z.enum([
  'username',
  'username-prefix',
  'display-name-like',
  'empty',
  'other',
]);
export const ContextStepReportSchema = z
  .looseObject({
    postReadingBudget: z
      .strictObject({
        navigationMs: count,
        reopenMs: count,
        focalSearchMs: count,
        replyResponseMs: count,
        marginMs: count,
        budgetMs: count,
      })
      .refine(
        (value) =>
          value.budgetMs ===
          value.navigationMs +
            value.reopenMs +
            value.focalSearchMs +
            value.replyResponseMs +
            value.marginMs,
      )
      .optional(),
    deadline: z
      .strictObject({
        budgetMs: count,
        elapsedMs: count,
        stage: z.enum([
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
        ]),
        expired: z.literal(true),
      })
      .optional(),
    replies: z
      .strictObject({
        read: z.number().int().min(0).max(50),
        moreCount: z.number().int().nonnegative(),
        capped: z.boolean(),
        reason: z
          .enum([
            'reply-window-empty',
            'reply-window-incomplete',
            'reply-controls-changed',
            'reply-scope-unverified',
            'reply-answer-incomplete',
            'reply-answer-absent',
            'reply-answer-conflict',
            'reply-answer-mismatch',
            'reply-read-failed',
            'deferred-not-rendered',
          ])
          .optional(),
        answerChecked: z.boolean().optional(),
        // REPLY-SET-2: present only on a marked set; counts, never values.
        set: z.enum(['complete', 'incomplete']).optional(),
        answerOnly: count.optional(),
        hidden: count.optional(),
      })
      .optional(),
    image: StepImageSchema.optional(),
    // CHECK-SKIP-1: closed reason and field names only.
    canaryUnchecked: z
      .strictObject({
        reason: z.enum(['several-objects', 'field-not-found']),
        fields: z.array(z.enum(['owner', 'time', 'caption', 'image'])).max(4),
      })
      .optional(),
    memory: MemorySampleSchema.optional(),
    // REQ-1: closed counts of image downloads aborted per class and loaded.
    imagesAborted: z
      .strictObject({ list: count, avatar: count, other: count })
      .optional(),
    imagesLoaded: count.optional(),
    // HUMAN-1: closed counts of the less mechanical input in this step.
    humanInput: HumanCountsSchema.optional(),
    // RETAIN-1: closed; freshRead marks the comment's single fresh re-read.
    repeatedResult: z
      .strictObject({
        freshRead: z.boolean(),
        outcome: z.enum(['candidates', 'list-repeated', 'other']),
      })
      .optional(),
    // B2.3: count-only shapes of the read's text-less rows, never contents.
    textlessRows: z
      .strictObject({
        rows: count,
        classes: z.strictObject({
          image: count,
          'emoji-only': count,
          'sticker-or-gif': count,
          empty: count,
          other: count,
        }),
        withTimeLabel: count,
        withAltText: count,
        images: count,
        observationFailed: z.boolean(),
      })
      .optional(),
    // B2.4: this no-row read is followed by one widened re-read.
    noRowReread: z
      .strictObject({
        widenedDays: z.literal(1),
        filterMatched: z.boolean(),
        rows: count,
      })
      .optional(),
    listTimeout: ListTimeoutDiagnosticSchema.optional(),
    rowSignature: RowSignatureDiagnosticSchema.optional(),
    listRegions: ListRegionsSchema.optional(),
    listRows: ListRowDiagnosticSchema.optional(),
    rowShape: RowShapeDiagnosticSchema.optional(),
    replyScope: ReplyScopeDiagnosticSchema.optional(),
    replyAnswer: ReplyAnswerDiagnosticSchema.optional(),
    replyControls: ReplyControlsDiagnosticSchema.optional(),
    replyExpansion: ReplyExpansionDiagnosticSchema.optional(),
    oldestSortStructure: SortStructuresSchema.optional(),
    handleOnlySkipped: count.optional(),
    trailingLabelRows: TrailingLabelRowsSchema.optional(),
    listRowsAfterApply: ListRowDiagnosticSchema.optional(),
    listPageUnfiltered: ListNavigationSchema.optional(),
    unfilteredOldestSortApplied: z.boolean().optional(),
    listPageAfterDialogClosed: ListNavigationSchema.optional(),
    filterDialogClosedObserved: z.boolean().optional(),
    afterDialogSameAsAfterApply: z.boolean().optional(),
    listWindow: ListWindowSchema.optional(),
    filteredProbe: FilteredProbeSchema.optional(),
    diagnosticControl: z.boolean().optional(),
    newestProbe: NewestProbeSchema.optional(),
    widenedProbes: z.array(WidenedProbeSchema).max(2).optional(),
    ready: z.strictObject({ postMs: count }).optional(),
    // POST-READY-1: closed diagnostics of a row-click post open.
    postOpen: PostOpenDiagnosticSchema.optional(),
    // POST-READ-1: the closed site of a post-read `post-structure` throw.
    postRead: z.lazy(() => PostReadDiagnosticSchema).optional(),
    postRequests: PostRequestsSchema.optional(),
    secondSource: SecondSourceReportSchema.optional(),
    otherName: z.number().int().nonnegative().optional(),
    confirmedBy: z.enum(['post', 'list']).optional(),
    ownerLinksOneAccount: z.boolean().optional(),
    ownerEqualsExport: z.boolean().optional(),
    firstProfileNamesOwner: z.boolean().optional(),
    // IG-OWNER-DIAG-1: which part of the owner-profile rule held.
    ownerProfile: z
      .strictObject({
        firstProfileIsOwner: z.boolean(),
        firstTextProfileExists: z.boolean(),
        firstTextProfileIsOwner: z.boolean(),
        firstTextProfileTextEqualsUsername: z.boolean(),
        profileLinks: z.number().int().nonnegative(),
        distinctProfileNames: z.number().int().nonnegative(),
        firstTextProfileText: OwnerTextClassSchema,
        // REV1: the owner's own text link and site-section links.
        ownerTextLinkExists: z.boolean(),
        ownerTextLinkTextEqualsUsername: z.boolean(),
        ownerTextLinkClass: OwnerTextClassSchema,
        profileLinksSingleSegmentNonAccount: z.number().int().nonnegative(),
      })
      .optional(),
  })
  .refine(
    (value) =>
      value['result'] !== 'list-image-only' ||
      (value['confirmed'] === false &&
        value['candidates'] === 0 &&
        value.image?.status === 'not-attempted' &&
        value.listTimeout !== undefined &&
        listImageOnlyManual(value.listTimeout)),
  );

export const CONTEXT_STOP_TOKENS = [
  'login',
  'challenge',
  'checkpoint',
  'locked',
  'rate-limit',
  'notice-error',
  'http-429',
  'rate-signal',
  'list-timeout',
  'post-timeout',
  'step-deadline',
  'run-wait-deadline',
  'canary-auto-undecided',
  'navigation',
  'browser-closed',
  'extensions-added',
  'account-readback',
  'account-changed',
  'page-language',
  'row-structure',
  'reply-window-empty',
  'reply-window-incomplete',
  'reply-controls-changed',
  'reply-scope-unverified',
  'reply-answer-incomplete',
  'reply-answer-absent',
  'reply-answer-conflict',
  'reply-answer-mismatch',
  'reply-read-failed',
  'filter-control',
  'post-structure',
  'comment-structure',
  'unexpected-action',
  'unexpected-page',
  'tab-inventory',
  'non-owned-tab',
  'request-journal',
  'second-source',
  'field-mismatch',
  'canary-check',
  'disk-low',
  'stopped',
  'window-not-rendering',
] as const;
export type ContextStopToken = (typeof CONTEXT_STOP_TOKENS)[number];
export const AccountCheckSchema = z
  .strictObject({
    profileLinkFound: z.boolean(),
    outsidePathCount: count,
    rows: count,
    ownRows: count,
    elapsedMs: count,
    reads: z.number().int().positive(),
    lastReadAfterDeadline: z.boolean(),
  })
  .refine((value) => value.ownRows <= value.rows);
export type AccountCheck = z.infer<typeof AccountCheckSchema>;
export const ACCOUNT_CLASSES = ['expected', 'absent', 'other'] as const;
export type AccountClass = (typeof ACCOUNT_CLASSES)[number];
export const AccountReadbackSchema = z.strictObject({
  accountBeforeClass: z.enum(ACCOUNT_CLASSES),
  accountAfterClass: z.enum(ACCOUNT_CLASSES),
});
export function accountClass(
  expected: string,
  paths: readonly string[],
): AccountClass {
  const profiles = paths.filter((path) =>
    /^\/[A-Za-z0-9_.]{1,30}\/$/.test(path),
  );
  if (
    profiles.some(
      (path) => path.toLowerCase() === `/${expected.toLowerCase()}/`,
    )
  )
    return 'expected';
  return profiles.length ? 'other' : 'absent';
}
export class ContextStop extends CliError {
  warningKind?: 'http-429' | 'limit-notice' | 'warning-notice';
  readonly token: ContextStopToken;
  readonly accountCheck?: AccountCheck;
  /** ROW-TRAIL-1: closed class of the refused list row's trailing line. */
  trailingClass?: RowTrailingClass;
  /** NAV-DIAG-1: closed classes of the failed list navigation. */
  navigationFailure?: NavigationFailure;
  constructor(
    code: CliErrorCode,
    token: ContextStopToken,
    accountCheck?: AccountCheck,
  ) {
    super(code);
    this.token = token;
    if (
      accountCheck &&
      code === 'ACCOUNT_MISMATCH' &&
      token === 'account-changed'
    )
      this.accountCheck = Object.freeze(AccountCheckSchema.parse(accountCheck));
  }
}
/** POST-READ-1: closed throw sites of a post-read `post-structure` stop. */
export const POST_READ_SITES = [
  'read-address',
  'read-element',
  'read-links',
  'settled-deadline',
  'expansion-identity',
  'reply-page-address',
  'reply-control-visible',
] as const;
export type PostReadSite = (typeof POST_READ_SITES)[number];
/** What settledPost last saw before its deadline. */
export const SETTLED_LAST = [
  'no-element',
  'unstable',
  'read-address',
  'read-element',
  'read-links',
  'read-timeout',
] as const;
export const PostReadDiagnosticSchema = z.strictObject({
  site: z.enum(POST_READ_SITES),
  settledLast: z.enum(SETTLED_LAST).optional(),
  pagePathClass: z.enum(POST_OPEN_PATH_CLASSES),
  focalPostAttached: z.boolean().nullable(),
  focalCommentAttached: z.boolean().nullable(),
});
export type PostReadDiagnostic = z.infer<typeof PostReadDiagnosticSchema>;
/**
 * POST-READ-1: the same `INSTAGRAM_SHAPE_CHANGED` / `post-structure` stop,
 * carrying its closed site and, where the thrower had the page, closed
 * observations of it.
 */
export class PostReadShape extends ContextStop {
  readonly site: PostReadSite;
  postRead?: PostReadDiagnostic;
  constructor(site: PostReadSite, postRead?: PostReadDiagnostic) {
    super('INSTAGRAM_SHAPE_CHANGED', 'post-structure');
    this.site = site;
    if (postRead) this.postRead = PostReadDiagnosticSchema.parse(postRead);
  }
}
export function postReadText(value: PostReadDiagnostic): string {
  return (
    `; postReadSite=${value.site}` +
    (value.settledLast ? `; postReadSettledLast=${value.settledLast}` : '') +
    `; postReadPagePath=${value.pagePathClass}` +
    `; postReadFocalPost=${value.focalPostAttached ?? 'unknown'}` +
    `; postReadFocalComment=${value.focalCommentAttached ?? 'unknown'}`
  );
}
export const CONTEXT_CAUSE_STAGES = [
  'run',
  'run-start',
  'browser-launch',
  'browser-setup',
  'start',
  'checkpoint',
  'pace',
  'attempt',
  'list-read',
  'post-open',
  'post-read',
  'capture',
  'compare',
  'settlement',
  'canary-check',
  'progress',
  'answers',
  'network',
  'manual-match',
  'snapshot',
  'read-back',
  'structure-report',
  'extension-report',
  'automatic-check',
  'audit',
  'end-run',
  'acceptance',
  'browser-close',
  'confirmation-close',
  'projection',
] as const;
export type ContextCauseStage = (typeof CONTEXT_CAUSE_STAGES)[number];
export const ERROR_CLASSES = [
  'target-closed',
  'page-crashed',
  'timeout',
  'navigation',
  'protocol',
  'other',
] as const;
export type ErrorClass = (typeof ERROR_CLASSES)[number];
/** Exact type/name only: generic Playwright errors retain the class other. */
export function errorClass(error: unknown): ErrorClass {
  if (!(error instanceof Error)) return 'other';
  const names = [error.name, error.constructor.name];
  for (const [name, value] of [
    ['TargetClosedError', 'target-closed'],
    // Playwright 1.63.0's packaged client preserves this constructor spelling.
    ['TargetClosedError2', 'target-closed'],
    ['PageCrashedError', 'page-crashed'],
    ['TimeoutError', 'timeout'],
    ['NavigationError', 'navigation'],
    ['ProtocolError', 'protocol'],
  ] as const)
    if (names.includes(name)) return value;
  return 'other';
}
/** NAV-DIAG-1: closed classes of a failed comments-list navigation. */
export const NAV_NET_ERRORS = [
  'TIMED_OUT',
  'CONNECTION_RESET',
  'CONNECTION_CLOSED',
  'CONNECTION_REFUSED',
  'NAME_NOT_RESOLVED',
  'INTERNET_DISCONNECTED',
  'NETWORK_CHANGED',
  'ABORTED',
  'FAILED',
  'BLOCKED_BY_CLIENT',
  'HTTP2_PROTOCOL_ERROR',
  'EMPTY_RESPONSE',
] as const;
export const NAV_MESSAGE_CLASSES = [
  'timeout-exceeded',
  ...NAV_NET_ERRORS.map(
    (name) => `net-err-${name.toLowerCase().replaceAll('_', '-')}`,
  ),
  'interrupted-by-navigation',
  'other',
] as [string, ...string[]];
export type NavMessageClass =
  | 'timeout-exceeded'
  | `net-err-${string}`
  | 'interrupted-by-navigation'
  | 'other';
export const NAV_PATH_CLASSES = [
  'comments-list',
  'login',
  'challenge',
  'other-instagram',
  'other-host',
  'about-blank',
  'unknown',
] as const;
export type NavPathClass = (typeof NAV_PATH_CLASSES)[number];
export const NavigationFailureSchema = z.strictObject({
  errorClass: z.enum(ERROR_CLASSES),
  messageClass: z.enum(NAV_MESSAGE_CLASSES),
  elapsedMs: z.number().int().nonnegative(),
  documentResponse: z.boolean(),
  documentStatus: z.number().int().min(100).max(599).nullable(),
  pagePathClass: z.enum(NAV_PATH_CLASSES),
  targetPathClass: z.enum(NAV_PATH_CLASSES).nullable(),
  guardAborted: z.boolean(),
  guardHostClass: z
    .enum(['instagram', 'cdninstagram', 'fbcdn', 'other'])
    .nullable(),
});
export type NavigationFailure = z.infer<typeof NavigationFailureSchema>;
export function navigationFailureText(value: NavigationFailure): string {
  return (
    `; navErrorClass=${value.errorClass}; navMessageClass=${value.messageClass}` +
    `; navElapsedMs=${value.elapsedMs}; navDocumentResponse=${value.documentResponse}` +
    `; navDocumentStatus=${value.documentStatus ?? 'none'}` +
    `; navPagePath=${value.pagePathClass}; navTargetPath=${value.targetPathClass ?? 'none'}` +
    `; navGuardAborted=${value.guardAborted}; navGuardHost=${value.guardHostClass ?? 'none'}`
  );
}
export const ERROR_NAMES = [
  'Error',
  'ZodError',
  'AbortError',
  'AggregateError',
  'EvalError',
  'URIError',
  'TypeError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'TimeoutError',
  'TargetClosedError',
  'TargetClosedError2',
  'PageCrashedError',
  'NavigationError',
  'ProtocolError',
  'NonRecoverableDOMError',
  'JavaScriptErrorInEvaluate',
  'other-name',
] as const;
export const PLAYWRIGHT_MESSAGE_CLASSES = [
  'execution-context-destroyed',
  'element-detached',
  'strict-mode-violation',
  'target-closed',
  'not-attached',
  'frame-detached',
  'protocol-error',
  'unmatched',
] as const;
// Declaration names in the production Instagram modules, not names from a
// stack or page. Unknown/minified names must not acquire a guessed identity.
const OWN_FUNCTION_MODULES = {
  'driver.ts': [
    'waitPage',
    'filterList',
    'listTimeoutDiagnostic',
    'navigateList',
    'checkedAccountRows',
    'readAccountRows',
    'loadList',
    'openCandidate',
    'reopenCandidate',
    'postReopenTarget',
    'postReady',
    'confirmOnPost',
    'blockCount',
    'settledPost',
  ],
  'selectors.ts': [
    'rows',
    'clickAllowed',
    'checkPage',
    'relativeAgeMs',
    'accountMatches',
    'outsideProfilePaths',
    'readRows',
    'listTimeoutRows',
    'filterWindowMatches',
    'observeListDomChanges',
    'listDiagnosticRead',
    'rowCandidate',
    'utcWindow',
    'postAddress',
    'timestamp',
    'readPost',
    'profileLinks',
    'textBlock',
    'captionText',
    'postLinks',
    'postElement',
    'scrollPostComments',
    'pathTo',
    'confirmComment',
    'currentImageSource',
  ],
  'run.ts': [
    'runContextWithDependencies',
    'runContext',
    'recordCause',
    'stop',
    'guard',
    'pause',
    'checkpoint',
    'platformStop',
    'rejectIncomplete',
    'assertAutomaticCanary',
    'waitToReopen',
    'sampleMemory',
    'snapshot',
    'finalize',
    'structure',
  ],
  'capture.ts': ['pageAnswers', 'writeOnce', 'capturePost', 'writeStructure'],
  'canary.ts': [
    'imageDiagnostic',
    'compareSources',
    'automaticCanaryCheck',
    'automaticReadbackCheck',
    'canaryAudit',
  ],
  'network.ts': [
    'observeContextRuntime',
    'observePageMemory',
    'memoryFromMetrics',
    'bodyClass',
    'allowedInstagramHost',
    'allowedInstagramURL',
    'imageHost',
    'mutation',
    'guardInstagramNetwork',
  ],
  'plan.ts': [
    'normalize',
    'ownerName',
    'instagramHandle',
    'planContext',
    'contextSummary',
    'contextList',
    'canaryRows',
  ],
  'answers.ts': [
    'parseAnswer',
    'object',
    'mediaObject',
    'postObjects',
    'walk',
    'answerSummary',
    'containsCode',
  ],
  'filter.ts': [
    'refuse',
    'values',
    'controls',
    'chooseFilterOption',
    'chooseFilterDate',
  ],
  'order.ts': ['readContextOrder', 'validateContextOrder'],
  'pace.ts': [
    'contextPace',
    'paceSummary',
    'paceText',
    'contextEstimate',
    'instagramDailyCount',
  ],
  'pages.ts': ['contextPages', 'fail', 'reject', 'classify', 'opened'],
  'signals.ts': ['hostClass', 'pathClass', 'postPathClass', 'rateSignal'],
  'report.ts': [
    'accountClass',
    'errorClass',
    'diagnosticString',
    'playwrightMessageClass',
    'ownFunction',
    'unexpectedErrorDetails',
    'causeToken',
    'contextCause',
    'causeChain',
    'stopDetails',
    'stopDetailText',
    'reportKey',
    'keyPaths',
    'pairedCode',
  ],
} as const;
const OWN_FUNCTIONS = [
  ...Object.values(OWN_FUNCTION_MODULES).flat(),
  'outside-own-code',
] as const;
export const UnexpectedErrorSchema = z.strictObject({
  errorClass: z.enum(ERROR_CLASSES),
  errorName: z.enum(ERROR_NAMES),
  playwrightMessageClass: z.enum(PLAYWRIGHT_MESSAGE_CLASSES),
  ownFunction: z.enum(OWN_FUNCTIONS),
});
type UnexpectedError = z.infer<typeof UnexpectedErrorSchema>;
const MESSAGE_PREFIXES = [
  ['Execution context was destroyed', 'execution-context-destroyed'],
  ['Cannot find context with specified id', 'execution-context-destroyed'],
  ['Element is detached from the DOM', 'element-detached'],
  ['Element was detached from the DOM', 'element-detached'],
  ['strict mode violation:', 'strict-mode-violation'],
  ['Target page, context or browser has been closed', 'target-closed'],
  ['Target closed', 'target-closed'],
  ['Element is not attached to the DOM', 'not-attached'],
  ['Frame was detached', 'frame-detached'],
  ['Frame has been detached', 'frame-detached'],
  ['Navigating frame was detached', 'frame-detached'],
  ['Protocol error (', 'protocol-error'],
] as const;
const API_PREFIXES = [
  'locator.innerText: ',
  'locator.textContent: ',
  'locator.getAttribute: ',
  'locator.count: ',
  'locator.all: ',
  'locator.click: ',
  'locator.waitFor: ',
  'locator.boundingBox: ',
  'locator.scrollIntoViewIfNeeded: ',
  'elementHandle.innerText: ',
  'elementHandle.getAttribute: ',
  'page.goto: ',
  'frame.goto: ',
  'page.title: ',
  'page.waitForURL: ',
  'browserContext.newCDPSession: ',
  'cdpSession.send: ',
  'cdpSession.detach: ',
  'mouse.move: ',
  'mouse.wheel: ',
] as const;
function diagnosticString(
  error: Error,
  key: 'name' | 'message' | 'stack',
  limit: number,
): string {
  try {
    const value: unknown = error[key];
    return typeof value === 'string' ? value.slice(0, limit) : '';
  } catch {
    return '';
  }
}
function playwrightMessageClass(
  message: string,
): UnexpectedError['playwrightMessageClass'] {
  const api = API_PREFIXES.find((prefix) => message.startsWith(prefix));
  const wrapped = api ? message.slice(api.length) : message;
  const body = wrapped.startsWith('Error: ') ? wrapped.slice(7) : wrapped;
  return (
    MESSAGE_PREFIXES.find(([prefix]) => body.startsWith(prefix))?.[1] ??
    'unmatched'
  );
}
export function ownFunction(
  stack: string,
  moduleUrl = import.meta.url,
): UnexpectedError['ownFunction'] {
  const self = fileURLToPath(moduleUrl)
    .replaceAll('\\', '/')
    .replace(/^\/([A-Za-z]:\/)/, '$1');
  const sourceDirectory = dirname(self).replaceAll('\\', '/') + '/';
  const isBundle = /\/(?:socialprune\.mjs|engine\.cjs)$/.test(self);
  for (const line of stack.split(/\r?\n/).slice(1, 65)) {
    // Match complete V8 frame syntax; never extract a token from message text.
    const frame = /^\s+at (?:async )?(?:(.*?) \((.+)\)|(.+))$/.exec(line);
    if (!frame) continue;
    const location = /^(.*):\d+:\d+$/.exec(frame[2] ?? frame[3] ?? '');
    if (!location) continue;
    let path = location[1]!;
    try {
      if (path.startsWith('file:')) path = fileURLToPath(path);
      else if (!/^(?:[A-Za-z]:[\\/]|\/)/.test(path)) continue;
    } catch {
      continue;
    }
    path = path.replaceAll('\\', '/').replace(/^\/([A-Za-z]:\/)/, '$1');
    if (path.includes('/node_modules/') && !(isBundle && path === self))
      continue;
    const sourceModule = path.startsWith(sourceDirectory)
      ? /^([^/]+\.ts)$/.exec(path.slice(sourceDirectory.length))?.[1]
      : isBundle
        ? /\/apps\/cli\/src\/browser\/instagram\/([^/]+\.ts)$/.exec(path)?.[1]
        : undefined;
    const module = Object.keys(OWN_FUNCTION_MODULES).find(
      (file) => sourceModule === file,
    );
    if (sourceModule && !module) return 'outside-own-code';
    if (!module && !(isBundle && path === self)) continue;
    const name = /^(?:Module\.|Object\.)?([A-Za-z_$][A-Za-z0-9_$]*)$/.exec(
      frame[1] ?? '',
    )?.[1];
    const allowed: readonly string[] = module
      ? OWN_FUNCTION_MODULES[module as keyof typeof OWN_FUNCTION_MODULES]
      : OWN_FUNCTIONS;
    if (name && allowed.includes(name))
      return name as UnexpectedError['ownFunction'];
    return 'outside-own-code';
  }
  return 'outside-own-code';
}
function unexpectedErrorDetails(error: unknown): UnexpectedError {
  const name =
    error instanceof Error ? diagnosticString(error, 'name', 128) : '';
  const message =
    error instanceof Error ? diagnosticString(error, 'message', 2048) : '';
  const stack =
    error instanceof Error ? diagnosticString(error, 'stack', 32768) : '';
  return UnexpectedErrorSchema.parse({
    errorClass: errorClass(error),
    errorName: ERROR_NAMES.find((value) => value === name) ?? 'other-name',
    playwrightMessageClass: playwrightMessageClass(message),
    ownFunction: ownFunction(stack),
  });
}
const RUNTIME_EVENTS = [
  'page-crash',
  'browser-disconnected',
  'page-close',
] as const;
export const RuntimeReportSchema = z.strictObject({
  pageCrashes: count,
  browserDisconnects: count,
  unexpectedPageCloses: count,
  browserObserved: z.boolean(),
  observationFailed: z.boolean(),
  events: z.array(
    z.strictObject({
      event: z.enum(RUNTIME_EVENTS),
      step: count,
      stage: z.enum(CONTEXT_CAUSE_STAGES),
      count: z.number().int().positive(),
    }),
  ),
});
export type RuntimeReport = z.infer<typeof RuntimeReportSchema>;
const CAUSE_TOKENS = [
  'browser-timeout',
  'browser-closed',
  'aborted',
  'type-error',
  'range-error',
  'reference-error',
  'syntax-error',
  'unexpected-error',
  'unexpected-value',
  'fs-EEXIST',
  'fs-ENOSPC',
  'fs-EACCES',
  'fs-EPERM',
  'fs-ENOENT',
  'fs-EBUSY',
  'socket-EADDRINUSE',
  'socket-ECONNRESET',
  'socket-ECONNREFUSED',
  'socket-ETIMEDOUT',
  'sqlite-busy',
  'sqlite-error',
] as const;
type CauseToken = (typeof CAUSE_TOKENS)[number];
export const ContextCauseSchema = z.strictObject({
  runId: z.uuid(),
  stage: z.enum(CONTEXT_CAUSE_STAGES),
  step: z.number().int().nonnegative(),
  token: z.enum(CAUSE_TOKENS),
  chain: z.array(z.enum(CAUSE_TOKENS)).min(1).max(4),
  errorClass: z.enum(ERROR_CLASSES).optional(),
  errorName: z.enum(ERROR_NAMES).optional(),
  playwrightMessageClass: z.enum(PLAYWRIGHT_MESSAGE_CLASSES).optional(),
  ownFunction: z.enum(OWN_FUNCTIONS).optional(),
  /** RETRY-2: the own operation class whose browser wait timed out. */
  timedOut: z.enum(OWN_FUNCTIONS).optional(),
});
/** The allow-listed own function on the stack of the first browser timeout. */
export function timedOutFunction(
  error: unknown,
): UnexpectedError['ownFunction'] | undefined {
  const seen = new Set<unknown>();
  let current = error;
  for (let depth = 0; depth < 4 && !seen.has(current); depth++) {
    seen.add(current);
    if (causeToken(current) === 'browser-timeout')
      return ownFunction(
        current instanceof Error
          ? diagnosticString(current, 'stack', 32768)
          : '',
      );
    if (
      !current ||
      typeof current !== 'object' ||
      !('cause' in current) ||
      current.cause === undefined
    )
      return undefined;
    current = current.cause;
  }
  return undefined;
}
function causeToken(error: unknown): CauseToken {
  if (error && typeof error === 'object') {
    if ('code' in error) {
      for (const code of [
        'EEXIST',
        'ENOSPC',
        'EACCES',
        'EPERM',
        'ENOENT',
        'EBUSY',
      ] as const)
        if (error.code === code) return `fs-${code}`;
      for (const code of [
        'EADDRINUSE',
        'ECONNRESET',
        'ECONNREFUSED',
        'ETIMEDOUT',
      ] as const)
        if (error.code === code) return `socket-${code}`;
      if (error.code === 'ERR_SQLITE_ERROR') {
        return 'errcode' in error &&
          (error.errcode === 5 || error.errcode === 6)
          ? 'sqlite-busy'
          : 'sqlite-error';
      }
    }
    if ('name' in error) {
      if (error.name === 'TimeoutError') return 'browser-timeout';
      if (error.name === 'TargetClosedError') return 'browser-closed';
      if (error.name === 'AbortError') return 'aborted';
    }
  }
  if (error instanceof TypeError) return 'type-error';
  if (error instanceof RangeError) return 'range-error';
  if (error instanceof ReferenceError) return 'reference-error';
  if (error instanceof SyntaxError) return 'syntax-error';
  return error instanceof Error ? 'unexpected-error' : 'unexpected-value';
}
export function contextCause(
  error: unknown,
  runId: string,
  stage: ContextCauseStage,
  step: number,
) {
  const cause = causeChain(error);
  return ContextCauseSchema.parse({
    runId,
    stage,
    step,
    ...cause,
    ...(cause.token === 'unexpected-error'
      ? unexpectedErrorDetails(error)
      : {}),
    ...(cause.token === 'browser-timeout'
      ? { timedOut: timedOutFunction(error) }
      : {}),
  });
}
function causeChain(error: unknown) {
  const seen = new Set<unknown>();
  const chain: CauseToken[] = [];
  let current = error;
  while (chain.length < 4 && !seen.has(current)) {
    seen.add(current);
    chain.push(causeToken(current));
    if (
      !current ||
      typeof current !== 'object' ||
      !('cause' in current) ||
      current.cause === undefined
    )
      break;
    current = current.cause;
  }
  const token =
    [...chain]
      .reverse()
      .find(
        (value) => !['unexpected-error', 'unexpected-value'].includes(value),
      ) ?? chain[0]!;
  return { token, chain };
}
export function stopDetails(error: unknown): {
  code: string;
  token: string;
  accountCheck?: AccountCheck;
  errorClass?: ErrorClass;
  errorName?: UnexpectedError['errorName'];
  playwrightMessageClass?: UnexpectedError['playwrightMessageClass'];
  ownFunction?: UnexpectedError['ownFunction'];
  trailingClass?: RowTrailingClass;
  navigationFailure?: NavigationFailure;
  postRead?: PostReadDiagnostic;
} {
  if (
    error instanceof ContextStop &&
    CONTEXT_STOP_TOKENS.some((token) => token === error.token)
  )
    return {
      code: error.code,
      token: error.token,
      ...(error.accountCheck
        ? { accountCheck: AccountCheckSchema.parse(error.accountCheck) }
        : {}),
      ...(error.token === 'row-structure' &&
      error.trailingClass &&
      ROW_TRAILING_CLASSES.includes(error.trailingClass)
        ? { trailingClass: error.trailingClass }
        : {}),
      ...(error instanceof PostReadShape
        ? {
            postRead: PostReadDiagnosticSchema.parse(
              error.postRead ?? {
                site: error.site,
                pagePathClass: 'unknown',
                focalPostAttached: null,
                focalCommentAttached: null,
              },
            ),
          }
        : {}),
      ...(error.token === 'navigation' && error.navigationFailure
        ? {
            navigationFailure: NavigationFailureSchema.parse(
              error.navigationFailure,
            ),
          }
        : {}),
    };
  if (error instanceof CliError && Object.hasOwn(CLI_ERRORS, error.code))
    return { code: error.code, token: error.code };
  const { token } = causeChain(error);
  return {
    code: token,
    token,
    ...(token === 'unexpected-error' ? unexpectedErrorDetails(error) : {}),
  };
}
export function stopDetailText(error: unknown): string {
  const detail = stopDetails(error),
    account = detail.accountCheck;
  return (
    detail.token +
    (detail.errorClass ? `; errorClass=${detail.errorClass}` : '') +
    (detail.trailingClass ? `; trailingClass=${detail.trailingClass}` : '') +
    (detail.navigationFailure
      ? navigationFailureText(detail.navigationFailure)
      : '') +
    (detail.postRead ? postReadText(detail.postRead) : '') +
    (detail.errorName
      ? `; errorName=${detail.errorName}; playwrightMessageClass=${detail.playwrightMessageClass}; ownFunction=${detail.ownFunction}`
      : '') +
    (account
      ? `; link=${account.profileLinkFound}; outsidePathCount=${account.outsidePathCount}; rows=${account.rows}; own=${account.ownRows}; reads=${account.reads}; elapsedMs=${account.elapsedMs}; lastReadAfterDeadline=${account.lastReadAfterDeadline}`
      : '')
  );
}
const KEYS = new Set([
  'data',
  'items',
  'media',
  'code',
  'user',
  'owner',
  'username',
  'taken_at',
  'caption',
  'text',
  'image_versions2',
  'candidates',
  'url',
  'carousel_media',
  'comments',
  'id',
  'pk',
  'edges',
  'node',
  'shortcode',
  'timestamp',
  'display_url',
]);
const REPORT_KEYS = new Set([...KEYS].map((key) => key.replace(/\d/g, '')));
REPORT_KEYS.add('*');
export function reportKey(key: string): string {
  return KEYS.has(key) ? key.replace(/\d/g, '') : '*';
}
export function keyPaths(body: unknown, equal?: unknown): string[] {
  const paths = new Set<string>();
  let visited = 0;
  function walk(value: unknown, path: string, depth: number): void {
    if (++visited > 100000 || depth > 40) return;
    if (equal === undefined || value === equal) paths.add(path || '*');
    if (Array.isArray(value))
      for (const entry of value) walk(entry, path + '[]', depth + 1);
    else if (value && typeof value === 'object')
      for (const [key, entry] of Object.entries(value))
        walk(entry, (path ? path + '.' : '') + reportKey(key), depth + 1);
  }
  walk(body, '', 0);
  return [...paths].sort();
}
export function pairedCode(body: unknown): boolean {
  let visits = 0;
  function walk(input: unknown, depth: number): boolean {
    if (++visits > 100000 || depth > 40) return false;
    if (Array.isArray(input))
      return input.some((value) => walk(value, depth + 1));
    if (!input || typeof input !== 'object') return false;
    const value = input as Record<string, unknown>;
    return (
      (typeof value.code === 'string' &&
        ('comment_id' in value || 'text' in value)) ||
      Object.values(value).some((entry) => walk(entry, depth + 1))
    );
  }
  return walk(body, 0);
}
