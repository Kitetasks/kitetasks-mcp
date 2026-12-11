import type { AuthRequest, ConsentDescription } from '@cloudflare/workers-oauth-provider';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { googleHandler } from '../src/auth/google-handler';
import type { AppEnv } from '../src/env';

const AUTHORIZE = 'https://mcp.kitetasks.com/authorize?client_id=c1&response_type=code';
const BACK_TO_CLIENT = 'https://chatgpt.com/connector/oauth/callback?code=abc&state=s';
const NOW_SECONDS = 1_800_000_000;
const idToken = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;

const authRequest: AuthRequest = {
  responseType: 'code',
  clientId: 'c1',
  redirectUri: 'https://chatgpt.com/connector/oauth/callback',
  scope: [],
  state: 's',
};

const details: ConsentDescription = {
  clientId: 'c1',
  clientName: 'ChatGPT',
  redirectUri: authRequest.redirectUri,
  redirectHost: 'chatgpt.com',
  redirectIsLoopback: false,
  scope: [],
};

const REVIEW = { REVIEW_USERNAME: 'reviewer', REVIEW_PASSWORD: 'correct horse', REVIEW_GOOGLE_REFRESH_TOKEN: 'stored-rt' };

/** A provider with one consent in progress, and the Worker's secrets. */
function worker(secrets: Record<string, string | undefined> = REVIEW) {
  const oauth = {
    parseAuthRequest: vi.fn(async () => authRequest),
    describeConsent: vi.fn(async () => details),
    beginConsent: vi.fn(async () => ({ handle: 'h1', headers: new Headers() })),
    approveConsent: vi.fn(async (_request: Request, _handle: string) => ({
      request: authRequest,
      headers: new Headers({ 'Set-Cookie': 'consent=; Max-Age=0' }),
    })),
    beginUpstream: vi.fn(async () => ({ state: 'upstream', headers: new Headers() })),
    completeAuthorization: vi.fn(async (_options: unknown) => ({ redirectTo: BACK_TO_CLIENT })),
  };
  const env = { OAUTH_PROVIDER: oauth, GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'secret', ...secrets } as unknown as AppEnv;
  return { env, oauth };
}

/** Google's token endpoint, answering a refresh for the test account. */
function googleRefreshes(status = 200) {
  const fetchFn = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    Response.json(
      status === 200
        ? {
            access_token: 'fresh-at',
            expires_in: 3599,
            id_token: idToken({ sub: 'test-account-sub', email: 'demo@example.com', name: 'Demo Account' }),
          }
        : { error: 'invalid_grant' },
      { status },
    ),
  );
  vi.stubGlobal('fetch', fetchFn);
  vi.spyOn(Date, 'now').mockReturnValue(NOW_SECONDS * 1000);
  return fetchFn;
}

const post = (fields: Record<string, string>) =>
  new Request(AUTHORIZE, { method: 'POST', body: new URLSearchParams({ handle: 'h1', ...fields }) });

const reviewerPost = (username = 'reviewer', password = 'correct horse') => post({ decision: 'review', username, password });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GET /authorize, reviewer sign-in', () => {
  it('offers the reviewer sign-in when its three secrets are set', async () => {
    const body = await (await googleHandler.fetch(new Request(AUTHORIZE), worker().env)).text();
    expect(body).toContain('name="decision" value="review"');
    expect(body).toContain('name="username"');
    expect(body).toContain('type="password" name="password"');
  });

  it.each([
    ['no secrets at all', {}],
    ['no username', { ...REVIEW, REVIEW_USERNAME: undefined }],
    ['no password', { ...REVIEW, REVIEW_PASSWORD: undefined }],
    ['no Google refresh token', { ...REVIEW, REVIEW_GOOGLE_REFRESH_TOKEN: undefined }],
    ['an empty password', { ...REVIEW, REVIEW_PASSWORD: ' ' }],
  ])('hides it with %s', async (_case, secrets) => {
    const body = await (await googleHandler.fetch(new Request(AUTHORIZE), worker(secrets).env)).text();
    expect(body).toContain('name="decision" value="approve"');
    expect(body).not.toContain('value="review"');
    expect(body).not.toContain('name="password"');
  });
});

describe('POST /authorize, reviewer sign-in', () => {
  it('connects the test account without sending the reviewer to Google', async () => {
    const google = googleRefreshes();
    const { env, oauth } = worker();
    const response = await googleHandler.fetch(reviewerPost(), env);

    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toBe(BACK_TO_CLIENT);
    expect(response.headers.get('Set-Cookie')).toBe('consent=; Max-Age=0');
    expect(oauth.approveConsent.mock.calls[0]?.[1]).toBe('h1');
    expect(oauth.beginUpstream).not.toHaveBeenCalled();
    expect(oauth.completeAuthorization).toHaveBeenCalledExactlyOnceWith({
      request: authRequest,
      userId: 'test-account-sub',
      metadata: {},
      scope: [],
      props: {
        email: 'demo@example.com',
        name: 'Demo Account',
        googleAccessToken: 'fresh-at',
        googleAccessTokenExpiresAt: NOW_SECONDS + 3599,
        googleRefreshToken: 'stored-rt',
      },
      // Reviewers share the account: one signing in must not disconnect another.
      revokeExistingGrants: false,
    });
    expect(google).toHaveBeenCalledOnce();
    expect(String(google.mock.calls[0]?.[0])).toBe('https://oauth2.googleapis.com/token');
    expect(Object.fromEntries(new URLSearchParams(String(google.mock.calls[0]?.[1]?.body)))).toEqual({
      grant_type: 'refresh_token',
      refresh_token: 'stored-rt',
      client_id: 'cid',
      client_secret: 'secret',
    });
  });

  it.each([
    ['a wrong password', 'reviewer', 'wrong horse'],
    ['a wrong username', 'someone', 'correct horse'],
    ['a password that only starts right', 'reviewer', 'correct horse battery'],
    ['a password in another case', 'reviewer', 'Correct Horse'],
    ['nothing typed', '', ''],
  ])('refuses %s, connecting nothing', async (_case, username, password) => {
    const google = googleRefreshes();
    const { env, oauth } = worker();
    const response = await googleHandler.fetch(reviewerPost(username, password), env);

    expect(response.status).toBe(401);
    expect(await response.text()).toContain('username or password');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(oauth.approveConsent).not.toHaveBeenCalled();
    expect(oauth.completeAuthorization).not.toHaveBeenCalled();
    expect(google).not.toHaveBeenCalled();
  });

  it('refuses a form without the credential fields', async () => {
    const google = googleRefreshes();
    const { env, oauth } = worker();
    const response = await googleHandler.fetch(post({ decision: 'review' }), env);
    expect(response.status).toBe(401);
    expect(oauth.completeAuthorization).not.toHaveBeenCalled();
    expect(google).not.toHaveBeenCalled();
  });

  it.each([
    ['no secrets at all', {}, 'reviewer', 'correct horse'],
    ['no Google refresh token', { ...REVIEW, REVIEW_GOOGLE_REFRESH_TOKEN: undefined }, 'reviewer', 'correct horse'],
    // Empty secrets must not let an empty form in.
    ['empty secrets', { REVIEW_USERNAME: '', REVIEW_PASSWORD: '', REVIEW_GOOGLE_REFRESH_TOKEN: 'stored-rt' }, '', ''],
  ])('does not exist with %s', async (_case, secrets, username, password) => {
    const google = googleRefreshes();
    const { env, oauth } = worker(secrets);
    const response = await googleHandler.fetch(reviewerPost(username, password), env);

    expect(response.status).toBe(404);
    expect(oauth.approveConsent).not.toHaveBeenCalled();
    expect(oauth.completeAuthorization).not.toHaveBeenCalled();
    expect(google).not.toHaveBeenCalled();
  });

  it('connects nothing when Google refuses the stored token', async () => {
    googleRefreshes(400);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { env, oauth } = worker();
    const response = await googleHandler.fetch(reviewerPost(), env);

    expect(response.status).toBe(502);
    expect(await response.text()).toContain('Google didn&#39;t complete the sign-in.');
    expect(oauth.completeAuthorization).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledExactlyOnceWith('Reviewer sign-in failed: invalid_grant');
  });

  it('still sends everyone else to Google', async () => {
    const google = googleRefreshes();
    const { env, oauth } = worker();
    const response = await googleHandler.fetch(post({ decision: 'approve' }), env);

    expect(response.status).toBe(302);
    const location = new URL(response.headers.get('Location') ?? '');
    expect(location.origin + location.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(location.searchParams.get('state')).toBe('upstream');
    expect(oauth.completeAuthorization).not.toHaveBeenCalled();
    expect(google).not.toHaveBeenCalled();
  });
});
