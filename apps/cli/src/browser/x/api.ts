/**
 * X-API-1 (run 53255956, 2026-12-04): X serves its GraphQL and REST calls on
 * api.x.com as /graphql/<id>/<op> and /1.1/..., and names the deletion
 * deleteTweetMutation; earlier runs saw x.com, /i/api/graphql/<id>/<Op> and
 * /i/api/1.1/... One reading of a request for the answer waiter, the request
 * guard, the deny-list, the rate windows and the fill guard.
 */
export const X_API_ORIGIN = 'https://api.x.com';
const X_WEB_ORIGIN = 'https://x.com';

/** The origins whose requests count as X API calls. */
export function xApiOrigins(origin: string, apiOrigin?: string): string[] {
  if (origin === X_WEB_ORIGIN) return [X_WEB_ORIGIN, X_API_ORIGIN];
  return apiOrigin && apiOrigin !== origin ? [origin, apiOrigin] : [origin];
}

/** DeleteTweet and deleteTweetMutation are the same operation: deletetweet. */
export function normalizeOperation(name: string): string {
  return name.toLowerCase().replace(/mutation$/, '');
}

export type XApiCall =
  | {
      kind: 'graphql';
      name: string;
      operation: string;
      /** REV1: every segment after /graphql/, for the deny-list. */
      segments: string[];
    }
  | { kind: 'rest'; path: string };

/** A GraphQL or REST call on an X API origin, else null. */
export function xApiCall(
  url: string,
  origins: readonly string[],
): XApiCall | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (!origins.includes(parsed.origin)) return null;
  const name = graphqlOperationName(parsed.pathname);
  if (name)
    return {
      kind: 'graphql',
      name,
      operation: normalizeOperation(name),
      segments: graphqlSegments(parsed.pathname) ?? [],
    };
  const rest = /^(?:\/i\/api)?\/1\.1\/(.{1,200})$/.exec(parsed.pathname);
  if (rest) return { kind: 'rest', path: rest[1]! };
  return null;
}

/**
 * The segments after /graphql/ (or /i/api/graphql/), without a leading
 * version segment v<n> when a query ID and an operation still follow it
 * (X-LAND-1: /graphql/v2/<query>/<Operation> read the query ID as the
 * operation and passed unbound). null when the path is no GraphQL path.
 */
export function graphqlSegments(pathname: string): string[] | null {
  const match = /^(?:\/i\/api)?\/graphql\/(.*)$/.exec(pathname);
  if (!match) return null;
  const segments = match[1]!.split('/');
  if (segments.at(-1) === '') segments.pop();
  if (segments.length >= 3 && /^v\d{1,3}$/.test(segments[0]!)) segments.shift();
  return segments;
}

/**
 * The GraphQL operation name: the segment after the query ID; REV1 reads a
 * path with more segments by that operation segment, never ignores it.
 * null when the query ID or the name has another shape.
 */
export function graphqlOperationName(pathname: string): string | null {
  const segments = graphqlSegments(pathname);
  if (
    !segments ||
    segments.length < 2 ||
    !/^[A-Za-z0-9_-]{1,64}$/.test(segments[0]!) ||
    !/^[A-Za-z0-9_]{1,80}$/.test(segments[1]!)
  )
    return null;
  return segments[1]!;
}

const DENIED_OPERATIONS = new Set([
  'createtweet',
  'createnotetweet',
  'deletetweet',
  'favoritetweet',
  'unfavoritetweet',
  'createretweet',
  'deleteretweet',
  'createbookmark',
  'deletebookmark',
]);
const DENIED_REST = new Set([
  'friendships/create.json',
  'friendships/destroy.json',
  'blocks/create.json',
  'mutes/users/create.json',
  'mutes/users/destroy.json',
  'blocks/destroy.json',
  'dm/new2.json',
  'account/settings.json',
  'account/update_profile.json',
]);

/**
 * A normalized operation that deletes a post or undoes a repost. REV1: a
 * verb (delete, remove, destroy, undo) together with a noun (tweet, post,
 * status, repost, retweet), or unretweet or unrepost. The former bare
 * "un" + "retweet" rule is gone; it also matched harmless names.
 */
export function deletionOperation(operation: string): boolean {
  return (
    (/delete|remove|destroy|undo/.test(operation) &&
      /tweet|post|status/.test(operation)) ||
    operation.includes('unretweet') ||
    operation.includes('unrepost')
  );
}

/**
 * A request on an X API origin that deletes a post or undoes a repost: any
 * HTTP DELETE (REV1), a GraphQL operation by its normalized name, a GraphQL
 * path whose operation cannot be read (REV1, fail closed), a REST
 * statuses/destroy or statuses/unretweet call, or any other path on those
 * origins whose last part reads as one. GET never.
 */
export function deletionLike(
  method: string,
  url: string,
  origins: readonly string[],
): boolean {
  if (method === 'GET') return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (!origins.includes(parsed.origin)) return false;
  if (method === 'DELETE') return true;
  const call = xApiCall(url, origins);
  // X-LAND-1: any GraphQL segment that reads as a deletion counts, so a
  // version or extra segment can never hide one (fail closed).
  const segments = graphqlSegments(parsed.pathname);
  if (
    segments?.some((segment) => deletionOperation(normalizeOperation(segment)))
  )
    return true;
  if (call?.kind === 'graphql') return deletionOperation(call.operation);
  if (!call && segments) return true;
  const path = parsed.pathname.toLowerCase();
  if (/\/statuses\/(?:destroy|unretweet)(?:\/|\.json|$)/.test(path))
    return true;
  const last = normalizeOperation(
    (path.split('/').at(-1) ?? '').replace(/\.json$/, ''),
  );
  return /[a-z]/.test(last) && deletionOperation(last);
}

/**
 * X-LAND-1 REV1: the operation name a desktop rate window may carry. The
 * desktop schema takes names of at most 64 characters; a longer name gives
 * null, and the caller keeps its former class.
 */
export function desktopWindowName(pathname: string): string | null {
  const name = graphqlOperationName(pathname);
  return name !== null && name.length <= 64 ? name : null;
}

/**
 * The deny-list on every X API origin and every path form. X-LAND-1 REV1:
 * every GraphQL segment is checked, as deletionLike does, so the version
 * skip cannot read /graphql/v2/CreateTweet/extra as "extra" and pass it.
 */
export function deniedCall(call: XApiCall | null): boolean {
  if (!call) return false;
  return call.kind === 'graphql'
    ? DENIED_OPERATIONS.has(call.operation) ||
        call.segments.some((segment) =>
          DENIED_OPERATIONS.has(normalizeOperation(segment)),
        )
    : DENIED_REST.has(call.path);
}

/** Variables' key paths without values; keys that are not plain names show as ?. */
export function keyPaths(value: unknown, prefix = '', out: string[] = []) {
  if (out.length >= 50) return out;
  if (Array.isArray(value)) {
    for (const entry of value) keyPaths(entry, `${prefix}[]`, out);
  } else if (value && typeof value === 'object')
    for (const [key, entry] of Object.entries(value)) {
      const name = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(key) ? key : '?';
      const path = prefix ? `${prefix}.${name}` : name;
      if (!out.includes(path) && out.length < 50) out.push(path);
      keyPaths(entry, path, out);
    }
  return out;
}

const STATUS_LIKE = /^\d{15,20}$/;
const REV2_KEYS = { deletetweet: 'tweet_id', deleteretweet: 'source_tweet_id' };

/**
 * Whether a value holds the planned ID as an exact string, and whether it
 * holds any other status-like ID (a string of 15 to 20 digits, or a number
 * of 15 or more digits). Values never leave this walk.
 */
function idsIn(
  value: unknown,
  id: string,
): { planned: boolean; other: boolean } {
  let planned = false,
    other = false;
  const walk = (entry: unknown) => {
    if (typeof entry === 'string') {
      if (entry === id) planned = true;
      else if (STATUS_LIKE.test(entry)) other = true;
    } else if (typeof entry === 'number') {
      if (Number.isFinite(entry) && Math.abs(entry) >= 1e14) other = true;
    } else if (Array.isArray(entry)) entry.forEach(walk);
    else if (entry && typeof entry === 'object')
      Object.values(entry).forEach(walk);
  };
  walk(value);
  return { planned, other };
}

/**
 * X-UNDO-1 (run 41048470): X's page undid a repost as
 * retweetButtonUnretweetMutation. The armed deletion deletetweet accepts only
 * itself; the armed undo deleteretweet accepts itself and any normalized
 * name containing unretweet. Nothing else is the expected request.
 */
export function expectedOperation(armed: string, operation: string): boolean {
  if (armed === 'deletetweet') return operation === 'deletetweet';
  if (armed === 'deleteretweet')
    return operation === 'deleteretweet' || operation.includes('unretweet');
  return false;
}

/**
 * X-UNDO-1: whether a request's variables hold the planned entry ID and the
 * original ID as exact strings; two closed booleans, never values.
 */
export function heldIds(
  body: string | null,
  entry: string,
  original: string,
): { heldPlanned: boolean; heldOriginal: boolean } {
  let variables: unknown;
  try {
    const value: unknown = JSON.parse(body ?? 'null');
    variables =
      value && typeof value === 'object' && !Array.isArray(value)
        ? (value as { variables?: unknown }).variables
        : undefined;
  } catch {
    variables = undefined;
  }
  return {
    heldPlanned: idsIn(variables, entry).planned,
    heldOriginal: idsIn(variables, original).planned,
  };
}

/**
 * X-CONFIRM-1 (run b11c2c4e): X answered the deletion 200 with
 * data.delete_tweet.tweet_results.{id, rest_id} and showed no toast the run
 * could read. The answer itself confirms when it is an object without
 * errors whose data holds the planned ID (for an undo the original ID) as
 * an exact string and no other status-like ID. Otherwise: no-data, no-id or
 * other-id, and the toast path decides as before.
 */
export function answerConfirmation(
  body: unknown,
  id: string,
): 'confirms' | 'no-data' | 'no-id' | 'other-id' {
  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body) ||
    'errors' in body ||
    !('data' in body)
  )
    return 'no-data';
  const data = body.data;
  if (!data || typeof data !== 'object' || !/^\d{1,40}$/.test(id))
    return 'no-data';
  const { planned, other } = idsIn(data, id);
  return other ? 'other-id' : planned ? 'confirms' : 'no-id';
}

/**
 * The expected deletion must name the planned status: the planned ID (for an
 * undo the original ID) is an exact string value in variables, no other
 * status-like ID (15 to 20 digits, string or number) appears there, and a
 * measured REV2 key (tweet_id, source_tweet_id) that is present is the
 * operation's own and holds the planned ID. Anything else, an unparsable
 * body or no variables object, is not the planned target. The key paths
 * never carry values.
 */
export function mutationBinding(
  operation: string,
  body: string | null,
  id: string,
): { ok: boolean; keyPaths: string[] } {
  if (!body || body.length > 65536 || !/^\d{1,40}$/.test(id))
    return { ok: false, keyPaths: [] };
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return { ok: false, keyPaths: [] };
  }
  const variables =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as { variables?: unknown }).variables
      : undefined;
  if (!variables || typeof variables !== 'object' || Array.isArray(variables))
    return { ok: false, keyPaths: keyPaths(value) };
  const paths = keyPaths(variables);
  const { planned, other } = idsIn(variables, id);
  const record = variables as Record<string, unknown>;
  const own = REV2_KEYS[operation as keyof typeof REV2_KEYS] as
    string | undefined;
  const rev2 = Object.values(REV2_KEYS).some((key) => key in record);
  const rev2Ok = !rev2 || (own !== undefined && record[own] === id);
  return { ok: planned && !other && rev2Ok, keyPaths: paths };
}
