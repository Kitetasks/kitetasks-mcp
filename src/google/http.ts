// The HTTP code the Google Tasks and Google Calendar clients share.
import type { FetchFn } from '../env';

/**
 * A non-2xx answer. `message` is the text the Swift server shows for the same failure.
 * The Calendar client reuses it (its `status` and `reason` are all `plan_day` reads):
 * Calendar errors never reach `describeError`, `plan_day` turns them into a calendar status.
 */
export class TasksApiError extends Error {
  readonly reason: string | null;

  constructor(
    readonly status: number,
    bodyText: string,
    readonly sentIfMatch: boolean,
  ) {
    const envelope = readEnvelope(bodyText);
    super(describeHttp(status, envelope.message, bodyText));
    this.name = 'TasksApiError';
    this.reason = envelope.reason;
  }

  /** The record changed since it was read. Only a request that sent If-Match can know that. */
  get isStaleEtag(): boolean {
    return this.status === 412 && this.sentIfMatch;
  }
}

export class NetworkError extends Error {
  constructor() {
    super('Could not reach Google Tasks. Try again.');
    this.name = 'NetworkError';
  }
}

/** An id that cannot be one URL path segment. Refused before any request is made. */
export class InvalidIdError extends Error {
  constructor(value: string) {
    super(`Could not build a valid request URL from '${value}'.`);
    this.name = 'InvalidIdError';
  }
}

function readEnvelope(bodyText: string): { message: string | null; reason: string | null } {
  try {
    const error = (JSON.parse(bodyText) as { error?: { message?: unknown; errors?: { reason?: unknown }[] } }).error;
    const reason = error?.errors?.map((item) => item.reason).find((value) => typeof value === 'string');
    return {
      message: typeof error?.message === 'string' && error.message !== '' ? error.message : null,
      reason: typeof reason === 'string' ? reason : null,
    };
  } catch {
    return { message: null, reason: null };
  }
}

function describeHttp(status: number, message: string | null, bodyText: string): string {
  if (message !== null) return `HTTP ${status}: ${message}`;
  const collapsed = bodyText.split(/\s+/).filter(Boolean).join(' ');
  if (collapsed === '') return `HTTP error: ${status}`;
  return `HTTP ${status}: ${collapsed.length > 200 ? `${collapsed.slice(0, 200)}…` : collapsed}`;
}

/**
 * One id as one path segment. `.` and `..` are refused rather than encoded: a URL
 * parser treats `%2E%2E` as `..` too, and would walk out of the collection.
 */
export function segment(id: string): string {
  if (id === '' || id === '.' || id === '..') throw new InvalidIdError(id);
  return encodeURIComponent(id);
}

export interface RequestOptions {
  query?: Record<string, string | undefined>;
  body?: unknown;
  ifMatch?: string;
}

export async function request<T>(
  fetchFn: FetchFn,
  accessToken: string,
  baseUrl: string,
  method: string,
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined) query.set(name, value);
  }
  const queryText = query.toString();
  const headers: Record<string, string> = { Authorization: `Bearer ${accessToken}` };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.ifMatch !== undefined) headers['If-Match'] = options.ifMatch;

  let response: Response;
  try {
    response = await fetchFn(`${baseUrl}${path}${queryText === '' ? '' : `?${queryText}`}`, {
      method,
      headers,
      ...(options.body !== undefined && { body: JSON.stringify(options.body) }),
    });
  } catch {
    throw new NetworkError();
  }
  if (!response.ok) {
    throw new TasksApiError(response.status, await response.text(), options.ifMatch !== undefined);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/** Follows `nextPageToken` until Google stops sending one. */
export async function paged<T>(
  fetchFn: FetchFn,
  accessToken: string,
  baseUrl: string,
  path: string,
  query: Record<string, string | undefined>,
): Promise<T[]> {
  const items: T[] = [];
  let pageToken: string | undefined;
  do {
    const page = await request<{ items?: T[]; nextPageToken?: string }>(fetchFn, accessToken, baseUrl, 'GET', path, {
      query: { ...query, pageToken },
    });
    // Google omits `items` when a page is empty.
    items.push(...(page.items ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return items;
}
