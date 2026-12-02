import { expect, test } from 'vitest';
import { CliError } from '../../cli/errors.ts';
import { InstagramDeleteStop } from './delete-driver.ts';
import { settleAfterConfirm } from './list-delete-driver.ts';

/**
 * B1 rev3 (hidden run 2868): both list success cases ended PLATFORM_CHECK
 * with no deletion. The run read the delete request's answer only after the
 * driver had re-read the day, and that re-read navigates the page, so the
 * answer's body read raced the navigation. These cases pin the order after
 * the confirming click: the answer first, the navigation second.
 */
function steps(input: {
  closed?: boolean;
  answered?: boolean;
  checkPage?: () => Promise<void>;
  reread?: () => Promise<string>;
}) {
  const calls: string[] = [];
  return {
    calls,
    steps: {
      closed: () => {
        calls.push('closed');
        return Promise.resolve(input.closed ?? true);
      },
      settle: () => {
        calls.push('settle');
        return Promise.resolve();
      },
      checkPage: () => {
        calls.push('checkPage');
        return input.checkPage?.() ?? Promise.resolve();
      },
      answered: () => {
        calls.push('answered');
        return Promise.resolve(input.answered ?? true);
      },
      reread: () => {
        calls.push('reread');
        return input.reread?.() ?? Promise.resolve('after');
      },
      readBack: (after: string | null) => {
        calls.push(`readBack:${after}`);
        return after === 'after'
          ? ('deleted' as const)
          : ('ambiguous' as const);
      },
    },
  };
}
test('Rev3 the answer is awaited before the day is re-read', async () => {
  const run = steps({});
  expect(await settleAfterConfirm(run.steps)).toBe('deleted');
  expect(run.calls).toEqual([
    'closed',
    'settle',
    'checkPage',
    'answered',
    'reread',
    'readBack:after',
  ]);
});
test('Rev3 without an accepted answer the day is not re-read and the attempt is ambiguous', async () => {
  const run = steps({ answered: false });
  expect(await settleAfterConfirm(run.steps)).toBe('ambiguous');
  expect(run.calls).not.toContain('reread');
});
test('Rev3 an open confirmation or a changed page stays ambiguous without asking for the answer or navigating', async () => {
  const open = steps({ closed: false });
  expect(await settleAfterConfirm(open.steps)).toBe('ambiguous');
  expect(open.calls).toEqual(['closed', 'settle', 'checkPage']);
  const changed = steps({
    checkPage: () => Promise.reject(new CliError('ACCOUNT_MISMATCH')),
  });
  expect(await settleAfterConfirm(changed.steps)).toBe('ambiguous');
  expect(changed.calls).not.toContain('reread');
});
test('Rev3 a platform warning after the final click still stops the run', async () => {
  const warned = steps({
    checkPage: () => Promise.reject(new InstagramDeleteStop('limit-notice')),
  });
  await expect(settleAfterConfirm(warned.steps)).rejects.toMatchObject({
    code: 'PLATFORM_CHECK',
    detail: 'limit-notice',
  });
  const reread = steps({
    reread: () => Promise.reject(new InstagramDeleteStop('limit-notice')),
  });
  await expect(settleAfterConfirm(reread.steps)).rejects.toMatchObject({
    code: 'PLATFORM_CHECK',
  });
  const failed = steps({
    reread: () => Promise.reject(new Error('generated navigation failure')),
  });
  expect(await settleAfterConfirm(failed.steps)).toBe('ambiguous');
  expect(failed.calls.at(-1)).toBe('readBack:null');
});
