import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// Tests run in Node. workers-oauth-provider imports `cloudflare:workers`, which Node
// cannot load, so the package is inlined and that import is pointed at a stub.
export default defineConfig({
  resolve: {
    alias: {
      'cloudflare:workers': resolve(import.meta.dirname, 'test/stubs/cloudflare-workers.ts'),
    },
  },
  test: {
    environment: 'node',
    mockReset: true,
    restoreMocks: true,
    unstubGlobals: true,
    server: { deps: { inline: ['@cloudflare/workers-oauth-provider'] } },
  },
});
