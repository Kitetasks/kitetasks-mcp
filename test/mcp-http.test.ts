import { createMcpHandler } from 'agents/mcp/server';
import { describe, expect, it, vi } from 'vitest';
import { type Budget, makeBudget } from '../src/budget';
import { createServer } from '../src/mcp';
import { googleError, googleMock, routes } from './google-mock';

const unlimited: Budget = { refusal: async () => undefined, spend: async () => {} };

/** Drives the real stateless handler the way the Worker does, with the grant's props on ctx. */
async function rpc(
  method: string,
  params: unknown,
  props: Record<string, unknown>,
  headers: Record<string, string> = {},
  budget: Budget = unlimited,
) {
  const background: Promise<unknown>[] = [];
  const handler = createMcpHandler(() => createServer(budget, (work) => background.push(work)));
  const ctx = { props, waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
  const response = await handler(
    new Request('http://localhost:8788/mcp', {
      method: 'POST',
      headers: {
        host: 'localhost:8788',
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }),
    {},
    ctx,
  );
  const text = await response.text();
  await Promise.all(background);
  const data = text.split('\n').find((line) => line.startsWith('data: '));
  return { status: response.status, message: JSON.parse(data ? data.slice('data: '.length) : text) };
}

const LEGACY = { 'mcp-protocol-version': '2025-06-18' };
const PROPS = {
  email: 'me@example.com',
  name: 'Me',
  googleAccessToken: 'google-access-token-secret',
  googleAccessTokenExpiresAt: 1_003_599,
  googleRefreshToken: 'refresh-token-secret',
};

describe('the MCP endpoint, as a client that still sends initialize', () => {
  it('answers initialize as kitetasks with listChanged false', async () => {
    const { status, message } = await rpc(
      'initialize',
      { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
      PROPS,
    );
    expect(status).toBe(200);
    expect(message.result.serverInfo.name).toBe('kitetasks');
    expect(message.result.capabilities.tools).toEqual({ listChanged: false });
  });

  it('lists the 13 tools with their schemas unchanged', async () => {
    const { message } = await rpc('tools/list', {}, PROPS, LEGACY);
    const tools = message.result.tools as { name: string; title?: string; inputSchema: any; annotations: any }[];
    expect(tools).toHaveLength(13);
    expect(tools.every((t) => t.title && t.annotations.title === t.title)).toBe(true);
    expect(tools.find((t) => t.name === 'plan_day')?.annotations.readOnlyHint).toBe(true);
    expect(tools.some((t) => t.name === 'debug_token_expiry')).toBe(false);
    const update = tools.find((t) => t.name === 'update_task');
    expect(update?.inputSchema.properties.due.type).toEqual(['string', 'null']);
    expect(update?.inputSchema.required).toEqual(['list_id', 'task_id']);
    expect(tools.find((t) => t.name === 'delete_task')?.annotations.destructiveHint).toBe(true);
    const batch = tools.find((t) => t.name === 'create_tasks');
    expect(batch?.inputSchema.properties.tasks.maxItems).toBe(40);
    expect(batch?.inputSchema.properties.tasks.items.required).toEqual(['title']);
    expect(batch?.inputSchema.properties.tasks.items.properties.due.type).toEqual(['string', 'null']);
  });

  it("calls Google with this request's token and returns the result", async () => {
    const mock = googleMock(routes({ 'GET /users/@me/lists': () => ({ body: { items: [{ id: 'L1', title: 'Work' }] } }) }));
    vi.stubGlobal('fetch', mock.fetchFn);
    const { message } = await rpc('tools/call', { name: 'list_task_lists', arguments: {} }, PROPS, LEGACY);
    expect(message.result.isError).toBeUndefined();
    expect(JSON.parse(message.result.content[0].text)).toEqual([{ id: 'L1', title: 'Work' }]);
    expect(mock.requests[0]?.headers.authorization).toBe('Bearer google-access-token-secret');
  });

  it("reads Google Calendar with this request's token for plan_day", async () => {
    const mock = googleMock(
      routes({
        'GET /calendar/v3/users/me/calendarList': () => ({
          body: {
            items: [{ id: 'me@example.com', summary: 'Me', primary: true, selected: true, accessRole: 'owner' }],
          },
        }),
        'GET /calendar/v3/calendars/me%40example.com/events': () => ({ body: { items: [] } }),
        'GET /users/@me/lists': () => ({ body: { items: [] } }),
      }),
    );
    vi.stubGlobal('fetch', mock.fetchFn);
    const { message } = await rpc('tools/call', { name: 'plan_day', arguments: { date: '2026-01-05' } }, PROPS, LEGACY);
    expect(message.result.isError).toBeUndefined();
    expect(JSON.parse(message.result.content[0].text).calendar).toEqual({ status: 'ok', read: ['Me'], skipped: [] });
    expect(mock.requests).toHaveLength(3);
    for (const request of mock.requests) {
      expect(request.headers.authorization).toBe('Bearer google-access-token-secret');
    }
  });

  it('never returns the tokens', async () => {
    const { message } = await rpc('tools/call', { name: 'list_accounts' }, PROPS, LEGACY);
    const text = message.result.content[0].text as string;
    expect(text).not.toContain('google-access-token-secret');
    expect(text).not.toContain('refresh-token-secret');
    expect(JSON.parse(text)).toEqual([{ displayName: 'Me', email: 'me@example.com', isActive: true }]);
  });

  it('answers a call without a grant as an error result, and calls nothing', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { message } = await rpc('tools/call', { name: 'list_task_lists', arguments: {} }, {}, LEGACY);
    expect(message.result.isError).toBe(true);
    expect(message.result.content[0].text).toBe(
      'KiteTasks is not connected to a Google account. Reconnect KiteTasks and try again.',
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('counts the Tasks requests a call made, and not the Calendar ones', async () => {
    const mock = googleMock(
      routes({
        'GET /calendar/v3/users/me/calendarList': () => ({ body: { items: [] } }),
        'GET /users/@me/lists': () => ({ body: { items: [{ id: 'L1', title: 'Work' }] } }),
        'GET /lists/L1/tasks': () => ({ body: { items: [] } }),
      }),
    );
    vi.stubGlobal('fetch', mock.fetchFn);
    const spent: [string, number][] = [];
    const budget: Budget = { ...unlimited, spend: async (email, _now, calls) => void spent.push([email, calls]) };
    await rpc('tools/call', { name: 'plan_day', arguments: { date: '2026-01-05' } }, PROPS, LEGACY, budget);
    expect(mock.requests).toHaveLength(3);
    expect(spent).toEqual([['me@example.com', 2]]);
  });

  it('counts the requests of a call that failed', async () => {
    vi.stubGlobal('fetch', googleMock(() => googleError(500, 'Backend Error', 'backendError')).fetchFn);
    const spent: number[] = [];
    const budget: Budget = { ...unlimited, spend: async (_email, _now, calls) => void spent.push(calls) };
    const { message } = await rpc('tools/call', { name: 'list_task_lists', arguments: {} }, PROPS, LEGACY, budget);
    expect(message.result.isError).toBe(true);
    expect(spent).toEqual([1]);
  });

  it('refuses the call after the one that used the last of the budget', async () => {
    const mock = googleMock(routes({ 'GET /users/@me/lists': () => ({ body: { items: [] } }) }));
    vi.stubGlobal('fetch', mock.fetchFn);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let used = 1499;
    const budget = makeBudget(() => ({
      used: async () => ({ account: used, total: used }),
      add: async (_day, _account, calls) => void (used += calls),
    }));
    const call = () => rpc('tools/call', { name: 'list_task_lists', arguments: {} }, PROPS, LEGACY, budget);
    expect((await call()).message.result.isError).toBeUndefined();
    const { status, message } = await call();
    expect(status).toBe(200);
    expect(message.result.isError).toBe(true);
    expect(message.result.content[0].text).toContain('daily limit of 1500');
    expect(mock.requests).toHaveLength(1);
  });
});
