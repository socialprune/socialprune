import { deletionLike, deniedCall, xApiCall, xApiOrigins } from '../api.ts';

export const POST_ANSWER_ORIGIN = 'https://x.com';
export function isPostAnswer(
  response: {
    method: string;
    url: string;
    status: number;
    contentType: string | null;
  },
  focalId: string,
  origin = POST_ANSWER_ORIGIN,
): boolean {
  try {
    const url = new URL(response.url),
      variables: unknown = JSON.parse(
        url.searchParams.get('variables') ?? 'null',
      );
    return (
      response.method === 'GET' &&
      url.origin === origin &&
      /^\/i\/api\/graphql\/[A-Za-z0-9_-]{1,64}\/TweetDetail$/.test(
        url.pathname,
      ) &&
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
