// The Worker as an OAuth client to Google. Pure: no Worker APIs.
import type { FetchFn, GrantProps } from '../env';

const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
/** The one scope every tool needs. The calendar scopes are optional: without them plan_day plans from tasks. */
const TASKS_SCOPE = 'https://www.googleapis.com/auth/tasks';
export const GOOGLE_SCOPE = `${TASKS_SCOPE} https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly openid email`;

// Never `= fetch`: a Worker throws when fetch is called with another `this`.
const defaultFetch: FetchFn = (input, init) => fetch(input, init);

/**
 * `code` is Google's own `error` value (`invalid_grant`, …), or one of ours:
 * `network`, `bad_response`, `bad_id_token`, `missing_refresh_token`, `missing_tasks_scope`.
 */
export class GoogleOAuthError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(`Google sign-in failed: ${code}`);
    this.name = 'GoogleOAuthError';
  }
}

export interface GoogleTokens {
  accessToken: string;
  /** Epoch seconds. */
  expiresAt: number;
  refreshToken?: string;
  idToken?: string;
  /** The scopes granted, space-separated. Google lets the person untick any but the sign-in ones. */
  scope?: string;
}

export function googleAuthorizeUrl(params: { clientId: string; redirectUri: string; state: string }): string {
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', GOOGLE_SCOPE);
  // Both are needed for Google to issue a refresh token every time.
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('state', params.state);
  return url.href;
}

/**
 * A sign-in that only proves which Google account is the person's (for /disconnect):
 * no Tasks scope and no refresh token, and Google always asks which account.
 */
export function googleSignInUrl(params: { clientId: string; redirectUri: string; state: string }): string {
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email');
  url.searchParams.set('prompt', 'select_account');
  url.searchParams.set('state', params.state);
  return url.href;
}

export function exchangeCode(
  params: { clientId: string; clientSecret: string; code: string; redirectUri: string },
  fetchFn: FetchFn = defaultFetch,
  now: () => number = Date.now,
): Promise<GoogleTokens> {
  return postToken(
    {
      grant_type: 'authorization_code',
      code: params.code,
      redirect_uri: params.redirectUri,
      client_id: params.clientId,
      client_secret: params.clientSecret,
    },
    fetchFn,
    now,
  );
}

export function refreshAccessToken(
  params: { clientId: string; clientSecret: string; refreshToken: string },
  fetchFn: FetchFn = defaultFetch,
  now: () => number = Date.now,
): Promise<GoogleTokens> {
  return postToken(
    {
      grant_type: 'refresh_token',
      refresh_token: params.refreshToken,
      client_id: params.clientId,
      client_secret: params.clientSecret,
    },
    fetchFn,
    now,
  );
}

async function postToken(form: Record<string, string>, fetchFn: FetchFn, now: () => number): Promise<GoogleTokens> {
  let response: Response;
  try {
    response = await fetchFn(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
    });
  } catch {
    throw new GoogleOAuthError('network', 0);
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await response.json();
    if (typeof parsed !== 'object' || parsed === null) throw new Error('not an object');
    body = parsed as Record<string, unknown>;
  } catch {
    throw new GoogleOAuthError('bad_response', response.status);
  }

  if (!response.ok) {
    throw new GoogleOAuthError(typeof body.error === 'string' ? body.error : 'bad_response', response.status);
  }
  if (typeof body.access_token !== 'string' || typeof body.expires_in !== 'number') {
    throw new GoogleOAuthError('bad_response', response.status);
  }
  return {
    accessToken: body.access_token,
    expiresAt: Math.floor(now() / 1000) + body.expires_in,
    ...(typeof body.refresh_token === 'string' && { refreshToken: body.refresh_token }),
    ...(typeof body.id_token === 'string' && { idToken: body.id_token }),
    ...(typeof body.scope === 'string' && { scope: body.scope }),
  };
}

/**
 * Reads the claims without checking the signature. That is sound only because the
 * token came straight from Google's token endpoint over TLS; never call this on an
 * ID token from anywhere else.
 */
export function idTokenClaims(idToken: string): { sub: string; email: string; name?: string } {
  try {
    const payload = idToken.split('.')[1] ?? '';
    const base64 = payload.replaceAll('-', '+').replaceAll('_', '/');
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const claims = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    if (typeof claims.sub !== 'string' || claims.sub === '') throw new Error('no sub');
    if (typeof claims.email !== 'string' || claims.email === '') throw new Error('no email');
    return {
      sub: claims.sub,
      email: claims.email,
      ...(typeof claims.name === 'string' && claims.name !== '' && { name: claims.name }),
    };
  } catch {
    throw new GoogleOAuthError('bad_id_token', 0);
  }
}

/**
 * The grant a successful sign-in creates. Refuses tokens that cannot keep a session alive,
 * and tokens granted without the Tasks scope, which no tool could use. Google always sends
 * `scope`; without it the tokens are not refused on scope.
 */
export function grantFromTokens(tokens: GoogleTokens): { userId: string; props: GrantProps } {
  if (tokens.refreshToken === undefined) throw new GoogleOAuthError('missing_refresh_token', 0);
  if (tokens.idToken === undefined) throw new GoogleOAuthError('bad_id_token', 0);
  if (tokens.scope !== undefined && !tokens.scope.split(' ').includes(TASKS_SCOPE)) {
    throw new GoogleOAuthError('missing_tasks_scope', 0);
  }
  const claims = idTokenClaims(tokens.idToken);
  return {
    userId: claims.sub,
    props: {
      email: claims.email,
      name: claims.name ?? claims.email,
      googleAccessToken: tokens.accessToken,
      googleAccessTokenExpiresAt: tokens.expiresAt,
      googleRefreshToken: tokens.refreshToken,
    },
  };
}
