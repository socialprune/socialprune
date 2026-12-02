import type { Item } from '@socialprune/core';
import { listPage } from './pages.ts';
import { LIST_DELETE_REQUEST } from '../../src/browser/instagram/list-delete.ts';

/**
 * B1 (the maintainer's decision of 2026-11-24 13:44 local): a generated model
 * of Instagram's own Your activity > Comments > Select > Delete route, as the
 * help page "Delete comments you've made on Instagram posts" names it. The
 * real controls, wording and delete receipt are unmeasured; this fake only
 * gives the list-deletion driver a page to act on and the cases that must
 * stop it. Written for the hidden browser proof after AN5; not run yet.
 */
export const LIST_DELETE_CASES = [
  'success',
  // Selecting the target also selects another row: the read-back must see 2.
  'two-selected',
  // The confirmation names two comments although one is selected.
  'confirmation-two',
  // The operation answers ok, but the row stays on the re-read day.
  'not-removed',
  // The operation removes the target and one more row.
  'extra-row-removed',
  // The page sends a second state-changing request on confirm.
  'state-change',
  'http-429',
  'Action Blocked',
] as const;
export type ListDeleteCase = (typeof LIST_DELETE_CASES)[number];
/** The generated delete operation the request guard may admit. */
export const LIST_DELETE_PATH = LIST_DELETE_REQUEST.path;

/**
 * B1 rev2 (hidden run 2857): the row checkbox was an empty div with no size,
 * so it had an empty bounding box. The driver presses only a control that is
 * exactly one and visible, and Playwright counts an empty box as not
 * visible, so every run stopped INSTAGRAM_SHAPE_CHANGED at the row select,
 * before any request. A person clicks a visible selection circle on the real
 * page; the fake now gives its checkbox that visible size.
 */
export const LIST_CHECKBOX_STYLE =
  'display:inline-block;width:20px;height:20px;border:1px solid #888;border-radius:50%;flex:none';
/**
 * FAKEFIX-1 (diagnostic run 2893): a row's checkbox took the first entry
 * whose text the row contained. The generated texts are T, "T Generated 1",
 * "T Generated 2", so every row mapped to entry 0 and the fake removed a
 * comment the driver had not selected. A row now maps only to the entry whose
 * text is exactly the row's comment line, "<username> <text>", and to no
 * entry when none or several match. The page runs this function's own source.
 */
export function checkboxIndex(
  rowText: string,
  entries: readonly { index: number; text: string }[],
  handle: string,
): string {
  const line = String(rowText).split('\n')[0];
  const found = entries.filter((entry) => line === handle + ' ' + entry.text);
  return found.length === 1 ? String(found[0]?.index) : '';
}
export const CHECKBOX_INDEX_SOURCE = checkboxIndex.toString();
const json = (value: unknown) =>
  JSON.stringify(value).replaceAll('<', '\\u003c');

/**
 * The comments list without the removed rows, with a Select mode whose row
 * checkboxes, Delete button and confirmation dialog act through one POST to
 * `LIST_DELETE_PATH`. The reading pass's own date filter stays unchanged, so
 * the driver can filter the day before and after the deletion.
 */
export function listDeletionPage(
  items: readonly Item[],
  removed: ReadonlySet<number>,
  scenario: ListDeleteCase,
  zoneHours: number,
): string {
  const remaining = items
    .map((item, index) => ({ item, index }))
    .filter(({ index }) => !removed.has(index));
  // B1 rev1: as the post-mode delete page does, the fake's own event report
  // POST is removed, because the deletion guard aborts every unknown write.
  const html = listPage(
    remaining.map(({ item }) => item),
    'success',
    zoneHours,
  ).replaceAll(
    "fetch('/events',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(window.events)}).catch(()=>{})",
    'void 0',
  );
  const entries = remaining.map(({ item, index }) => ({
    index,
    text: item.text,
  }));
  const script = `<script>(()=>{
const entries=${json(entries)},scenario=${json(scenario)},path=${json(LIST_DELETE_PATH)},handle=${json(items[0]!.account.handle ?? '')};
${CHECKBOX_INDEX_SOURCE}
const list=document.getElementById('list');
const select=[...document.querySelectorAll('main>button')].find(button=>button.textContent==='Select');
const selected=new Set();let selecting=false;
const del=document.createElement('button');del.textContent='Delete';del.disabled=true;del.hidden=true;select.after(del);
function label(){del.textContent=selected.size?'Delete ('+selected.size+')':'Delete';del.disabled=!selected.size}
function toggle(box){const on=box.getAttribute('aria-checked')!=='true';box.setAttribute('aria-checked',String(on));const index=box.dataset.generatedIndex;if(on)selected.add(index);else selected.delete(index);label()}
function decorate(){if(!selecting)return;for(const node of list.querySelectorAll(':scope>[role=button]')){if(node.querySelector('[role=checkbox]'))continue;const box=document.createElement('div');box.setAttribute('role','checkbox');box.setAttribute('aria-checked','false');box.setAttribute('aria-label','Select comment');box.style.cssText=${json(LIST_CHECKBOX_STYLE)};box.dataset.generatedIndex=checkboxIndex(node.textContent,entries,handle);box.onclick=event=>{event.preventDefault();event.stopPropagation();mutate(()=>{toggle(box);if(scenario==='two-selected'){const other=[...list.querySelectorAll('[role=checkbox]')].find(other=>other!==box&&other.getAttribute('aria-checked')!=='true');if(other)toggle(other)}})};node.prepend(box)}}
new MutationObserver(()=>{if(selecting)mutate(decorate)}).observe(list,{childList:true});
select.onclick=()=>mutate(()=>{selecting=!selecting;select.textContent=selecting?'Cancel':'Select';del.hidden=!selecting;if(!selecting){for(const box of list.querySelectorAll('[role=checkbox]'))box.remove();selected.clear();label()}decorate()});
del.onclick=()=>mutate(()=>{if(!selected.size)return;const named=scenario==='confirmation-two'?selected.size+1:selected.size;const dialog=document.createElement('div');dialog.setAttribute('role','dialog');const title=document.createElement('h2');title.textContent='Delete '+named+' comment'+(named===1?'':'s')+'?';const confirm=document.createElement('button');confirm.textContent='Delete';const cancel=document.createElement('button');cancel.textContent='Cancel';dialog.append(title,confirm,cancel);document.body.append(dialog);
cancel.onclick=()=>mutate(()=>dialog.remove());
confirm.onclick=async()=>{const response=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({indices:[...selected]})});if(scenario==='state-change')fetch('/api/v1/media/like/',{method:'POST'}).catch(()=>{});const body=await response.json().catch(()=>({}));mutate(()=>{dialog.remove();if(body.status==='ok'){const status=document.createElement('div');status.setAttribute('role','status');status.textContent='Comment deleted';document.body.append(status)}else if(scenario==='Action Blocked'){const message=document.createElement('h2');message.setAttribute('role','alert');message.textContent='Action Blocked';document.body.append(message)}else{const message=document.createElement('h2');message.textContent='Something went wrong';document.body.append(message)}})}});
})();</script>`;
  return html.replace(/<\/body><\/html>$/u, `${script}</body></html>`);
}

/**
 * The server's answer to one generated list delete request: which indices
 * leave the list and what the operation answers.
 */
export function listDeletionAnswer(
  scenario: ListDeleteCase,
  indices: readonly number[],
  itemCount: number,
): { status: number; body: { status: string }; remove: number[] } {
  if (scenario === 'http-429')
    return { status: 429, body: { status: 'fail' }, remove: [] };
  if (scenario === 'Action Blocked')
    return { status: 200, body: { status: 'fail' }, remove: [] };
  const valid = indices.filter(
    (index) => Number.isInteger(index) && index >= 0 && index < itemCount,
  );
  if (scenario === 'not-removed')
    return { status: 200, body: { status: 'ok' }, remove: [] };
  if (scenario === 'extra-row-removed') {
    const extra = valid.length ? (valid[0]! + 1) % itemCount : -1;
    return {
      status: 200,
      body: { status: 'ok' },
      remove: extra >= 0 ? [...valid, extra] : valid,
    };
  }
  return { status: 200, body: { status: 'ok' }, remove: valid };
}
