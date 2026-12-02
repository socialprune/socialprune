import { expect, test, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import type { BrowserContext, Page, Route } from 'playwright-core';
import {
  COMMENTS_PATH,
  guardInstagramNetwork,
  listModeRequest,
  mutation,
} from './network.ts';
import { InstagramDeletePermission } from './delete-permission.ts';
import { LIST_DELETE_REQUEST } from './list-delete.ts';
import { instagramFixture } from '../../../e2e/fake-instagram/fixture.ts';
import {
  CHECKBOX_INDEX_SOURCE,
  checkboxIndex,
  listDeletionPage,
} from '../../../e2e/fake-instagram/list-delete-page.ts';

/**
 * B1 rev1 (hidden run 2856 on 2026-12-01): all nine list-deletion cases ended
 * UNEXPECTED_ACTION before any list request. In deletion mode the network
 * guard aborts every write that is not a known read or a post-mode delete,
 * and the comments list sends its own bloks read (and the generated page its
 * event report) as POSTs. These tests pin the request forms the list mode
 * lets through and the fake page's writes.
 */
const origin = 'http://127.0.0.1:4875';
const listPage = origin + COMMENTS_PATH;
const base = {
  method: 'POST',
  pathname: '/async/wbloks/fetch/',
  operation: 'CommentsQuery',
  pageUrl: listPage,
  origin,
};
test('B1 rev1 the comments list bloks read and the list delete pass only from the comments list page', () => {
  expect(listModeRequest(base)).toBe('read');
  expect(listModeRequest({ ...base, pageUrl: listPage + '/' })).toBe('read');
  expect(
    listModeRequest({
      ...base,
      pathname: LIST_DELETE_REQUEST.path,
      operation: null,
    }),
  ).toBe('delete');
  for (const change of [
    { operation: 'CommentsMutation' },
    { operation: null },
    { operation: 'GeneratedQueryMutation' },
    { method: 'GET' },
    { pageUrl: origin + '/p/GeneratedCode/' },
    { pageUrl: 'http://127.0.0.1:4999' + COMMENTS_PATH },
    { pageUrl: 'not a url' },
    { pathname: '/api/v1/media/like/', operation: null },
    { pathname: '/events', operation: null },
    { pathname: '/api/v1/web/comments/1/delete/2/', operation: null },
  ])
    expect(listModeRequest({ ...base, ...change })).toBeNull();
  // The delete form still counts as a state change, so it passes the guard
  // only when the armed single-use capability admits it.
  expect(mutation('POST', origin + LIST_DELETE_REQUEST.path)).toBe(true);
  expect(
    mutation('POST', origin + '/async/wbloks/fetch/', 'CommentsQuery'),
  ).toBe(false);
});
test.each([
  [
    'the comments list read',
    COMMENTS_PATH,
    '/async/wbloks/fetch/',
    'CommentsQuery',
    'continue',
  ],
  [
    'a read from a post page',
    '/p/GeneratedCode/',
    '/async/wbloks/fetch/',
    'CommentsQuery',
    'abort',
  ],
  [
    'an unarmed list delete',
    COMMENTS_PATH,
    LIST_DELETE_REQUEST.path,
    null,
    'abort',
  ],
  [
    'a like from the comments list',
    COMMENTS_PATH,
    '/api/v1/media/like/',
    null,
    'abort',
  ],
] as const)(
  'B1 rev1 the deletion-mode guard: %s',
  async (_name, pagePath, path, operation, expected) => {
    let routeHandler!: (route: Route) => Promise<void>;
    const context = Object.assign(new EventEmitter(), {
      route: (_: string, handler: typeof routeHandler) => {
        routeHandler = handler;
        return Promise.resolve();
      },
      routeWebSocket: () => Promise.resolve(),
    });
    const page = {
      url: () => 'https://www.instagram.com' + pagePath,
    } as unknown as Page;
    const network = await guardInstagramNetwork(
      context as unknown as BrowserContext,
      'http://127.0.0.1:4582',
      () => Promise.resolve(),
      { platform: () => true, image: () => false },
      undefined,
      undefined,
      () => Promise.resolve(true),
      new InstagramDeletePermission(),
      true,
    );
    const abort = vi.fn().mockResolvedValue(undefined),
      proceed = vi.fn().mockResolvedValue(undefined);
    try {
      await routeHandler({
        request: () => ({
          url: () => `https://www.instagram.com${path}`,
          method: () => 'POST',
          headers: () => (operation ? { 'x-fb-friendly-name': operation } : {}),
          postData: () => '',
          frame: () => ({ page: () => page, parentFrame: () => null }),
          resourceType: () => 'fetch',
          isNavigationRequest: () => false,
        }),
        abort,
        continue: proceed,
      } as unknown as Route);
      if (expected === 'continue') {
        expect(proceed).toHaveBeenCalledOnce();
        expect(abort).not.toHaveBeenCalled();
        expect(() => network.check()).not.toThrow();
      } else {
        expect(abort).toHaveBeenCalledOnce();
        expect(proceed).not.toHaveBeenCalled();
        expect(() => network.check()).toThrow();
      }
    } finally {
      network.dispose();
    }
  },
);
test('FAKEFIX-1 every generated row checkbox maps to its own entry and to a distinct one', async () => {
  const { items } = await instagramFixture(4);
  const handle = items[0]!.account.handle!;
  const html = listDeletionPage(items, new Set(), 'success', 0);
  // The page runs exactly this source and uses it for every checkbox.
  expect(html).toContain(CHECKBOX_INDEX_SOURCE);
  expect(html).toContain(
    'box.dataset.generatedIndex=checkboxIndex(node.textContent,entries,handle)',
  );
  expect(html).not.toContain('node.textContent.includes(entry.text)');
  expect(CHECKBOX_INDEX_SOURCE).toMatch(/^function checkboxIndex\(/u);
  const entries = items.map((item, index) => ({ index, text: item.text }));
  // The generated texts are prefixes of each other, the case that failed.
  expect(entries.slice(1).every((e) => e.text.includes(entries[0]!.text))).toBe(
    true,
  );
  // A row as the fake renders it: "<username> <text>\n<age>".
  const mapped = items.map((item) =>
    checkboxIndex(`${handle} ${item.text}\n1w`, entries, handle),
  );
  expect(mapped).toEqual(items.map((_, index) => String(index)));
  expect(new Set(mapped).size).toBe(items.length);
  // After a removal the remaining rows keep their original indices.
  const remaining = entries.filter((entry) => entry.index !== 0);
  expect(
    remaining.map((entry) =>
      checkboxIndex(`${handle} ${entry.text}\n2d`, remaining, handle),
    ),
  ).toEqual(remaining.map((entry) => String(entry.index)));
  // No match and an ambiguous match map to no entry.
  expect(checkboxIndex(`${handle} Generated other\n1w`, entries, handle)).toBe(
    '',
  );
  expect(
    checkboxIndex(
      `${handle} ${entries[0]!.text}\n1w`,
      [...entries, { index: 9, text: entries[0]!.text }],
      handle,
    ),
  ).toBe('');
});
test('B1 rev2 the generated row checkbox has a visible size, so the driver can press it', async () => {
  const { items } = await instagramFixture(3);
  const html = listDeletionPage(items, new Set(), 'success', 0);
  // The one statement that creates the checkbox, up to where it is inserted.
  const created =
    /const box=document\.createElement\('div'\);([^]*?)node\.prepend\(box\)/u.exec(
      html,
    )?.[1];
  expect(created).toBeDefined();
  expect(created).toContain("box.setAttribute('role','checkbox')");
  // An empty div with no size has an empty bounding box, which Playwright
  // treats as not visible; the driver's control() then refuses the row
  // select with INSTAGRAM_SHAPE_CHANGED, as in hidden run 2857.
  const style = /box\.style\.cssText=("[^"]*")/u.exec(created!)?.[1];
  expect(style, 'the checkbox sets no size').toBeDefined();
  const css = JSON.parse(style!) as string;
  for (const [property, pattern] of [
    ['width', /(?:^|;)width:([1-9]\d*)px/u],
    ['height', /(?:^|;)height:([1-9]\d*)px/u],
  ] as const)
    expect(css, property).toMatch(pattern);
  expect(css).toMatch(/display:inline-block/u);
  expect(css).not.toMatch(/visibility:hidden|display:none|opacity:0(?![.\d])/u);
});
test('B1 rev1 every write the generated list deletion page sends unprompted is one the list mode lets through', async () => {
  const { items } = await instagramFixture(3);
  const html = listDeletionPage(items, new Set(), 'success', 0);
  const writes = [
    ...html.matchAll(
      /fetch\('([^']+)',\{method:'POST'(?:,headers:\{'x-fb-friendly-name':'([A-Za-z]+)'\})?/gu,
    ),
  ].map((match) => ({ path: match[1]!, operation: match[2] ?? null }));
  // The page's own event report is gone, as on the post-mode delete page.
  expect(writes.map((write) => write.path)).not.toContain('/events');
  expect(html).not.toContain("fetch('/events'");
  expect(writes.length).toBeGreaterThan(0);
  // The like write runs only in the state-change case, which must stop the
  // run: the guard aborts it as a state change and the list mode refuses it.
  expect(html).toContain(
    "if(scenario==='state-change')fetch('/api/v1/media/like/'",
  );
  expect(mutation('POST', origin + '/api/v1/media/like/')).toBe(true);
  for (const write of writes.filter(
    (write) => write.path !== '/api/v1/media/like/',
  ))
    expect(
      listModeRequest({
        method: 'POST',
        pathname: write.path,
        operation: write.operation,
        pageUrl: listPage,
        origin,
      }),
      write.path,
    ).toBe('read');
  // The scripted delete request uses the modelled list path.
  expect(html).toContain(JSON.stringify(LIST_DELETE_REQUEST.path));
});
