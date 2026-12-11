import { OAuthError } from '@cloudflare/workers-oauth-provider';
import type { TokenExchangeCallbackOptions } from '@cloudflare/workers-oauth-provider';
import { describe, expect, it, vi } from 'vitest';
import { accessTokenTTL, makeTokenExchangeCallback } from '../src/auth/refresh';
import type { AppEnv, FetchFn, GrantProps } from '../src/env';

const NOW_SECONDS = 1_000_000;
const NOW = () => NOW_SECONDS * 1000;

const baseProps: GrantProps = {
  email: 'me@example.com',
  name: 'Me',
  googleAccessToken: 'old-at',
  googleAccessTokenExpiresAt: NOW_SECONDS + 3599,
  googleRefreshToken: 'rt',
};

const options = (grantType: string, props: Partial<GrantProps> = {}, env: Partial<AppEnv> = {}) =>
  ({
    grantType,
    props: { ...baseProps, ...props },
    env: { GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'sec', ...env },
  }) as unknown as TokenExchangeCallbackOptions<AppEnv>;

const google = (body: unknown, status = 200) =>
  vi.fn<FetchFn>(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));

const failure = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof OAuthError) return { code: error.code, statusCode: error.statusCode };
    throw error;
  }
  throw new Error('did not throw');
};

describe('accessTokenTTL', () => {
  it("ends 60 seconds before Google's token", () => {
    expect(accessTokenTTL(NOW_SECONDS + 3599, NOW_SECONDS)).toBe(3539);
  });

  it('never goes under 60 seconds', () => {
    expect(accessTokenTTL(NOW_SECONDS + 30, NOW_SECONDS)).toBe(60);
    expect(accessTokenTTL(NOW_SECONDS - 500, NOW_SECONDS)).toBe(60);
  });

  it('takes a forced value of 60 or more, and ignores anything else', () => {
    expect(accessTokenTTL(NOW_SECONDS + 3599, NOW_SECONDS, '60')).toBe(60);
    expect(accessTokenTTL(NOW_SECONDS + 3599, NOW_SECONDS, '120')).toBe(120);
    expect(accessTokenTTL(NOW_SECONDS + 3599, NOW_SECONDS, '5')).toBe(3539);
    expect(accessTokenTTL(NOW_SECONDS + 3599, NOW_SECONDS, 'soon')).toBe(3539);
    expect(accessTokenTTL(NOW_SECONDS + 3599, NOW_SECONDS, '')).toBe(3539);
  });
});

describe('tokenExchangeCallback', () => {
  it('on authorization_code, sets the TTL from the stored expiry and calls nothing', async () => {
    const fetchFn = google({});
    const callback = makeTokenExchangeCallback({ fetchFn, now: NOW });
    expect(await callback(options('authorization_code'))).toEqual({ accessTokenTTL: 3539 });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('on refresh_token, refreshes with Google and stores the new token and expiry', async () => {
    const fetchFn = google({ access_token: 'new-at', expires_in: 3599 });
    const callback = makeTokenExchangeCallback({ fetchFn, now: NOW });
    expect(await callback(options('refresh_token'))).toEqual({
      newProps: { ...baseProps, googleAccessToken: 'new-at', googleAccessTokenExpiresAt: NOW_SECONDS + 3599 },
      accessTokenTTL: 3539,
    });
    const sent = Object.fromEntries(new URLSearchParams(String(fetchFn.mock.calls[0]?.[1]?.body)));
    expect(sent).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'rt', client_id: 'cid', client_secret: 'sec' });
  });

  it('stores a rotated refresh token', async () => {
    const callback = makeTokenExchangeCallback({
      fetchFn: google({ access_token: 'new-at', expires_in: 3599, refresh_token: 'rt2' }),
      now: NOW,
    });
    const result = await callback(options('refresh_token'));
    expect((result as { newProps: GrantProps }).newProps.googleRefreshToken).toBe('rt2');
  });

  it('honours the forced TTL on both grant types', async () => {
    const callback = makeTokenExchangeCallback({ fetchFn: google({ access_token: 'a', expires_in: 3599 }), now: NOW });
    const env = { FORCE_ACCESS_TOKEN_TTL: '60' };
    expect(await callback(options('authorization_code', {}, env))).toEqual({ accessTokenTTL: 60 });
    expect(await callback(options('refresh_token', {}, env))).toMatchObject({ accessTokenTTL: 60 });
  });

  it('revokes the grant when Google says invalid_grant', async () => {
    const callback = makeTokenExchangeCallback({ fetchFn: google({ error: 'invalid_grant' }, 400), now: NOW });
    expect(await failure(callback(options('refresh_token')))).toMatchObject({ code: 'invalid_grant' });
  });

  it('keeps the grant on any other Google error', async () => {
    const callback = makeTokenExchangeCallback({ fetchFn: google({ error: 'internal_failure' }, 500), now: NOW });
    expect(await failure(callback(options('refresh_token')))).toEqual({ code: 'temporarily_unavailable', statusCode: 503 });
  });

  it('keeps the grant when Google answers nonsense', async () => {
    const html = makeTokenExchangeCallback({ fetchFn: google('<html>Bad gateway</html>', 502), now: NOW });
    expect(await failure(html(options('refresh_token')))).toEqual({ code: 'temporarily_unavailable', statusCode: 503 });
    const partial = makeTokenExchangeCallback({ fetchFn: google({ access_token: 'a' }), now: NOW });
    expect(await failure(partial(options('refresh_token')))).toEqual({ code: 'temporarily_unavailable', statusCode: 503 });
  });

  it('keeps the grant when the network fails', async () => {
    const fetchFn = vi.fn<FetchFn>(async () => {
      throw new TypeError('fetch failed');
    });
    const callback = makeTokenExchangeCallback({ fetchFn, now: NOW });
    expect(await failure(callback(options('refresh_token')))).toEqual({ code: 'temporarily_unavailable', statusCode: 503 });
  });

  it('does nothing for another grant type', async () => {
    const callback = makeTokenExchangeCallback({ fetchFn: google({}), now: NOW });
    expect(await callback(options('urn:ietf:params:oauth:grant-type:token-exchange'))).toBeUndefined();
  });
});
