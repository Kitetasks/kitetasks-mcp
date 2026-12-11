import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { googleAuthorizeUrl } from '../src/auth/google-oauth';

const script = join(import.meta.dirname, '../scripts/review-token.mjs');
const run = (...args: string[]) => execFileSync(process.execPath, [script, ...args], { encoding: 'utf8' }).trim();

// The script is plain JavaScript and repeats the Worker's sign-in URL. A refresh token
// from another scope or redirect would not work in the Worker, so the two must agree.
describe('scripts/review-token.mjs', () => {
  it("asks Google for what the Worker's own sign-in asks, at the production callback", () => {
    expect(run('--url', 'cid')).toBe(
      googleAuthorizeUrl({ clientId: 'cid', redirectUri: 'https://mcp.kitetasks.com/callback', state: 'review-token' }),
    );
  });

  it('takes another origin, for a local Worker', () => {
    expect(run('--url', 'cid', 'http://localhost:8788')).toBe(
      googleAuthorizeUrl({ clientId: 'cid', redirectUri: 'http://localhost:8788/callback', state: 'review-token' }),
    );
  });
});
