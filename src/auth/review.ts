// The reviewer sign-in: a username and password on the consent page that connect one
// Google test account, without Google's sign-in page. A marketplace's reviewers sign in
// from machines Google has never seen, and Google stops a password sign-in from those
// ("unusual sign-in attempt") whatever the account's settings. The Worker keeps the test
// account's refresh token as a secret and builds the same grant a Google sign-in would.
// It exists only while its three secrets are set: delete them when no review is open.
import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider';
import type { AppEnv } from '../env';
import { errorPage } from './consent-page';
import { GoogleOAuthError, grantFromTokens, refreshAccessToken } from './google-oauth';
import { html, redirect } from './responses';

interface ReviewAccess {
  username: string;
  password: string;
  googleRefreshToken: string;
}

/** The reviewer sign-in's secrets, or nothing unless all three are set. */
export function reviewAccess(env: AppEnv): ReviewAccess | undefined {
  const username = env.REVIEW_USERNAME?.trim();
  const password = env.REVIEW_PASSWORD?.trim();
  const googleRefreshToken = env.REVIEW_GOOGLE_REFRESH_TOKEN?.trim();
  if (!username || !password || !googleRefreshToken) return undefined;
  return { username, password, googleRefreshToken };
}

/** Compares digests, so the time taken says nothing about how much of a guess was right. */
async function sameText(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const digest = async (text: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
  const [x, y] = [await digest(a), await digest(b)];
  let difference = 0;
  // Both are 32 bytes; the fallbacks only satisfy the type checker.
  for (let i = 0; i < x.length; i++) difference |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return difference === 0;
}

/**
 * POST /authorize with `decision=review`. The credentials are checked before the consent
 * is touched, so a wrong password leaves the page behind it usable.
 */
export async function reviewSignIn(request: Request, env: AppEnv, form: FormData, handle: string): Promise<Response> {
  const access = reviewAccess(env);
  if (!access) return new Response('Not found', { status: 404 });

  const field = (name: string) => {
    const value = form.get(name);
    return typeof value === 'string' ? value.trim() : '';
  };
  const usernameOk = await sameText(field('username'), access.username);
  const passwordOk = await sameText(field('password'), access.password);
  if (!usernameOk || !passwordOk) {
    return html(errorPage("The reviewer username or password isn't right."), 401);
  }

  const oauth: OAuthHelpers = env.OAUTH_PROVIDER;
  const approved = await oauth.approveConsent(request, handle);

  let grant;
  try {
    const tokens = await refreshAccessToken({
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      refreshToken: access.googleRefreshToken,
    });
    // Google answers a refresh with a new ID token, which names the account.
    grant = grantFromTokens({ ...tokens, refreshToken: access.googleRefreshToken });
  } catch (error) {
    if (!(error instanceof GoogleOAuthError)) throw error;
    console.warn(`Reviewer sign-in failed: ${error.code}`);
    return html(errorPage("Google didn't complete the sign-in."), 502, approved.headers);
  }

  const { redirectTo } = await oauth.completeAuthorization({
    request: approved.request,
    userId: grant.userId,
    metadata: {},
    scope: approved.request.scope,
    props: grant.props,
    // Reviewers share this account, often from the same client: a second sign-in must
    // not revoke the first reviewer's connection.
    revokeExistingGrants: false,
  });
  return redirect(redirectTo, approved.headers);
}
