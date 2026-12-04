import { readFile, open } from 'node:fs/promises';
import { join } from 'node:path';
import { buildCommand } from '@stricli/core';
import { InstagramItemIdSchema } from '@socialprune/core';
import { workspaceFlag, dryRunFlag, jsonFlag } from '../cli/context.ts';
import type { CommandRunContext } from '../cli/context.ts';
import { CliError } from '../cli/errors.ts';
import { workspacePath, assertOutput } from '../workspace/files.ts';
import { SQLiteStore } from '../workspace/sqlite-store.ts';
import {
  contextSummary,
  contextList,
  planContext,
  instagramHandle,
} from '../browser/instagram/plan.ts';
import {
  readContextOrder,
  checkOrderInclude,
  includeFingerprint,
  orderNamesInclude,
  validateContextOrder,
} from '../browser/instagram/order.ts';
import { contextPace, paceText } from '../browser/instagram/pace.ts';
import { parseWindowPlacement } from '../browser/launch.ts';
import type { WindowPlacement } from '../browser/launch.ts';

export const contextInstagramCommand = buildCommand({
  parameters: {
    flags: {
      workspace: workspaceFlag,
      account: {
        kind: 'parsed',
        parse: String,
        brief: 'Instagram export account key',
      },
      handle: {
        kind: 'parsed',
        parse: String,
        optional: true,
        brief: 'Instagram account name when the export has none',
      },
      dryRun: dryRunFlag,
      'refresh-likes': {
        kind: 'boolean',
        default: false,
        brief:
          'Reopen post-confirmed comments only to fill unobserved comment likes',
      },
      'refresh-replies': {
        kind: 'boolean',
        default: false,
        brief:
          'Reopen post-confirmed comments to record their shown replies once',
      },
      json: jsonFlag,
      include: {
        kind: 'parsed',
        parse: String,
        optional: true,
        brief:
          'Explicit file of Instagram item IDs to reconsider after earlier results; with --order only when the order names this file by SHA-256 and nonblank line count',
      },
      'diagnostic-control': {
        kind: 'parsed',
        parse: String,
        optional: true,
        brief:
          'Explicit file with one already list-confirmed item ID; list diagnostic and limit 1 only',
      },
      exclude: {
        kind: 'parsed',
        parse: String,
        optional: true,
        brief:
          'Person-written file of Instagram item IDs to leave out of this plan',
      },
      list: {
        kind: 'parsed',
        parse: String,
        optional: true,
        brief: 'New full-list file, never overwritten',
      },
      profile: {
        kind: 'parsed',
        parse: String,
        optional: true,
        brief: 'Dedicated Instagram profile',
      },
      plan: {
        kind: 'parsed',
        parse: String,
        optional: true,
        brief: 'Unchanged dry-run plan hash',
      },
      order: {
        kind: 'parsed',
        parse: String,
        optional: true,
        brief:
          'Written order for context-instagram only; acceptCanary explicitly permits automatic checks',
      },
      limit: {
        kind: 'parsed',
        parse: String,
        optional: true,
        brief:
          'Step limit, 1 to 200 without an order or up to 600 with an order',
      },
      browser: {
        kind: 'enum',
        values: ['chrome', 'edge'],
        optional: true,
        brief: 'Installed browser',
      },
      window: {
        kind: 'parsed',
        parse: parseWindowPlacement,
        optional: true,
        brief:
          'Visible browser bounds x,y,width,height; valid in dry-run without opening a browser',
      },
      lang: {
        kind: 'enum',
        values: ['en', 'de'],
        default: 'en',
        brief: 'Warning and status language',
      },
    },
  },
  docs: {
    brief:
      'Read the posts your Instagram comments belong to; agents need your exact written order for a run',
  },
  async func(
    this: CommandRunContext,
    flags: {
      workspace: string;
      account: string;
      handle?: string;
      dryRun: boolean;
      'refresh-likes': boolean;
      'refresh-replies': boolean;
      json: boolean;
      include?: string;
      'diagnostic-control'?: string;
      exclude?: string;
      list?: string;
      profile?: string;
      plan?: string;
      order?: string;
      limit?: string;
      browser?: 'chrome' | 'edge';
      window?: WindowPlacement;
      lang: 'en' | 'de';
    },
  ) {
    const handle = instagramHandle(flags.handle),
      limit = flags.limit === undefined ? 200 : Number(flags.limit);
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > (flags.order ? 600 : 200) ||
      (flags.json && flags.list) ||
      (flags['diagnostic-control'] &&
        (!flags.order ||
          flags.limit !== '1' ||
          flags.include ||
          flags.exclude ||
          flags['refresh-likes'] ||
          flags['refresh-replies'])) ||
      (flags['refresh-likes'] && flags['refresh-replies'])
    )
      throw new CliError('INVALID_ARGUMENTS');
    // IG-WEITER-105 v1 A: an order may name one include file; an order
    // without that field keeps refusing --include before the workspace opens.
    if (flags.order && flags.include && !(await orderNamesInclude(flags.order)))
      throw new CliError('INVALID_ARGUMENTS');
    if (!flags.dryRun && flags['refresh-replies'] && !flags.order)
      throw new CliError('CONTEXT_ORDER_INVALID');
    if (!flags.dryRun && !flags.order && (flags.json || !this.stdoutIsTerminal))
      throw new CliError('NOT_INTERACTIVE');
    const include = new Set<string>(),
      exclude = new Set<string>();
    // The include file is read once; its fingerprint and its IDs come from
    // the same bytes.
    const includeBytes = flags.include
      ? await readFile(flags.include)
      : undefined;
    const includeSeen = includeBytes
      ? includeFingerprint(includeBytes)
      : undefined;
    for (const [text, ids] of [
      [includeBytes?.toString('utf8'), include],
      [
        flags.exclude ? await readFile(flags.exclude, 'utf8') : undefined,
        exclude,
      ],
    ] as const)
      if (text !== undefined)
        for (const line of text.split(/\r?\n/)) {
          const value = line.trim();
          if (!value) continue;
          if (!InstagramItemIdSchema.safeParse(value).success)
            throw new CliError('INVALID_ARGUMENTS');
          ids.add(value);
        }
    if ([...exclude].some((id) => include.has(id)))
      throw new CliError('INVALID_ARGUMENTS');
    let diagnosticControl: string | undefined;
    if (flags['diagnostic-control']) {
      const bytes = await readFile(flags['diagnostic-control']);
      if (bytes.length > 65536) throw new CliError('INVALID_ARGUMENTS');
      const ids = bytes
        .toString('utf8')
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .filter(Boolean);
      if (ids.length !== 1 || !InstagramItemIdSchema.safeParse(ids[0]).success)
        throw new CliError('INVALID_ARGUMENTS');
      diagnosticControl = ids[0];
    }
    const path = await workspacePath(flags.workspace, false),
      store = await SQLiteStore.open(path.path, { readOnly: flags.dryRun });
    try {
      const plan = await planContext(
        store,
        flags.account,
        include,
        exclude,
        flags['refresh-likes'],
        flags['refresh-replies'],
        diagnosticControl,
      );
      if (
        plan.handle &&
        handle &&
        plan.handle.toLowerCase() !== handle.toLowerCase()
      )
        throw new CliError('ACCOUNT_MISMATCH');
      plan.handle ||= handle ?? '';
      if (
        flags.order &&
        flags.plan !== plan.hash &&
        !(flags.dryRun && diagnosticControl && flags.plan === undefined)
      )
        throw new CliError('STALE_PLAN');
      const order = flags.order
        ? await readContextOrder(
            flags.order,
            plan.handle,
            flags.plan ?? plan.hash,
            plan.hash,
          )
        : undefined;
      validateContextOrder(
        order,
        plan.handle,
        !flags.dryRun && plan.canary,
        Boolean(plan.refreshLikes),
        Boolean(plan.refreshReplies),
      );
      // Before any browser or profile, in a dry run and in a run.
      checkOrderInclude(order, includeSeen);
      if (diagnosticControl && order?.value.listDiagnostic !== true)
        throw new CliError('CONTEXT_ORDER_INVALID');
      const pace = contextPace(order, plan.canary);
      const data = contextSummary(
          plan,
          flags.lang,
          pace,
          order?.value.humanInput === true,
        ),
        text = contextList(plan);
      if (flags.dryRun) {
        if (flags.list) {
          await assertOutput(flags.list, flags.workspace);
          const file = await open(flags.list, 'wx');
          try {
            await file.writeFile(text);
            await file.sync();
          } finally {
            await file.close();
          }
        }
        this.reply({
          data,
          human: `${data.planned} planned, ${data.marked} marked for deletion. Manual: ${JSON.stringify(data.manual)}. Already confirmed: ${data.confirmed}. Earlier results left out: ${JSON.stringify(data.excluded)}. Person-excluded: ${data.personExcluded}. Exclusion IDs without a planned or manual entry: ${data.excludeUnmatched}.\nPlan: ${data.planHash}\nAt least ${data.steps} steps across ${data.days} days.\n${paceText(pace, flags.lang)}\n${data.warning}\n${flags.list ? '' : text}`,
        });
        return;
      }
      if (!plan.handle) throw new CliError('INSTAGRAM_ACCOUNT_NAME_MISSING');
      if (!flags.profile || flags.plan !== plan.hash)
        throw new CliError('STALE_PLAN');
      const { validateProfile, installedBrowser } =
        await import('../browser/profile.ts');
      await validateProfile(flags.profile, 'instagram');
      const executablePath = await installedBrowser(flags.browser),
        list =
          flags.list ??
          join(flags.workspace, `context-instagram-${plan.hash}.txt`);
      await assertOutput(list, flags.workspace);
      try {
        if ((await readFile(list, 'utf8')) !== text)
          throw new CliError('STALE_PLAN');
      } catch (caught) {
        if (!(
          caught &&
          typeof caught === 'object' &&
          'code' in caught &&
          caught.code === 'ENOENT'
        ))
          throw caught;
        const file = await open(list, 'wx');
        try {
          await file.writeFile(text);
          await file.sync();
        } finally {
          await file.close();
        }
      }
      const { runContext } = await import('../browser/instagram/run.ts');
      const result = await runContext({
        store,
        plan,
        workspace: flags.workspace,
        profile: flags.profile,
        executablePath,
        windowPlacement: flags.window,
        list,
        include,
        exclude,
        limit: flags.limit === undefined ? pace.perDay : limit,
        order,
        signal: this.signal,
        lang: flags.lang,
        now: () => this.now(),
        notice: (message) => this.io.stderr.write(message),
      });
      this.reply({
        data: result,
        human: `${result.completed} comments confirmed in ${result.steps} steps. Ended: ${result.endReason}.`,
      });
    } finally {
      await store.close();
    }
  },
});
