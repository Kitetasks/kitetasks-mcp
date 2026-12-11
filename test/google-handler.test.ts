import { AuthorizationError, type AuthRequest } from '@cloudflare/workers-oauth-provider';
import { describe, expect, it, vi } from 'vitest';
import { googleHandler } from '../src/auth/google-handler';
import type { AppEnv } from '../src/env';

describe('googleHandler errors', () => {
  it('explains a /callback opened on its own, keeping the library text as the detail', async () => {
    const env = {
      OAUTH_PROVIDER: {
        finishUpstream: async () => {
          throw new AuthorizationError('invalid_request', { description: 'Missing state parameter' });
        },
      },
    } as unknown as AppEnv;
    const response = await googleHandler.fetch(new Request('https://mcp.kitetasks.com/callback'), env);
    const body = await response.text();
    expect(response.status).toBe(400);
    // The message is escaped like any other, so its apostrophe arrives as &#39;.
    expect(body).toContain('KiteTasks couldn&#39;t finish connecting.');
    expect(body).toContain('Technical detail: <code>Missing state parameter</code>');
  });
});

describe('GET /callback', () => {
  const idToken = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
  const original: AuthRequest = {
    responseType: 'code',
    clientId: 'c1',
    redirectUri: 'https://chatgpt.com/connector/oauth/callback',
    scope: [],
    state: 's',
  };

  it('refuses a sign-in without the Tasks scope, creating no grant, and asks the person to allow it', async () => {
    const oauth = {
      finishUpstream: vi.fn(async () => ({ request: original, headers: new Headers() })),
      completeAuthorization: vi.fn(async () => ({ redirectTo: 'https://chatgpt.com/connector/oauth/callback?code=x' })),
    };
    const env = { OAUTH_PROVIDER: oauth, GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'secret' } as unknown as AppEnv;
    // The person unticked Google Tasks and kept the calendar boxes.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          access_token: 'at',
          expires_in: 3599,
          refresh_token: 'rt',
          id_token: idToken({ sub: 'u1', email: 'a@x.com' }),
          scope:
            'https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly openid https://www.googleapis.com/auth/userinfo.email',
        }),
      ),
    );
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const response = await googleHandler.fetch(new Request('https://mcp.kitetasks.com/callback?code=c1&state=s'), env);
    const body = await response.text();
    expect(response.status).toBe(403);
    expect(body).toContain('KiteTasks needs your Google Tasks');
    expect(body).toContain('Leave it ticked this time.');
    expect(oauth.completeAuthorization).not.toHaveBeenCalled();
  });
});
