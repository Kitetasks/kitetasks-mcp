import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider';
import type { TasksUsage } from './usage-store';

/** `fetch`'s type, for the functions that take it as a parameter so tests can replace it. */
export type FetchFn = typeof fetch;

/** The Worker's bindings, variables and secrets. */
export interface AppEnv {
  OAUTH_KV: KVNamespace;
  /** Today's count of Google Tasks requests (src/usage-store.ts). */
  TASKS_USAGE: DurableObjectNamespace<TasksUsage>;
  /** Injected by OAuthProvider into the default handler's env. */
  OAUTH_PROVIDER: OAuthHelpers;
  MCP_RESOURCE_URL: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  /** The token OpenAI's Plugin Directory issued for its domain check. Public, not a secret. */
  OPENAI_APPS_CHALLENGE?: string;
  /** The token Muse's connector directory issued for its server check. Public, not a secret. */
  MUSE_CHALLENGE?: string;
  /**
   * The reviewer sign-in (src/auth/review.ts), on only while all three are set: the
   * username and password a marketplace's reviewers get, and the Google test account's
   * refresh token.
   */
  REVIEW_USERNAME?: string;
  REVIEW_PASSWORD?: string;
  REVIEW_GOOGLE_REFRESH_TOKEN?: string;
  /** Dev only: seconds every access token lives, to test refresh. */
  FORCE_ACCESS_TOKEN_TTL?: string;
}

/** What each grant stores, encrypted. Never logged, never returned by a tool. */
export interface GrantProps {
  email: string;
  /** The ID token's name, or the email when it has none. */
  name: string;
  googleAccessToken: string;
  /** Epoch seconds. */
  googleAccessTokenExpiresAt: number;
  googleRefreshToken: string;
}
