// /authorize and /callback: ask for consent, send the person to Google, and finish
// the MCP client's authorization when Google sends them back. /disconnect undoes it.
import { AuthorizationError, authorizationErrorRedirect, CimdFetchError } from '@cloudflare/workers-oauth-provider';
import type { AppEnv } from '../env';
import { consentPage, disconnectPage, errorPage } from './consent-page';
import { finishDisconnect, startDisconnect } from './disconnect';
import { exchangeCode, googleAuthorizeUrl, GoogleOAuthError, grantFromTokens } from './google-oauth';
import { html, redirect } from './responses';
import { reviewAccess, reviewSignIn } from './review';

// The library's own text (e.g. "Missing state parameter") goes under it as the technical detail.
const START_AGAIN = "KiteTasks couldn't finish connecting. Usually the sign-in took too long, or this page was opened on its own.";

// The person unticked Google Tasks on Google's consent screen; the calendar boxes may stay unticked.
const TASKS_UNTICKED =
  "KiteTasks needs your Google Tasks, and the Google Tasks box was unticked on Google's sign-in screen. Leave it ticked this time. The Google Calendar boxes are optional.";

export const googleHandler = {
  async fetch(request: Request, env: AppEnv): Promise<Response> {
    const url = new URL(request.url);
    const route = `${request.method} ${url.pathname}`;
    try {
      if (route === 'GET /authorize') return await showConsent(request, env);
      if (route === 'POST /authorize') return await decide(request, env);
      if (route === 'GET /callback') return await finish(request, env);
      if (route === 'GET /disconnect') return html(disconnectPage(), 200);
      if (route === 'POST /disconnect') return startDisconnect(request, env);
      if (route === 'GET /disconnect/callback') return await finishDisconnect(request, env);
      if (route === 'GET /.well-known/openai-apps-challenge') return openaiChallenge(env);
      if (route.startsWith(`GET ${MUSE_CHALLENGE_PATH}`)) return museChallenge(url.pathname, env);
      return notFound();
    } catch (error) {
      // Only an error that carries a validated redirect may go back to the client.
      if (error instanceof AuthorizationError && error.redirectTo) return Response.redirect(error.redirectTo, 302);
      if (error instanceof AuthorizationError) return html(errorPage(START_AGAIN, error.description), 400);
      if (error instanceof CimdFetchError) return html(errorPage("KiteTasks couldn't check which app is asking to connect."), 400);
      throw error;
    }
  },
};

const notFound = () => new Response('Not found', { status: 404 });

/** OpenAI's Plugin Directory checks this host is ours by fetching the token it issued, as plain text. */
function openaiChallenge(env: AppEnv): Response {
  const token = env.OPENAI_APPS_CHALLENGE?.trim();
  if (!token) return notFound();
  return new Response(token, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

const MUSE_CHALLENGE_PATH = '/.well-known/muse-challenge/';

/** Muse's connector directory checks this host is ours by fetching a file named after the token it issued. */
function museChallenge(pathname: string, env: AppEnv): Response {
  const token = env.MUSE_CHALLENGE?.trim();
  if (!token || pathname !== MUSE_CHALLENGE_PATH + token) return notFound();
  return new Response(`muse-challenge=${token}`, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

async function showConsent(request: Request, env: AppEnv): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const authRequest = await oauth.parseAuthRequest(request);
  // Before beginConsent: a failed lookup must leave nothing in KV.
  const details = await oauth.describeConsent(authRequest);
  const consent = await oauth.beginConsent(authRequest);
  return html(consentPage(details, consent.handle, reviewAccess(env) !== undefined), 200, consent.headers);
}

async function decide(request: Request, env: AppEnv): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const form = await request.formData();
  const handle = String(form.get('handle'));
  if (form.get('decision') === 'review') return reviewSignIn(request, env, form, handle);
  if (form.get('decision') !== 'approve') {
    const denied = await oauth.denyConsent(request, handle);
    return redirect(denied.redirectTo, denied.headers);
  }
  // The request comes back from storage, never from the form.
  const approved = await oauth.approveConsent(request, handle);
  const { state, headers } = await oauth.beginUpstream(approved.request, { headers: approved.headers });
  return redirect(
    googleAuthorizeUrl({
      clientId: env.GOOGLE_CLIENT_ID,
      redirectUri: new URL('/callback', request.url).href,
      state,
    }),
    headers,
  );
}

async function finish(request: Request, env: AppEnv): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const url = new URL(request.url);
  const { request: original, headers } = await oauth.finishUpstream(request);

  const code = url.searchParams.get('code');
  if (url.searchParams.get('error') || !code) {
    return redirect(authorizationErrorRedirect(original, 'access_denied'), headers);
  }

  let grant;
  try {
    const tokens = await exchangeCode({
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      code,
      redirectUri: new URL('/callback', request.url).href,
    });
    grant = grantFromTokens(tokens);
  } catch (error) {
    if (!(error instanceof GoogleOAuthError)) throw error;
    // No grant is created. The code is never shown: it names what failed, nothing secret.
    console.warn(`Google sign-in failed: ${error.code}`);
    if (error.code === 'missing_tasks_scope') return html(errorPage(TASKS_UNTICKED), 403, headers);
    return html(errorPage("Google didn't complete the sign-in."), 502, headers);
  }

  const { redirectTo } = await oauth.completeAuthorization({
    request: original,
    userId: grant.userId,
    // Stored unencrypted, so nothing about the person goes here.
    metadata: {},
    scope: original.scope,
    props: grant.props,
  });
  return redirect(redirectTo, headers);
}
