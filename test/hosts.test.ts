import { describe, expect, it } from 'vitest';
import { mcpHostOptions } from '../src/hosts';

describe('mcpHostOptions', () => {
  it('pins the Host header to a custom domain', () => {
    expect(mcpHostOptions('https://mcp.kitetasks.com/mcp')).toEqual({ allowedHostnames: ['mcp.kitetasks.com'] });
  });

  it("leaves localhost and workers.dev to the handler's own defaults", () => {
    expect(mcpHostOptions('http://localhost:8788/mcp')).toEqual({});
    expect(mcpHostOptions('http://127.0.0.1:8788/mcp')).toEqual({});
    expect(mcpHostOptions('https://kitetasks-mcp.example.workers.dev/mcp')).toEqual({});
  });

  it('leaves the defaults when the variable is missing', () => {
    expect(mcpHostOptions(undefined)).toEqual({});
    expect(mcpHostOptions('')).toEqual({});
  });
});
