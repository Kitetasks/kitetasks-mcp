import { afterEach, describe, expect, it, vi } from 'vitest';
import { googleHandler } from '../src/auth/google-handler';
import type { AppEnv } from '../src/env';

const ORIGIN = 'https://mcp.kitetasks.com';
const COOKIE = '__Host-kitetasks-disconnect';
const idToken = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;

/** A provider whose user 'u1' has three grants over two pages: two apps that registered, one with a metadata document. */
function provider() {
  const revoked: string[] = [];
  const pages: Record<string, { items: { id: string; clientId: string }[]; cursor?: string }> = {
    first: { items: [{ id: 'g1', clientId: 'dcr1' }, { id: 'g2', clientId: 'dcr1' }], cursor: 'next' },
    next: { items: [{ id: 'g3', clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata' }] },
  };
  const oauth = {
    listUserGrants: vi.fn(async (userId: string, options?: { cursor?: string }) =>
      userId === 'u1' ? pages[options?.cursor ?? 'first'] : { items: [] },
    ),
    lookupClient: vi.fn(async (clientId: string) => (clientId === 'dcr1' ? { clientId, clientName: 'MCP Inspector' } : null)),
    revokeGrant: vi.fn(async (grantId: string) => {
      revoked.push(grantId);
    }),
  };
  const env = { OAUTH_PROVIDER: oauth, GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'secret' } as unknown as AppEnv;
  return { env, oauth, revoked };
}

const callback = (query: string, cookie = `${COOKIE}=st`) =>
  new Request(`${ORIGIN}/disconnect/callback?${query}`, { headers: { Cookie: `other=1; ${cookie}` } });

/** Google's token endpoint, answering with an ID token for user 'u1'. */
function googleSignsIn(status = 200) {
  const fetchFn = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    Response.json(
      status === 200
        ? { access_token: 'at', expires_in: 3599, id_token: idToken({ sub: 'u1', email: 'a@x.com' }) }
        : { error: 'invalid_grant' },
      { status },
    ),
  );
  vi.stubGlobal('fetch', fetchFn);
  return fetchFn;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GET /disconnect', () => {
  it('shows the page, never cached', async () => {
    const response = await googleHandler.fetch(new Request(`${ORIGIN}/disconnect`), provider().env);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.text()).toContain('Disconnect AI apps from KiteTasks');
  });
});

describe('POST /disconnect', () => {
  it('sends the person to Google with a state only this browser holds', async () => {
    const response = await googleHandler.fetch(new Request(`${ORIGIN}/disconnect`, { method: 'POST' }), provider().env);
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get('Location') ?? '');
    expect(location.searchParams.get('scope')).toBe('openid email');
    expect(location.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/disconnect/callback`);
    const state = location.searchParams.get('state') ?? '';
    expect(state.length).toBeGreaterThanOrEqual(32);
    expect(response.headers.get('Set-Cookie')).toBe(
      `${COOKIE}=${state}; Path=/; Max-Age=600; Secure; HttpOnly; SameSite=Lax`,
    );
  });

  it('makes a new state every time', async () => {
    const { env } = provider();
    const stateOf = async () =>
      new URL((await googleHandler.fetch(new Request(`${ORIGIN}/disconnect`, { method: 'POST' }), env)).headers.get('Location') ?? '')
        .searchParams.get('state');
    expect(await stateOf()).not.toBe(await stateOf());
  });
});

describe('GET /disconnect/callback', () => {
  it('removes every connection of the account Google confirmed, and names the apps', async () => {
    const google = googleSignsIn();
    const { env, revoked } = provider();
    const response = await googleHandler.fetch(callback('code=c1&state=st'), env);
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(revoked).toEqual(['g1', 'g2', 'g3']);
    expect(body).toContain('<strong>a@x.com</strong>');
    // Each app once; an app with a metadata document is named by its verified host.
    expect(body.match(/MCP Inspector<\/li>/g)).toHaveLength(1);
    expect(body).toContain('claude.ai</li>');
    expect(response.headers.get('Set-Cookie')).toBe(`${COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const sent = Object.fromEntries(new URLSearchParams(String(google.mock.calls[0]?.[1]?.body)));
    expect(sent).toMatchObject({ code: 'c1', redirect_uri: `${ORIGIN}/disconnect/callback`, client_id: 'cid' });
  });

  it('says so when the account has nothing connected', async () => {
    googleSignsIn();
    const { env } = provider();
    vi.mocked(env.OAUTH_PROVIDER.listUserGrants).mockResolvedValue({ items: [] });
    const body = await (await googleHandler.fetch(callback('code=c1&state=st'), env)).text();
    expect(body).toContain('Nothing to disconnect');
  });

  it.each([
    ['a state that is not this browser’s', 'code=c1&state=other', `${COOKIE}=st`],
    ['no state cookie', 'code=c1&state=st', 'unrelated=1'],
    ['no state at all', 'code=c1', `${COOKIE}=st`],
  ])('refuses %s, without asking Google or removing anything', async (_case, query, cookie) => {
    const google = googleSignsIn();
    const { env, oauth } = provider();
    const response = await googleHandler.fetch(callback(query, cookie), env);
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('Nothing was disconnected');
    expect(google).not.toHaveBeenCalled();
    expect(oauth.listUserGrants).not.toHaveBeenCalled();
  });

  it('removes nothing when the person cancels at Google', async () => {
    const google = googleSignsIn();
    const { env, oauth } = provider();
    const response = await googleHandler.fetch(callback('error=access_denied&state=st'), env);
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('Nothing was disconnected');
    expect(google).not.toHaveBeenCalled();
    expect(oauth.revokeGrant).not.toHaveBeenCalled();
  });

  it('removes nothing when Google refuses the code', async () => {
    googleSignsIn(400);
    const { env, oauth } = provider();
    const response = await googleHandler.fetch(callback('code=c1&state=st'), env);
    expect(response.status).toBe(502);
    expect(await response.text()).toContain('Nothing was disconnected');
    expect(oauth.revokeGrant).not.toHaveBeenCalled();
  });
});
