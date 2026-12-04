import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { CliError } from '../../cli/errors.ts';

export const ContextOrderSchema = z.strictObject({
  scope: z.literal('context-instagram'),
  refreshLikes: z.boolean().optional(),
  refreshReplies: z.boolean().optional(),
  captureReplies: z.boolean().optional(),
  listDiagnostic: z.boolean().optional(),
  replyDiagnostic: z.boolean().optional(),
  account: z.string().regex(/^[A-Za-z0-9_.]{1,30}$/),
  givenAt: z.iso.datetime({ offset: true }),
  words: z.string().trim().min(1).max(10000),
  maxSteps: z.number().int().min(1).max(600).optional(),
  secondsPerStep: z.number().int().min(10).max(30).optional(),
  stepsPerDay: z.number().int().min(1).max(600).optional(),
  batchPause: z.boolean().default(true),
  acceptCanary: z.boolean().default(false),
  // HUMAN-1 (ADR-028 amendment 2026-11-13): curved pointer paths, uneven
  // scrolling and longer varying waits; this reading scope only.
  humanInput: z.boolean().optional(),
  // IG-WEITER-105 v1 A (ADR-028 amendment 2026-12-04): the one --include
  // file this order covers, by the SHA-256 of its exact bytes and the number
  // of its nonblank lines.
  include: z
    .strictObject({
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
      lines: z.number().int().min(1).max(100000),
    })
    .optional(),
});
/** The fingerprint of an --include file, from the exact bytes it was read. */
export interface IncludeFingerprint {
  sha256: string;
  lines: number;
}
export function includeFingerprint(bytes: Uint8Array): IncludeFingerprint {
  return {
    sha256: createHash('sha256').update(bytes).digest('hex'),
    lines: Buffer.from(bytes)
      .toString('utf8')
      .split(/\r?\n/)
      .filter((line) => line.trim()).length,
  };
}
/**
 * Whether an order file names an include file. Read before the workspace is
 * opened, only to keep refusing --include for an order without the field
 * with INVALID_ARGUMENTS; an unreadable order reads as "no field", as before.
 */
export async function orderNamesInclude(path: string): Promise<boolean> {
  try {
    const bytes = await readFile(path);
    if (bytes.length > 65536) return false;
    const value: unknown = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(bytes),
    );
    return (
      typeof value === 'object' &&
      value !== null &&
      !Array.isArray(value) &&
      Object.hasOwn(value, 'include')
    );
  } catch {
    return false;
  }
}
/**
 * The order's include field must match the --include file read for this
 * invocation; an order that names a file needs --include. An order without
 * the field normally never reaches here with --include (INVALID_ARGUMENTS
 * earlier), but the order file is read twice: if it lost the field between
 * the reads, the --include rows must not run under it (FIX1, fail closed).
 * Without any order the interactive path keeps --include as before.
 */
export function checkOrderInclude(
  order: ContextOrder | undefined,
  include: IncludeFingerprint | undefined,
): void {
  if (!order) return;
  const named = order.value.include;
  if (!named) {
    if (include) throw new CliError('CONTEXT_ORDER_INVALID');
    return;
  }
  if (
    !include ||
    include.sha256 !== named.sha256 ||
    include.lines !== named.lines
  )
    throw new CliError('CONTEXT_ORDER_INVALID');
}
export interface ContextOrder {
  value: z.input<typeof ContextOrderSchema> & { acceptCanary: boolean };
  sha256: string;
}
export async function readContextOrder(
  path: string,
  handle: string,
  expected: string,
  actual: string,
): Promise<ContextOrder> {
  if (expected !== actual) throw new CliError('STALE_PLAN');
  try {
    const bytes = await readFile(path);
    if (bytes.length > 65536) throw new Error('size');
    const value = ContextOrderSchema.parse(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
    );
    if (value.account.toLowerCase() !== handle.toLowerCase())
      throw new Error('account');
    return { value, sha256: createHash('sha256').update(bytes).digest('hex') };
  } catch {
    throw new CliError('CONTEXT_ORDER_INVALID');
  }
}
export function validateContextOrder(
  order: ContextOrder | undefined,
  handle: string,
  canary: boolean,
  refreshLikes = false,
  refreshReplies = false,
): void {
  if (!order) return;
  const parsed = ContextOrderSchema.safeParse(order.value);
  if (
    !parsed.success ||
    (refreshLikes && refreshReplies) ||
    (refreshLikes && parsed.data.captureReplies !== undefined) ||
    (parsed.data.replyDiagnostic === true &&
      (refreshLikes ||
        parsed.data.listDiagnostic === true ||
        (!refreshReplies && parsed.data.captureReplies !== true))) ||
    (refreshReplies && parsed.data.refreshReplies !== true) ||
    (parsed.data.refreshReplies !== undefined &&
      parsed.data.refreshReplies !== refreshReplies) ||
    parsed.data.account.toLowerCase() !== handle.toLowerCase() ||
    (parsed.data.refreshLikes !== undefined &&
      parsed.data.refreshLikes !== refreshLikes) ||
    (parsed.data.listDiagnostic === true &&
      (refreshLikes ||
        refreshReplies ||
        parsed.data.maxSteps !== 1 ||
        (parsed.data.secondsPerStep !== undefined &&
          parsed.data.secondsPerStep !== 30))) ||
    !/^[a-f0-9]{64}$/.test(order.sha256)
  )
    throw new CliError('CONTEXT_ORDER_INVALID');
  if (canary && !parsed.data.acceptCanary && !refreshReplies)
    throw new CliError('CANARY_REQUIRED');
}
