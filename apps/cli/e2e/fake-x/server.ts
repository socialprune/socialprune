import { createServer } from 'node:http';
import type { Socket } from 'node:net';
import { FIXTURE } from './fixture.ts';
import { TEST_PORTS, TEST_ORIGINS } from '../../playwright.ports.config.ts';

export type Variant =
  | 'success'
  | 'not-found'
  | 'login'
  | 'challenge'
  | 'lock'
  | 'limit'
  | 'unknown'
  | 'errors'
  | '500'
  | '429'
  | 'side-429'
  | 'unconfirmed'
  | 'after-click-limit'
  | 'repost-original-time'
  | 'ambiguous'
  | 'shape'
  | 'wrong-id'
  | 'external'
  | 'mutation'
  // X-OHNEKLICK-1: the answer and the page confirm, but the post stays.
  | 'still-present'
  // X-UMBAU-1 REV2: the page's delete request names another status ID.
  | 'wrong-target'
  // REV2: a deleted parent's tombstone above the live post.
  | 'tombstone'
  // REV3: an undo on the repost page that names the repost ID itself.
  | 'repost-id-source'
  // X-SETTLE-1: the thread is still being rebuilt for about 1 s.
  | 'rebuild-twice'
  | 'rebuild-remount'
  // X-STEPS-1: the menu and the confirm dialog are rendered about 800 ms
  // after the click before them, as real X renders them; or the dialog never
  // appears after the menu click.
  | 'late-steps'
  | 'no-dialog'
  // X-API-1: the page sends its deletion to a second host (api origin) as
  // POST /graphql/<id>/deleteTweetMutation with an unmeasured body key; or
  // that request names another post.
  | 'api-host'
  | 'api-wrong-target'
  // REV1: the repost undo sent to the API host as unrepostMutation.
  | 'api-unrepost'
  // X-CONFIRM-1: the answer names the post (data.delete_tweet.tweet_results
  // .rest_id, an undo the original) and the page shows no toast.
  | 'answer-only'
  // X-UNDO-1: the repost undo posted to the API host as
  // retweetButtonUnretweetMutation {tweetId: <original>}, as in run 41048470.
  | 'api-unretweet'
  // X-NAV-1: after the click the page moves to another status (the parent
  // conversation) before X's answer arrives; the answer names the post.
  | 'nav-after'
  // X-REPOST-1 REV1: a repost page whose video is credited to another account.
  | 'video-credit'
  // X-NEIGHBOUR-1: a reply page with the parent first and the own reply
  // after 800 ms, or never.
  | 'parent-first'
  | 'never-focal'
  // X-QUOTE-1: the reposted post quotes another post (nested article).
  | 'quoted-original'
  // X-VERIFY-1: the status page posts a deletion on load.
  | 'page-delete';
export async function fakeX(port = TEST_PORTS.x) {
  // X-API-1: the same server under a second host name, as api.x.com.
  const apiOrigin = `http://localhost:${port}`;
  const variants = new Map<string, Variant>();
  const scripts = new Map<string, string>();
  const rateHeaders = new Map<string, Record<string, string>>();
  const gone = new Set<string>();
  // X-OHNEKLICK-1: an undone repost keeps its original with the repost off
  // (opt-in, so the existing cases keep their not-found page), and a
  // deletion may take another post with it.
  const undone = new Set<string>();
  const linked = new Map<string, string>();
  let keepOriginalOnUndo = false;
  const requests: {
    method: string;
    path: string;
    id: string | null;
    /** REV3: the status ID the deletion body named, as sent. */
    target?: string;
    /** X-API-1: the Host header, so a case can tell the API host apart. */
    host?: string;
    at: number;
  }[] = [];
  const sockets = new Set<Socket>();
  let german = false;
  let accessibleOnly = false;
  let handle: string = FIXTURE.account.handle;
  let navDelay = 0,
    articleCount = 1,
    navMissing = false;
  const names = () =>
    german
      ? {
          more: 'Mehr',
          delete: 'Löschen',
          repost: 'Repostet',
          undo: 'Repost rückgängig machen',
          deleted: 'Dein Post wurde gelöscht',
          undone: 'Dein Repost wurde rückgängig gemacht',
        }
      : {
          more: 'More',
          delete: 'Delete',
          repost: 'Reposted',
          undo: 'Undo repost',
          deleted: 'Your post was deleted',
          undone: 'Your repost was undone',
        };
  // X-UMBAU-1: X's markup measured on 2026-12-03: no data-testid, no <time>,
  // articles without testid, controls named by aria-label. Shapes not yet
  // measured (profile link, menu, dialog, toast, gone page) are this fake's
  // model and must be confirmed by X-READ-2.
  let newMarkup = false;
  const attr = (value: string) =>
    accessibleOnly || newMarkup ? '' : `data-testid="${value}"`;
  const server = createServer((request, response) => {
    const path = request.url ?? '';
    const id = /\/status\/(\d+)$/.exec(path)?.[1] ?? null;
    requests.push({
      method: request.method ?? '',
      path,
      id,
      host: request.headers.host ?? '',
      at: Date.now(),
    });
    // X-API-1: the API host answers cross-origin like api.x.com does.
    response.setHeader('Access-Control-Allow-Origin', '*');
    if (request.method === 'OPTIONS') {
      response.setHeader('Access-Control-Allow-Methods', 'POST');
      response.setHeader('Access-Control-Allow-Headers', 'content-type');
      response.writeHead(204);
      response.end();
      return;
    }
    if (path === '/i/api/generated-limit') {
      response.writeHead(429);
      response.end();
      return;
    }
    if (scripts.has(path)) {
      response.setHeader('Content-Type', 'text/javascript');
      response.end(scripts.get(path));
      return;
    }
    if (
      request.method === 'POST' &&
      (path.startsWith('/graphql/') || path.startsWith('/i/api/graphql/'))
    ) {
      let bytes = '';
      request.on('data', (part: Buffer) => {
        bytes += part.toString();
      });
      request.on('end', () => {
        // X-UMBAU-1 REV2: the body as X's web client sends it, with the
        // status ID in variables.tweet_id or variables.source_tweet_id.
        // X-API-1: the API host's body names the post as tweetId or
        // sourceTweetId (the fake's model; X's key is unmeasured).
        const sent = JSON.parse(bytes) as {
          variables?: {
            tweet_id?: string;
            source_tweet_id?: string;
            tweetId?: string;
            sourceTweetId?: string;
          };
        };
        const source =
          sent.variables?.source_tweet_id ?? sent.variables?.sourceTweetId;
        const raw =
          sent.variables?.tweet_id ?? sent.variables?.tweetId ?? source ?? '';
        // X-UNDO-1: an undo is known by its path too, since
        // retweetButtonUnretweetMutation names the original as tweetId.
        const undo = /\/(?:deleteretweet|[a-z]*unretweet)(?:mutation)?$/i.test(
          path,
        );
        // REV3: on new markup an undo names the original, 7<repost id>.
        const value = {
          id:
            newMarkup && (source || undo) && /^7\d+$/.test(raw)
              ? raw.slice(1)
              : raw,
        };
        requests[requests.length - 1]!.id = value.id;
        requests[requests.length - 1]!.target = raw;
        const variant = variants.get(value.id) ?? 'success';
        for (const [name, header] of Object.entries(
          rateHeaders.get(value.id) ?? {},
        ))
          response.setHeader(name, header);
        if (variant === 'ambiguous') return;
        response.setHeader('Content-Type', 'application/json');
        if (variant === '500' || variant === '429') {
          response.writeHead(variant === '429' ? 429 : 500);
          response.end(JSON.stringify({ error: 'generated failure' }));
          return;
        }
        if (variant === 'errors') {
          response.end(
            JSON.stringify({
              data: null,
              errors: [{ message: 'generated failure' }],
            }),
          );
          return;
        }
        if (undo && keepOriginalOnUndo && variant !== 'unconfirmed')
          undone.add(value.id);
        else if (variant !== 'unconfirmed' && variant !== 'still-present')
          gone.add(value.id);
        const other = linked.get(value.id);
        if (other && variant !== 'unconfirmed') gone.add(other);
        // X-CONFIRM-1: the former answers keep their keys but do not name
        // the post as an exact string, so their cases keep the toast path;
        // 'answer-only' answers in the shape X used in run b11c2c4e.
        // REV1: after-click-limit answers in the real shape too, so its
        // marker is met on the answer path that real X takes.
        // X-NAV-1: nav-after answers in the real shape 500 ms late, after
        // its page has moved to another status (300 ms after the click).
        const end = (payload: string) =>
          variant === 'nav-after'
            ? setTimeout(() => response.end(payload), 500)
            : response.end(payload);
        end(
          JSON.stringify(
            variant === 'answer-only' ||
              variant === 'after-click-limit' ||
              variant === 'nav-after'
              ? undo
                ? {
                    data: {
                      unretweet: {
                        source_tweet_results: { result: { rest_id: raw } },
                      },
                    },
                  }
                : {
                    data: {
                      delete_tweet: {
                        tweet_results: {
                          id: 'VHdlZXQ6generated',
                          rest_id: raw,
                        },
                      },
                    },
                  }
              : variant === 'shape'
                ? { data: { unexpected: { id: `generated:${value.id}` } } }
                : { data: { delete_result: { id: `generated:${value.id}` } } },
          ),
        );
      });
      return;
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    const nav = newMarkup
      ? `<header><nav><a href="/home">Home</a><a href="/explore">Explore</a><a href="/${handle}" aria-label="${german ? 'Profil' : 'Profile'}">${german ? 'Profil' : 'Profile'}</a></nav></header>`
      : `<button data-testid="SideNav_AccountSwitcher_Button">Generated account @${handle}</button>`;
    const account = navMissing
      ? ''
      : navDelay
        ? `<div id="nav"></div><script>setTimeout(()=>document.getElementById('nav').innerHTML=${JSON.stringify(nav)},${navDelay})</script>`
        : nav;
    const variant = id ? (variants.get(id) ?? 'success') : 'success';
    const pageId =
      variant === 'wrong-id' || variant === 'repost-original-time'
        ? '9999'
        : id;
    if (['login', 'challenge', 'lock', 'limit', 'unknown'].includes(variant)) {
      const decoys = newMarkup
        ? {
            login: '<a href="/login">Log in to X</a>',
            challenge: '<p>Confirm you are human</p>',
            lock: '<p>Your account is locked</p>',
            limit: '<p>Rate limit exceeded</p>',
            unknown: '<p>Generated unrelated page</p>',
          }
        : {
            login: '<button data-testid="loginButton">Log in to X</button>',
            challenge: '<p data-testid="challenge">Confirm you are human</p>',
            lock: '<p data-testid="lockedAccount">Your account is locked</p>',
            limit: '<p data-testid="rateLimit">Rate limit exceeded</p>',
            unknown: '<p>Generated unrelated page</p>',
          };
      response.end(
        `<!doctype html>${account}${decoys[variant as keyof typeof decoys]}`,
      );
      return;
    }
    if (id && newMarkup && (variant === 'not-found' || gone.has(id))) {
      // REV3 (X-READ-2 fact 6): no article; the page-not-found text appears
      // only after a while (on X 22 to 47 s; here 400 ms).
      const text = german
        ? 'Hmm... Diese Seite gibt es nicht. Probiere es mit einer anderen Suche.'
        : 'Hmm...this page doesn’t exist. Try searching for something else.';
      response.end(
        `<!doctype html>${account}<main><div id="nf"></div></main><script>setTimeout(()=>{document.getElementById('nf').innerHTML='<h1>${german ? 'Seite nicht gefunden' : 'Page not found'}</h1><span>'+${JSON.stringify(text)}+'</span>'},400)</script>`,
      );
      return;
    }
    if (id && (variant === 'not-found' || gone.has(id))) {
      response.end(
        `<!doctype html>${account}<main><p ${newMarkup ? '' : 'data-testid="error-detail"'}>${german ? 'Dieser Post existiert nicht.' : "This Post doesn't exist."}</p></main>`,
      );
      return;
    }
    if (!id) {
      response.end(`<!doctype html>${account}<main>Generated home</main>`);
      return;
    }
    const name = names();
    const repost = FIXTURE.rows.find((row) => row.id === id)?.kind === 'repost';
    const repostOff = german ? 'Reposten' : 'Repost';
    const buttons = newMarkup
      ? repost
        ? `<button aria-label="12 ${german ? 'Reposts' : 'reposts'}. ${undone.has(id) ? repostOff : name.repost}" aria-pressed="${undone.has(id) ? 'false' : 'true'}" id="repost"><span>12</span></button>`
        : `<button aria-label="${name.more}" id="more"><svg></svg></button><button aria-label="3 ${german ? 'Reposts' : 'reposts'}. ${repostOff}" aria-pressed="false"><span>3</span></button>`
      : repost
        ? undone.has(id)
          ? `<button ${attr('retweet')} id="repost">Repost</button>`
          : `<button ${attr('unretweet')} id="repost">${name.repost}</button>`
        : `<button ${attr('caret')} id="more">${name.more}</button>`;
    const other = Array.from({ length: articleCount - 1 }, (_, index) =>
      newMarkup
        ? `<article><a href="/other/status/${2000 + index}">Dec 1</a><div>Generated other post</div><button aria-label="${name.more}" onclick="window.decoyClicked=true"></button><button aria-label="${name.repost}" onclick="window.decoyClicked=true"></button></article>`
        : `<article data-testid="tweet"><a href="/other/status/${2000 + index}"><time>2020</time></a><p data-testid="tweetText">Generated other post</p><button data-testid="caret" onclick="window.decoyClicked=true">${name.more}</button><button data-testid="unretweet" onclick="window.decoyClicked=true">${name.repost}</button></article>`,
    ).join('');
    // REV3 (X-READ-2 fact 5): a repost's own page: an outer article with the
    // "reposted" context and a nested inner article of the original post;
    // no article links the repost ID. The original is 7<repost id>.
    const original = `7${id}`;
    const repostPage = newMarkup && repost;
    // X-API-1: the deletion goes to the second host in the new forms.
    const apiForm =
      variant === 'api-host' ||
      variant === 'api-wrong-target' ||
      variant === 'api-unrepost' ||
      variant === 'api-unretweet';
    const apiName =
      variant === 'api-unrepost'
        ? 'unrepostMutation'
        : variant === 'api-unretweet'
          ? 'retweetButtonUnretweetMutation'
          : repost
            ? 'deleteRetweetMutation'
            : 'deleteTweetMutation';
    const focal = repostPage
      ? `<main><article><a href="/${handle}">${german ? 'Du hast repostet' : 'You reposted'}</a><article><a href="/generated_other">Generated other</a><a href="/generated_other/status/${original}">Dec 1</a><a href="/generated_other/status/${original}/analytics">Views</a>${
          // X-REPOST-1 REV1 (X-READ-10): the post's video is credited to
          // another account, whose own status it links.
          variant === 'video-credit'
            ? `<video playsinline poster="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="></video><a href="/generated_credit/status/8${id}">${german ? 'Aus' : 'From'} Generated credit</a>`
            : ''
        }<a href="/hashtag/generated">#generated</a><div>Generated original post</div>${
          // X-QUOTE-1 (X-READ-12): the original quotes another post,
          // rendered as a nested article without controls.
          variant === 'quoted-original'
            ? `<article><a href="/generated_quoted">Generated quoted</a><a href="/generated_quoted/status/6${id}">Nov 1</a><a href="/generated_quoted/status/6${id}/analytics">Views</a><div>Generated quoted post</div></article>`
            : ''
        }<button aria-label="${name.more}"><svg></svg></button><div aria-label="${german ? 'Reposten' : 'Repost'}"></div>${buttons}</article></article></main>`
      : newMarkup
        ? `<main>${variant === 'tombstone' ? `<div><span>${german ? 'Dieser Post wurde vom Autor gelöscht.' : 'This Post was deleted by the Post author.'}</span></div>` : ''}${
            // X-SETTLE-1: X rebuilding the thread for about 1 s: the reply
            // shown twice, or (REV1) re-mounted: shown twice at first, both
            // removed at 300 ms, the reply itself added again at 1 s.
            variant === 'rebuild-twice' || variant === 'rebuild-remount'
              ? `<article id="rebuild"><a href="/${handle}/status/${pageId}">Jan 1, 2020</a><div>Generated post ${id}</div></article>`
              : ''
          }${
            // X-NEIGHBOUR-1 (X-READ-11): a reply's page shows the parent
            // post by another author first; the own reply follows later, or
            // never.
            variant === 'parent-first' || variant === 'never-focal'
              ? `<article><a href="/generated_other">Generated other</a><a href="/generated_other/status/9${id}">Dec 1</a><a href="/generated_other/status/9${id}/analytics">Views</a><div>Generated parent post</div></article>`
              : ''
          }<div id="later"><article id="focalpost"><a href="/${handle}">Generated account</a><a href="/${handle}/status/${pageId}">Jan 1, 2020</a><a href="/${handle}/status/${pageId}/analytics">Views</a><div>Generated post ${id}</div>${buttons}</article></div></main>${
            variant === 'rebuild-twice'
              ? "<script>setTimeout(()=>document.getElementById('rebuild').remove(),1000)</script>"
              : variant === 'rebuild-remount'
                ? "<script>const focalpost=document.getElementById('focalpost');setTimeout(()=>{document.getElementById('rebuild').remove();focalpost.remove()},300);setTimeout(()=>document.getElementById('later').appendChild(focalpost),1000)</script>"
                : variant === 'parent-first'
                  ? "<script>const focalpost=document.getElementById('focalpost');focalpost.remove();setTimeout(()=>document.getElementById('later').appendChild(focalpost),800)</script>"
                  : variant === 'never-focal'
                    ? "<script>document.getElementById('focalpost').remove()</script>"
                    : ''
          }`
        : `<article data-testid="tweet"><a href="/${handle}/status/${pageId}"><time>2020-01-01</time></a><p data-testid="tweetText">Generated post ${id}</p>${buttons}</article>`;
    const menu = newMarkup
      ? `<div role="menu" id="menu" hidden><div role="menuitem" tabindex="0" id="delete">${repost ? name.undo : name.delete}</div></div>`
      : `<div id="menu" hidden><button role="menuitem" ${attr(repost ? 'unretweetConfirm' : 'delete')} id="delete">${repost ? name.undo : name.delete}</button></div>`;
    const toast = newMarkup
      ? '<div role="status" hidden id="toast"></div>'
      : '<div data-testid="toast" hidden id="toast"></div>';
    response.end(`<!doctype html><html><body>${account}${other}${focal}${menu}<div role="dialog" id="dialog" hidden><button ${attr('confirmationSheetConfirm')} id="confirm">${name.delete}</button></div>${toast}<script>
    const menu=document.getElementById('menu'), dialog=document.getElementById('dialog'), toast=document.getElementById('toast');
    async function send(){ ${variant === 'nav-after' ? `setTimeout(()=>history.pushState({},'','/generated_other/status/9${id}'),300);` : ''}const r=await fetch('${apiForm ? `${apiOrigin}/graphql/generated/${apiName}` : `/i/api/graphql/generated/${repost ? 'DeleteRetweet' : 'DeleteTweet'}`}',{method:'POST',headers:{'Content-Type':'${apiForm ? 'text/plain' : 'application/json'}'},body:JSON.stringify({variables:{${apiForm ? (repost && variant !== 'api-unretweet' ? 'sourceTweetId' : 'tweetId') : repost ? 'source_tweet_id' : 'tweet_id'}:'${variant === 'wrong-target' || variant === 'api-wrong-target' ? '9999' : repostPage && variant !== 'repost-id-source' ? original : id}',dark_request:false},queryId:'generated'})}); const b=await r.json(); if(r.status===200&&b.data&&!b.errors){menu.hidden=true;dialog.hidden=true;${variant === 'answer-only' || variant === 'nav-after' ? '' : `toast.textContent='${variant === 'unconfirmed' ? 'Generated result not confirmed' : repost ? name.undone : name.deleted}';toast.hidden=false;`}${variant === 'after-click-limit' ? "const marker=document.createElement('p');marker.dataset.testid='rateLimit';marker.textContent='Rate limit exceeded';document.body.appendChild(marker);" : ''}} }
    document.getElementById('${repost ? 'repost' : 'more'}').onclick=()=>menu.hidden=false;
    document.getElementById('delete').onclick=${repost ? 'send' : '()=>{menu.hidden=true;dialog.hidden=false;}'};
    document.getElementById('confirm').onclick=send;
    ${
      // X-STEPS-1: handlers first, then the menu and dialog leave the page
      // until their timer adds them back.
      variant === 'late-steps'
        ? `${repost ? '' : "document.getElementById('delete').onclick=()=>{menu.hidden=true;setTimeout(()=>{document.body.appendChild(dialog);dialog.hidden=false;},800);};"}document.getElementById('${repost ? 'repost' : 'more'}').onclick=()=>setTimeout(()=>{document.body.appendChild(menu);menu.hidden=false;},800);menu.remove();dialog.remove();`
        : variant === 'no-dialog'
          ? "document.getElementById('delete').onclick=()=>{menu.hidden=true;};dialog.remove();"
          : ''
    }
    ${variant === 'external' ? `const decoy=document.createElement('img');decoy.src='${TEST_ORIGINS.foreign}/decoy';document.body.appendChild(decoy);fetch('${TEST_ORIGINS.foreign}/generated/CreateCheckoutSession',{method:'POST',mode:'no-cors'}).catch(()=>{});` : ''}
    ${variant === 'mutation' ? "fetch('/i/api/graphql/generated/FavoriteTweet',{method:'POST'}).catch(()=>{});" : ''}
    ${variant === 'side-429' ? "fetch('/i/api/generated-limit').catch(()=>{});" : ''}
    ${
      // X-VERIFY-1: the page itself sends a deletion to the API host on load.
      variant === 'page-delete'
        ? `fetch('${apiOrigin}/graphql/generated/deleteTweetMutation',{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify({variables:{tweetId:'${id}'},queryId:'generated'})}).catch(()=>{});`
        : ''
    }
    </script></body></html>`);
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return {
    origin: `http://127.0.0.1:${port}`,
    apiOrigin,
    variants,
    scripts,
    rateHeaders,
    gone,
    undone,
    linked,
    requests,
    setKeepOriginalOnUndo(value: boolean) {
      keepOriginalOnUndo = value;
    },
    setLanguage(de: boolean) {
      german = de;
    },
    setAccessibleOnly(value: boolean) {
      accessibleOnly = value;
    },
    /** X-UMBAU-1: serve the markup measured on 2026-12-03. */
    setNewMarkup(value: boolean) {
      newMarkup = value;
    },
    setHandle(value: string) {
      handle = value;
    },
    renderOptions(options: {
      navDelay?: number;
      articleCount?: number;
      navMissing?: boolean;
    }) {
      navDelay = options.navDelay ?? 0;
      articleCount = options.articleCount ?? 1;
      navMissing = options.navMissing ?? false;
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
