// The Worker. To an MCP client it is an OAuth 2.1 server; to Google it is an OAuth client.
import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import { createMcpHandler } from 'agents/mcp/server';
import { env } from 'cloudflare:workers';
import { googleHandler } from './auth/google-handler';
import { makeTokenExchangeCallback } from './auth/refresh';
import type { AppEnv } from './env';
import { mcpHostOptions } from './hosts';
import { createServer } from './mcp';

const THIRTY_DAYS = 30 * 24 * 60 * 60;

// The provider and handler are built once at module scope, so the variable is read from the module-level env.
const resourceUrl = (env as unknown as AppEnv).MCP_RESOURCE_URL;

// Stateless: a fresh server per request, and the grant's props read from that request.
const mcpHandler = createMcpHandler(createServer, mcpHostOptions(resourceUrl));

export default new OAuthProvider<AppEnv>({
  apiRoute: '/mcp',
  // Wrapped, not passed directly: the handler's own `.fetch` has another signature.
  apiHandler: { fetch: (request, workerEnv, ctx) => mcpHandler(request, workerEnv, ctx) },
  defaultHandler: googleHandler,
  authorizeEndpoint: '/authorize',
  tokenEndpoint: '/token',
  clientRegistrationEndpoint: '/register',
  resourceMetadata: { resource: resourceUrl },
  clientIdMetadataDocumentEnabled: true,
  // A grant lasts 30 days from sign-in, and each refresh moves its expiry 30 days out.
  refreshTokenTTL: THIRTY_DAYS,
  refreshTokenIdleTTL: THIRTY_DAYS,
  tokenExchangeCallback: makeTokenExchangeCallback(),
});
