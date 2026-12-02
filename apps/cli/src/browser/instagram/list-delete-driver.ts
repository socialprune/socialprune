import type { Locator, Page } from 'playwright-core';
import { CliError } from '../../cli/errors.ts';
import type { InstagramListDeleteRow } from './delete-plan.ts';
import {
  checkInstagramDeletePage,
  InstagramDeleteStop,
} from './delete-driver.ts';
import { filterList, filterReadBack, navigateList } from './driver.ts';
import type { ContextDependencies } from './driver.ts';
import {
  confirmationCount,
  listDeleteReadBack,
  listTargetRow,
  selectionAllowsDelete,
} from './list-delete.ts';
import type { ListDeleteControl, ListDeleteManual } from './list-delete.ts';
import { readRows, rows } from './selectors.ts';
import type { RowReadCounts } from './selectors.ts';

/**
 * B1 (the maintainer's decision of 2026-11-24 13:44 local): the list-mode
 * deletion driver. It reads the page and presses only the closed controls of
 * `LIST_DELETE_CONTROLS`; every decision comes from `list-delete.ts`.
 *
 * Hidden run 2857 (2026-12-01) reached its row select on the generated fake
 * route and stopped there; nothing after that point has run in a browser.
 * The deletion runner calls it for list rows. Instagram's real Select controls, checkbox markup,
 * confirmation wording and receipt are unmeasured.
 */
export class ListDeleteManualResult extends Error {
  readonly cause: Extract<ListDeleteManual, 'no-row' | 'several-rows'>;
  constructor(cause: ListDeleteManualResult['cause']) {
    super(`List deletion stays manual: ${cause}`);
    this.cause = cause;
  }
}
interface FilteredRead {
  rows: { username: string; text: string; index: number }[];
  readbackMatched: boolean;
}
/** The reading pass's own navigation and read-back filter for the comment. */
async function filteredDay(
  page: Page,
  row: InstagramListDeleteRow,
  handle: string,
  deps: ContextDependencies,
  guard: () => void,
  opened: () => Promise<void>,
): Promise<FilteredRead> {
  const counts: RowReadCounts = { emptySkipped: 0, otherName: 0 };
  // Every list load counts as an Instagram page open, as the post mode's do.
  await opened();
  await navigateList(page, handle, deps, guard, counts);
  const filter = {
    applied: false,
    readbackObserved: false,
    startMatches: false,
    endMatches: false,
  };
  await filterList(page, row.item.createdAt, guard, {
    readback(value) {
      Object.assign(filter, value);
    },
    async beforeApply() {},
    applied() {
      filter.applied = true;
    },
  });
  await deps.sleep(deps.pace.scrollMs);
  guard();
  await checkInstagramDeletePage(page, handle);
  return {
    rows: await readRows(page, counts, handle),
    readbackMatched: filterReadBack(filter),
  };
}
/** A closed control, exactly one and visible, else the shape changed. */
async function control(
  page: Page,
  name: ListDeleteControl,
  index?: number,
): Promise<Locator> {
  const dialog = page.getByRole('dialog');
  const locator =
    name === 'select'
      ? page
          .locator('main')
          .getByRole('button', { name: 'Select', exact: true })
      : name === 'row-select'
        ? rows(page)
            .nth(index ?? -1)
            .getByRole('checkbox')
        : name === 'delete'
          ? page
              .locator('main')
              .getByRole('button', { name: /^Delete(?: \(\d+\))?$/u })
          : name === 'confirm-delete'
            ? dialog.getByRole('button', { name: 'Delete', exact: true })
            : dialog.getByRole('button', { name: 'Cancel', exact: true });
  if (
    (name === 'row-select' && (index === undefined || index < 0)) ||
    (await locator.count()) !== 1 ||
    !(await locator.isVisible())
  )
    throw new CliError('INSTAGRAM_SHAPE_CHANGED');
  return locator;
}
async function press(
  page: Page,
  name: ListDeleteControl,
  handle: string,
  guard: () => void,
  index?: number,
): Promise<void> {
  guard();
  await checkInstagramDeletePage(page, handle);
  const locator = await control(page, name, index);
  guard();
  await locator.click({ timeout: 5000 });
}
/** B1.2: rows the page reports as selected, by the checkbox state only. */
async function selectedRows(page: Page): Promise<number[]> {
  const all = rows(page),
    selected: number[] = [];
  const count = await all.count();
  for (let index = 0; index < count; index++)
    if (
      (await all.nth(index).getByRole('checkbox', { checked: true }).count()) >
      0
    )
      selected.push(index);
  return selected;
}
/**
 * One list deletion of one planned comment. `beforeFinal` commits the
 * journal's `sending` record and arms the single-use request capability; it
 * runs only after every check passed and right before the confirming click.
 * Returns the read-back settlement; a manual cause throws before any state
 * could change, and a failed selection or confirmation cancels and stops.
 */
export async function deleteFromList(
  page: Page,
  row: InstagramListDeleteRow,
  handle: string,
  deps: ContextDependencies,
  guard: () => void,
  beforeFinal: () => Promise<void>,
  opened: () => Promise<void> = () => Promise.resolve(),
  /** Rev3: whether the one admitted request got an accepted answer. */
  answered: () => Promise<boolean> = () => Promise.resolve(false),
): Promise<'deleted' | 'ambiguous'> {
  if (row.context.confirmedBy !== 'list')
    throw new CliError('INSTAGRAM_SHAPE_CHANGED');
  const before = await filteredDay(page, row, handle, deps, guard, opened);
  if (!before.readbackMatched) throw new CliError('INSTAGRAM_SHAPE_CHANGED');
  const target = listTargetRow(before.rows, row.item, handle);
  if (target.kind === 'manual') throw new ListDeleteManualResult(target.cause);
  const index = before.rows[target.index]!.index;
  await press(page, 'select', handle, guard);
  await press(page, 'row-select', handle, guard, index);
  const selected = await selectedRows(page);
  await press(page, 'delete', handle, guard);
  const dialog = page.getByRole('dialog');
  const named =
    (await dialog.count()) === 1
      ? confirmationCount(await dialog.innerText())
      : null;
  if (
    selected.length !== 1 ||
    selected[0] !== index ||
    !selectionAllowsDelete({
      selected: selected.length,
      confirmationNames: named,
    })
  ) {
    if ((await dialog.count()) === 1)
      await press(page, 'cancel', handle, guard);
    throw new CliError('INSTAGRAM_SHAPE_CHANGED');
  }
  await beforeFinal();
  await press(page, 'confirm-delete', handle, guard);
  return settleAfterConfirm({
    // Rev2: the page closes its confirmation once it has the answer.
    closed: () =>
      dialog
        .first()
        .waitFor({ state: 'detached', timeout: deps.responseMs })
        .then(
          () => true,
          () => false,
        ),
    settle: () => deps.sleep(deps.pace.scrollMs),
    checkPage: () => checkInstagramDeletePage(page, handle),
    answered,
    reread: () => filteredDay(page, row, handle, deps, guard, opened),
    readBack: (after) =>
      listDeleteReadBack({
        before: before.rows,
        after: after?.rows ?? null,
        readbackMatched: Boolean(after?.readbackMatched),
        item: row.item,
        handle,
      }),
  });
}
/**
 * B1 rev3 (hidden run 2868): the order of everything after the confirming
 * click. The run read the delete request's answer only after the driver had
 * re-read the day, and that re-read navigates the page; the answer's body
 * read then raced the navigation, so the success path ended PLATFORM_CHECK
 * with no deletion while every refusal path stopped anyway. The answer is now
 * awaited before any navigation, as the post mode does, and without an
 * accepted answer the day is not re-read and the attempt stays ambiguous.
 */
export async function settleAfterConfirm<Read>(steps: {
  closed(): Promise<boolean>;
  settle(): Promise<void>;
  checkPage(): Promise<void>;
  answered(): Promise<boolean>;
  reread(): Promise<Read>;
  readBack(after: Read | null): 'deleted' | 'ambiguous';
}): Promise<'deleted' | 'ambiguous'> {
  const closed = await steps.closed();
  // A notice after the final click keeps the effect ambiguous for the caller.
  await steps.settle();
  try {
    await steps.checkPage();
  } catch (error) {
    if (error instanceof InstagramDeleteStop) throw error;
    return 'ambiguous';
  }
  if (!closed) return 'ambiguous';
  if (!(await steps.answered())) return 'ambiguous';
  let after: Read | null = null;
  try {
    after = await steps.reread();
  } catch (error) {
    if (error instanceof InstagramDeleteStop) throw error;
    after = null;
  }
  return steps.readBack(after);
}
