import type { FetchFn } from '../src/env';

export interface RecordedRequest {
  method: string;
  /** Without the `/tasks/v1` prefix, still percent-encoded. */
  path: string;
  query: Record<string, string>;
  /** Names in lowercase. */
  headers: Record<string, string>;
  body: unknown;
}

export type Reply = { status?: number; body?: unknown };

/** A fetch that records each request and answers with whatever `respond` returns. */
export function googleMock(respond: (request: RecordedRequest) => Reply): {
  fetchFn: FetchFn;
  requests: RecordedRequest[];
} {
  const requests: RecordedRequest[] = [];
  const fetchFn: FetchFn = async (input, init) => {
    const url = new URL(String(input));
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, name) => {
      headers[name] = value;
    });
    const request: RecordedRequest = {
      method: init?.method ?? 'GET',
      path: url.pathname.replace('/tasks/v1', ''),
      query: Object.fromEntries(url.searchParams),
      headers,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    };
    requests.push(request);
    const { status = 200, body } = respond(request);
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  };
  return { fetchFn, requests };
}

/** Answers by `"METHOD /path"`. A request that is not in the table fails the test. */
export function routes(table: Record<string, (request: RecordedRequest) => Reply>) {
  return (request: RecordedRequest): Reply => {
    const handler = table[`${request.method} ${request.path}`];
    if (!handler) throw new Error(`unexpected request: ${request.method} ${request.path}`);
    return handler(request);
  };
}

/** Google's error body. */
export const googleError = (status: number, message: string, reason: string): Reply => ({
  status,
  body: { error: { code: status, message, errors: [{ message, reason }] } },
});
