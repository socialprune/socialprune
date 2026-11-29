import { z } from 'zod';
import {
  ItemKindSchema,
  OutcomeValueSchema,
  UtcTimestampSchema,
} from '../model/index.ts';

const id = z.string().min(1);
const count = z.number().int().nonnegative();
export const ClickListEntrySchema = z.strictObject({
  itemId: id,
  platform: id,
  kind: ItemKindSchema,
  createdAt: UtcTimestampSchema,
  outcome: OutcomeValueSchema,
  action: z.enum(['delete', 'undo-repost', 'delete-comment']),
  url: z.string().nullable(),
  day: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  text: z.string().nullable(),
  ownerHandle: z.string().nullable(),
  via: z.enum(['web-review', 'local-review']),
  /**
   * B2.4: the reading pass found no row on the day or either neighbour day;
   * Instagram no longer shows the comment, so it counts as done.
   */
  platformState: z.literal('not-visible').optional(),
});
export type ClickListEntry = z.infer<typeof ClickListEntrySchema>;
export const ClickListSchema = z.strictObject({
  accountKey: id,
  timeZone: id,
  timeZoneSource: z.enum(['flag', 'workspace', 'system']),
  entries: z.array(ClickListEntrySchema),
});
export type ClickList = z.infer<typeof ClickListSchema>;
export const ClickListCountsSchema = z.strictObject({
  deletedByYou: count,
  skipped: count,
  left: count,
  /**
   * B2.4 (parent review of 2026-11-29): open comments Instagram no longer
   * shows. They count as done, not as left, and stay listed in their own
   * group so the person can look once.
   */
  notVisible: count,
});
export const ClickListSummarySchema = z.strictObject({
  listId: id,
  accountKey: id,
  timeZone: id,
  timeZoneSource: z.enum(['flag', 'workspace', 'system']),
  revision: count,
  total: count,
  counts: ClickListCountsSchema,
});
export type ClickListSummary = z.infer<typeof ClickListSummarySchema>;
export const ClickListWindowSchema = ClickListSummarySchema.extend({
  offset: count,
  entries: z.array(ClickListEntrySchema).max(200),
});
export type ClickListWindow = z.infer<typeof ClickListWindowSchema>;
export const ClickListFormatSchema = z.enum(['csv', 'json']);
export type ClickListFormat = z.infer<typeof ClickListFormatSchema>;
