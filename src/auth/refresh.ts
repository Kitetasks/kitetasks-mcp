// Keeps Google's access token alive: every time the MCP client refreshes its own
// token, this refreshes Google's and stores it in the grant.
import { OAuthError } from '@cloudflare/workers-oauth-provider';
import type { TokenExchangeCallbackOptions, TokenExchangeCallbackResult } from '@cloudflare/workers-oauth-provider';
import type { AppEnv, FetchFn, GrantProps } from '../env';
import { GoogleOAuthError, refreshAccessToken } from './google-oauth';

/** The Worker's token ends this long before Google's, so a tool call never carries an expired one. */
export const EXPIRY_MARGIN_SECONDS = 60;
/** The provider's own minimum. */
export const MIN_ACCESS_TOKEN_TTL = 60;

export function accessTokenTTL(expiresAt: number, nowSeconds: number, forced?: string): number {
  const forcedSeconds = Number(forced);
  if (forced && Number.isFinite(forcedSeconds) && forcedSeconds >= MIN_ACCESS_TOKEN_TTL) {
    return Math.floor(forcedSeconds);
  }
  return Math.max(MIN_ACCESS_TOKEN_TTL, expiresAt - nowSeconds - EXPIRY_MARGIN_SECONDS);
}

export function makeTokenExchangeCallback(deps: { fetchFn?: FetchFn; now?: () => number } = {}) {
  const now = deps.now ?? Date.now;
  const nowSeconds = () => Math.floor(now() / 1000);

  return async (options: TokenExchangeCallbackOptions<AppEnv>): Promise<TokenExchangeCallbackResult | void> => {
    const props = options.props as GrantProps;
    const grantType: string = options.grantType;
    const forced = options.env.FORCE_ACCESS_TOKEN_TTL;

    if (grantType === 'authorization_code') {
      return { accessTokenTTL: accessTokenTTL(props.googleAccessTokenExpiresAt, nowSeconds(), forced) };
    }
    if (grantType !== 'refresh_token') return;

    let tokens;
    try {
      tokens = await refreshAccessToken(
        {
          clientId: options.env.GOOGLE_CLIENT_ID,
          clientSecret: options.env.GOOGLE_CLIENT_SECRET,
          refreshToken: props.googleRefreshToken,
        },
        deps.fetchFn,
        now,
      );
    } catch (error) {
      if (error instanceof GoogleOAuthError && error.code === 'invalid_grant') {
        // The person revoked access, or the token is gone for good. The provider
        // revokes this grant, and the client sends them through sign-in again.
        throw new OAuthError('invalid_grant', { description: 'Google access was revoked. Reconnect KiteTasks.' });
      }
      // Anything else may pass. The grant is kept and the client retries.
      throw new OAuthError('temporarily_unavailable', {
        description: 'Google is unavailable. Try again shortly.',
        statusCode: 503,
      });
    }

    const newProps: GrantProps = {
      ...props,
      googleAccessToken: tokens.accessToken,
      googleAccessTokenExpiresAt: tokens.expiresAt,
      googleRefreshToken: tokens.refreshToken ?? props.googleRefreshToken,
    };
    return { newProps, accessTokenTTL: accessTokenTTL(tokens.expiresAt, nowSeconds(), forced) };
  };
}
