import type { Page, Request, Response } from 'playwright-core';
import { InstagramDeletePermission } from './delete-permission.ts';
import { listDeleteCapability, LIST_DELETE_REQUEST } from './list-delete.ts';
import { COMMENTS_PATH } from './network.ts';

/**
 * B1: what a list deletion's one admitted request must be. The page sends it
 * itself from the owned comments list, in the top frame, to the exact
 * generated delete path, without a query, with a bounded body.
 */
export function listDeleteRequestOk(input: {
  method: string;
  url: string;
  origin: string;
  pageUrl: string;
  ownedTopFrame: boolean;
  bodyLength: number;
}): boolean {
  let url: URL, page: URL;
  try {
    url = new URL(input.url);
    page = new URL(input.pageUrl);
  } catch {
    return false;
  }
  return (
    input.method === LIST_DELETE_REQUEST.method &&
    input.ownedTopFrame &&
    url.origin === input.origin &&
    !url.search &&
    !url.hash &&
    url.pathname === LIST_DELETE_REQUEST.path &&
    page.origin === input.origin &&
    page.pathname.replace(/\/$/u, '') === COMMENTS_PATH.replace(/\/$/u, '') &&
    input.bodyLength <= 65536
  );
}
export interface InstagramListDeleteTarget {
  page: Page;
  origin: string;
  account: string;
  attemptId: string;
  beforeRequest?(): Promise<void>;
}
/**
 * B1: the list route's single-use admission, armed only inside the
 * journal's `sending` window. Receipt reading is the post mode's own.
 * Never run in a browser yet.
 */
export class InstagramListDeletePermission extends InstagramDeletePermission {
  private capability = listDeleteCapability();
  armList(target: InstagramListDeleteTarget): void {
    if (this.target || !target.account || !target.attemptId)
      throw new Error('DELETE_PERMISSION_INVALID');
    this.capability = listDeleteCapability();
    this.capability.arm();
    this.bind({ ...target, postCode: '', commentId: '' });
  }
  override arm(): void {
    throw new Error('DELETE_PERMISSION_INVALID');
  }
  override admit(request: Request): boolean {
    const target = this.target;
    if (!target || this.consumed) return false;
    const ok = listDeleteRequestOk({
      method: request.method(),
      url: request.url(),
      origin: target.origin,
      pageUrl: target.page.url(),
      ownedTopFrame:
        request.frame().page() === target.page &&
        request.frame().parentFrame() === null,
      bodyLength: request.postData()?.length ?? 0,
    });
    if (!ok) return false;
    const path = new URL(request.url()).pathname;
    if (this.capability.admit({ method: request.method(), path }) !== 'admit')
      return false;
    this.consumed = true;
    this.request = request;
    return true;
  }
}
/**
 * The network guard takes one deletion permission; a run with both routes
 * hands it this pair. A request is admitted by at most one of them.
 */
export function eitherPermission(
  post: InstagramDeletePermission,
  list: InstagramListDeletePermission,
): Pick<InstagramDeletePermission, 'admit' | 'beforeRequest' | 'response'> {
  let admitted: InstagramDeletePermission | undefined;
  return {
    admit(request: Request) {
      if (post.admit(request)) admitted = post;
      else if (list.admit(request)) admitted = list;
      else return false;
      return true;
    },
    async beforeRequest() {
      if (!admitted) throw new Error('DELETE_PERMISSION_INVALID');
      await admitted.beforeRequest();
    },
    async response(response: Response) {
      await post.response(response);
      await list.response(response);
    },
  };
}
