import { deletionLike, deniedCall, xApiCall, xApiOrigins } from '../api.ts';

export const POST_ANSWER_ORIGIN = 'https://x.com';
/**
 * The page's own TweetDetail answer for the focal post. X-LAND-1: read by
 * the deletion reader's normalizer, so x.com and api.x.com, /i/api/graphql/,
 * /graphql/ and /graphql/v2/ count alike; the path must end in TweetDetail.
 * A string origin is the web origin and stands for its API origins.
 */
export function isPostAnswer(
  response: {
    method: string;
    url: string;
    status: number;
    contentType: string | null;
  },
  focalId: string,
  origin: string | readonly string[] = POST_ANSWER_ORIGIN,
): boolean {
  try {
    const origins = typeof origin === 'string' ? xApiOrigins(origin) : origin;
    const url = new URL(response.url),
      call = xApiCall(response.url, origins),
      variables: unknown = JSON.parse(
        url.searchParams.get('variables') ?? 'null',
      );
    return (
      response.method === 'GET' &&
      call?.kind === 'graphql' &&
      call.name === 'TweetDetail' &&
      /\/TweetDetail$/.test(url.pathname) &&
      variables !== null &&
      typeof variables === 'object' &&
      !Array.isArray(variables) &&
      'focalTweetId' in variables &&
      variables.focalTweetId === focalId &&
      response.status === 200 &&
      Boolean(response.contentType?.startsWith('application/json'))
    );
  } catch {
    return false;
  }
}
/**
 * A listed account action, or any deletion or undo of a repost, on an X API
 * origin (X-API-1: x.com and api.x.com, /i/api/graphql/ and /graphql/,
 * /i/api/1.1/ and /1.1/, DeleteTweet and deleteTweetMutation alike). A
 * string origin is the web origin and stands for its API origins.
 */
export function unexpectedAction(
  method: string,
  url: string,
  origin: string | readonly string[] = POST_ANSWER_ORIGIN,
): boolean {
  if (method === 'GET') return false;
  const origins = typeof origin === 'string' ? xApiOrigins(origin) : origin;
  return (
    deniedCall(xApiCall(url, origins)) || deletionLike(method, url, origins)
  );
}
