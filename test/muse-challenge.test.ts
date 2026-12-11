import { describe, expect, it } from 'vitest';
import { googleHandler } from '../src/auth/google-handler';
import type { AppEnv } from '../src/env';

const challenge = (path: string, env: Partial<AppEnv>) =>
  googleHandler.fetch(new Request(`https://mcp.kitetasks.com/.well-known/muse-challenge/${path}`), env as AppEnv);

describe('GET /.well-known/muse-challenge/<token>', () => {
  it("answers Muse's server check with the challenge line alone, as plain text", async () => {
    const response = await challenge('abc123', { MUSE_CHALLENGE: 'abc123' });
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
    expect(await response.text()).toBe('muse-challenge=abc123');
  });

  it('drops whitespace pasted around the token', async () => {
    const response = await challenge('abc123', { MUSE_CHALLENGE: '  abc123\n' });
    expect(await response.text()).toBe('muse-challenge=abc123');
  });

  it.each([
    ['another token is asked for', 'other', { MUSE_CHALLENGE: 'abc123' }],
    ['the token is unset', 'abc123', {}],
    ['the token is empty', '', { MUSE_CHALLENGE: '' }],
  ])('is not found when %s', async (_case, path, env) => {
    const response = await challenge(path, env);
    expect(response.status).toBe(404);
  });
});
