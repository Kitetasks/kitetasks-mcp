import { describe, expect, it } from 'vitest';
import { googleHandler } from '../src/auth/google-handler';
import type { AppEnv } from '../src/env';

const challenge = (env: Partial<AppEnv>) =>
  googleHandler.fetch(new Request('https://mcp.kitetasks.com/.well-known/openai-apps-challenge'), env as AppEnv);

describe('GET /.well-known/openai-apps-challenge', () => {
  it("answers OpenAI's domain check with the token alone, as plain text", async () => {
    const response = await challenge({ OPENAI_APPS_CHALLENGE: 'tok_123' });
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
    expect(await response.text()).toBe('tok_123');
  });

  it('drops whitespace pasted around the token', async () => {
    const response = await challenge({ OPENAI_APPS_CHALLENGE: '  tok_123\n' });
    expect(await response.text()).toBe('tok_123');
  });

  it.each([
    ['unset', {}],
    ['empty', { OPENAI_APPS_CHALLENGE: '' }],
  ])('is not found while the token is %s', async (_case, env) => {
    const response = await challenge(env);
    expect(response.status).toBe(404);
  });
});
