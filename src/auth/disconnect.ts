// /disconnect: a person removes every AI app they connected, once Google confirms which
// account is theirs. Each grant goes, and with it the Google tokens it kept. Google's own
// grant is left alone: revoking it would sign the person out of the KiteTasks apps too,
// which share the Google project.
import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider';
import type { AppEnv } from '../env';
import { disconnectedPage, disconnectErrorPage } from './consent-page';
import { exchangeCode, googleSignInUrl, GoogleOAuthError, idTokenClaims } from './google-oauth';
import { html, redirect } from './responses';

// Ties Google's answer to the browser that asked: login CSRF can't land someone else's account here.
const COOKIE = '__Host-kitetasks-disconnect';
const cookie = (value: string, maxAge: number) =>
  `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Lax`;

const callbackUrl = (request: Request) => new URL('/disconnect/callback', request.url).href;

export function startDisconnect(request: Request, env: AppEnv): Response {
  // 32 random bytes as hex: safe in a cookie and a URL as it is.
  const state = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const headers = new Headers({ 'Set-Cookie': cookie(state, 600) });
  return redirect(googleSignInUrl({ clientId: env.GOOGLE_CLIENT_ID, redirectUri: callbackUrl(request), state }), headers);
}

export async function finishDisconnect(request: Request, env: AppEnv): Promise<Response> {
  const url = new URL(request.url);
  const headers = new Headers({ 'Set-Cookie': cookie('', 0) });
  const state = url.searchParams.get('state');
  if (!state || state !== stateCookie(request)) {
    return html(
      disconnectErrorPage('This page was opened on its own, or the disconnect took too long.'),
      400,
      headers,
    );
  }
  const code = url.searchParams.get('code');
  if (url.searchParams.get('error') || !code) {
    return html(disconnectErrorPage("Google didn't confirm which account is yours."), 400, headers);
  }

  let account;
  try {
    const tokens = await exchangeCode({
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      code,
      redirectUri: callbackUrl(request),
    });
    if (tokens.idToken === undefined) throw new GoogleOAuthError('bad_id_token', 0);
    account = idTokenClaims(tokens.idToken);
  } catch (error) {
    if (!(error instanceof GoogleOAuthError)) throw error;
    console.warn(`Disconnect sign-in failed: ${error.code}`);
    return html(disconnectErrorPage("Google didn't complete the sign-in."), 502, headers);
  }

  const apps = await removeConnections(env.OAUTH_PROVIDER, account.sub);
  return html(disconnectedPage(account.email, apps), 200, headers);
}

/** Revokes every grant of the user and returns the apps they belonged to, each named once. */
async function removeConnections(oauth: OAuthHelpers, userId: string): Promise<string[]> {
  const grants: { id: string; clientId: string }[] = [];
  let cursor: string | undefined;
  do {
    const page = await oauth.listUserGrants(userId, cursor === undefined ? undefined : { cursor });
    grants.push(...page.items);
    cursor = page.cursor;
  } while (cursor);

  const apps = new Set<string>();
  for (const clientId of new Set(grants.map((grant) => grant.clientId))) apps.add(await appName(oauth, clientId));
  for (const grant of grants) await oauth.revokeGrant(grant.id, userId);
  return [...apps];
}

/**
 * A metadata-document client is named by its host, which the URL proves; looking up its
 * document would mean a fetch to a site it names. A registered client by the name it gave.
 */
async function appName(oauth: OAuthHelpers, clientId: string): Promise<string> {
  if (clientId.startsWith('https://')) return new URL(clientId).hostname;
  const client = await oauth.lookupClient(clientId);
  return client?.clientName || 'An app without a name';
}

function stateCookie(request: Request): string | undefined {
  for (const pair of (request.headers.get('Cookie') ?? '').split(';')) {
    const [name, ...value] = pair.trim().split('=');
    if (name === COOKIE) return value.join('=');
  }
  return undefined;
}
