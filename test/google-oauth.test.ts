import { describe, expect, it, vi } from 'vitest';
import {
  exchangeCode,
  GOOGLE_SCOPE,
  googleAuthorizeUrl,
  GoogleOAuthError,
  googleSignInUrl,
  grantFromTokens,
  idTokenClaims,
  refreshAccessToken,
} from '../src/auth/google-oauth';
import type { FetchFn } from '../src/env';

const NOW = () => 1_000_000_000; // 1,000,000 seconds
const respond = (body: unknown, status = 200) =>
  vi.fn<FetchFn>(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));
const idToken = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
const sentParams = (fetchFn: ReturnType<typeof respond>) =>
  Object.fromEntries(new URLSearchParams(String(fetchFn.mock.calls[0]?.[1]?.body)));
const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error instanceof GoogleOAuthError ? error.code : `not a GoogleOAuthError: ${String(error)}`;
  }
  return 'did not throw';
};

describe('googleAuthorizeUrl', () => {
  it('asks for the Tasks scope, offline access and consent', () => {
    const url = new URL(googleAuthorizeUrl({ clientId: 'cid', redirectUri: 'http://localhost:8788/callback', state: 'st' }));
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'cid',
      redirect_uri: 'http://localhost:8788/callback',
      response_type: 'code',
      scope: 'https://www.googleapis.com/auth/tasks https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly openid email',
      access_type: 'offline',
      prompt: 'consent',
      state: 'st',
    });
    expect(GOOGLE_SCOPE).toBe('https://www.googleapis.com/auth/tasks https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly openid email');
  });
});

describe('googleSignInUrl', () => {
  it('asks only who the person is, and lets them pick the account', () => {
    const url = new URL(googleSignInUrl({ clientId: 'cid', redirectUri: 'https://mcp.kitetasks.com/disconnect/callback', state: 'st' }));
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    // No Tasks scope and no offline access: this sign-in only proves which account is theirs.
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'cid',
      redirect_uri: 'https://mcp.kitetasks.com/disconnect/callback',
      response_type: 'code',
      scope: 'openid email',
      prompt: 'select_account',
      state: 'st',
    });
  });
});

describe('exchangeCode', () => {
  it('posts the code and returns the tokens with an absolute expiry and the scopes granted', async () => {
    const fetchFn = respond({
      access_token: 'at',
      expires_in: 3599,
      refresh_token: 'rt',
      id_token: 'idt',
      scope: 'openid https://www.googleapis.com/auth/tasks',
    });
    const tokens = await exchangeCode(
      { clientId: 'cid', clientSecret: 'sec', code: 'c0', redirectUri: 'http://localhost:8788/callback' },
      fetchFn,
      NOW,
    );
    expect(tokens).toEqual({
      accessToken: 'at',
      expiresAt: 1_003_599,
      refreshToken: 'rt',
      idToken: 'idt',
      scope: 'openid https://www.googleapis.com/auth/tasks',
    });
    expect(fetchFn.mock.calls[0]?.[0]).toBe('https://oauth2.googleapis.com/token');
    expect(fetchFn.mock.calls[0]?.[1]?.method).toBe('POST');
    expect(sentParams(fetchFn)).toEqual({
      grant_type: 'authorization_code',
      code: 'c0',
      redirect_uri: 'http://localhost:8788/callback',
      client_id: 'cid',
      client_secret: 'sec',
    });
  });
});

describe('refreshAccessToken', () => {
  const params = { clientId: 'cid', clientSecret: 'sec', refreshToken: 'rt' };

  it('posts the refresh token', async () => {
    const fetchFn = respond({ access_token: 'at2', expires_in: 3599 });
    const tokens = await refreshAccessToken(params, fetchFn, NOW);
    expect(tokens).toEqual({ accessToken: 'at2', expiresAt: 1_003_599 });
    expect(sentParams(fetchFn)).toEqual({
      grant_type: 'refresh_token',
      refresh_token: 'rt',
      client_id: 'cid',
      client_secret: 'sec',
    });
  });

  it("reports Google's error code", async () => {
    const fetchFn = respond({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }, 400);
    expect(await codeOf(refreshAccessToken(params, fetchFn, NOW))).toBe('invalid_grant');
  });

  it('rejects a response that is not JSON', async () => {
    expect(await codeOf(refreshAccessToken(params, respond('<html>Bad gateway</html>', 502), NOW))).toBe('bad_response');
    expect(await codeOf(refreshAccessToken(params, respond('<html>ok?</html>', 200), NOW))).toBe('bad_response');
  });

  it('rejects a response without expires_in', async () => {
    expect(await codeOf(refreshAccessToken(params, respond({ access_token: 'at' }), NOW))).toBe('bad_response');
  });

  it('reports a network failure', async () => {
    const fetchFn = vi.fn<FetchFn>(async () => {
      throw new TypeError('fetch failed');
    });
    expect(await codeOf(refreshAccessToken(params, fetchFn, NOW))).toBe('network');
  });
});

describe('idTokenClaims', () => {
  it('reads sub, email and name', () => {
    expect(idTokenClaims(idToken({ sub: '123', email: 'me@example.com', name: 'Zoë' }))).toEqual({
      sub: '123',
      email: 'me@example.com',
      name: 'Zoë',
    });
  });

  it.each([['not-a-jwt'], ['a.b.c'], [idToken({ sub: '123' })], [idToken({ email: 'me@example.com' })]])(
    'rejects %j',
    (token) => {
      expect(() => idTokenClaims(token)).toThrow(GoogleOAuthError);
    },
  );
});

describe('grantFromTokens', () => {
  const tokens = {
    accessToken: 'at',
    expiresAt: 1_003_599,
    refreshToken: 'rt',
    idToken: idToken({ sub: '123', email: 'me@example.com' }),
  };

  it('uses sub as the user id and falls back to the email for the name', () => {
    expect(grantFromTokens(tokens)).toEqual({
      userId: '123',
      props: {
        email: 'me@example.com',
        name: 'me@example.com',
        googleAccessToken: 'at',
        googleAccessTokenExpiresAt: 1_003_599,
        googleRefreshToken: 'rt',
      },
    });
  });

  it('refuses tokens without a refresh token', async () => {
    expect(await codeOf((async () => grantFromTokens({ ...tokens, refreshToken: undefined }))())).toBe(
      'missing_refresh_token',
    );
  });

  it('refuses tokens without an ID token', async () => {
    expect(await codeOf((async () => grantFromTokens({ ...tokens, idToken: undefined }))())).toBe('bad_id_token');
  });

  it('refuses tokens granted without the Tasks scope, the box the person can untick on Google\'s screen', async () => {
    const scope =
      'https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly openid https://www.googleapis.com/auth/userinfo.email';
    expect(await codeOf((async () => grantFromTokens({ ...tokens, scope }))())).toBe('missing_tasks_scope');
  });

  it('takes tokens granted with the Tasks scope and without the calendar ones', () => {
    const scope = 'openid https://www.googleapis.com/auth/tasks https://www.googleapis.com/auth/userinfo.email';
    expect(grantFromTokens({ ...tokens, scope }).userId).toBe('123');
  });
});
