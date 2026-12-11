// Which Host headers the MCP handler accepts.
//
// The handler checks Host itself on localhost and workers.dev, and on a custom domain only
// when given `allowedHostnames`. So on a custom domain it is pinned to the resource URL's
// host. Browser Origins keep the handler's default (localhost-class only); MCP clients that
// call from a server send no Origin.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export function mcpHostOptions(resourceUrl: string | undefined): { allowedHostnames?: string[] } {
  if (!resourceUrl) return {};
  const host = new URL(resourceUrl).hostname;
  if (LOCAL_HOSTS.has(host) || host.endsWith('.workers.dev')) return {};
  return { allowedHostnames: [host] };
}
