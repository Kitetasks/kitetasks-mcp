import { describe, expect, it } from 'vitest';
import { callTool } from '../src/mcp';
import { makeContext } from './context';
import { googleError, googleMock, type RecordedRequest, type Reply, routes } from './google-mock';

function setup(table: Record<string, (request: RecordedRequest) => Reply> = {}) {
  const mock = googleMock(routes(table));
  return { ctx: makeContext(mock.fetchFn), requests: mock.requests };
}
const textOf = (result: Awaited<ReturnType<typeof callTool>>) => {
  const first = result.content[0];
  return first?.type === 'text' ? first.text : '';
};

describe('callTool', () => {
  it('runs a tool called with no arguments', async () => {
    const { ctx } = setup();
    const result = await callTool('list_accounts', undefined, ctx);
    expect(result.isError).toBeUndefined();
    expect(result.content).toHaveLength(1);
    expect(JSON.parse(textOf(result))).toEqual([{ email: 'me@example.com', displayName: 'Me', isActive: true }]);
  });

  it('returns a successful result as one text item', async () => {
    const { ctx } = setup({ 'GET /users/@me/lists': () => ({ body: { items: [{ id: 'L1', title: 'Work' }] } }) });
    const result = await callTool('list_task_lists', {}, ctx);
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe('[\n  {\n    "id": "L1",\n    "title": "Work"\n  }\n]');
  });

  it('rejects an unknown tool, including a name that is a property of every object', async () => {
    const { ctx } = setup();
    for (const name of ['delete_task_list', 'toString', 'constructor']) {
      const result = await callTool(name, {}, ctx);
      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(`Unknown tool: ${name}`);
    }
  });

  it('validates before the handler runs, so a bad call makes no request', async () => {
    const { ctx, requests } = setup();
    const result = await callTool('create_task', { title: 'A', listId: 'L1' }, ctx);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("Unknown parameter 'listId' for create_task.");
    expect(requests).toHaveLength(0);
  });

  it('refuses a tool over the daily budget before it asks Google anything', async () => {
    const { ctx, requests } = setup();
    for (const [name, args] of [
      ['list_task_lists', {}],
      ['create_tasks', { tasks: [{ title: 'A' }] }],
      ['plan_day', {}],
    ] as const) {
      const result = await callTool(name, args, { ...ctx, refusal: async () => 'Over the limit.' });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe('Over the limit.');
    }
    expect(requests).toHaveLength(0);
  });

  it('answers list_accounts over the daily budget, as it asks Google nothing', async () => {
    const { ctx } = setup();
    const result = await callTool('list_accounts', {}, { ...ctx, refusal: async () => 'Over the limit.' });
    expect(result.isError).toBeUndefined();
  });

  it('turns a 401 from Google into a request to reconnect, without retrying', async () => {
    const { ctx, requests } = setup({ 'GET /users/@me/lists': () => googleError(401, 'Invalid Credentials', 'authError') });
    const result = await callTool('list_task_lists', {}, ctx);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('Google rejected the sign-in for me@example.com. Reconnect KiteTasks and try again.');
    expect(requests).toHaveLength(1);
  });

  it('reports a task deleted elsewhere with the Swift text', async () => {
    const task = { id: 't1', etag: '"e1"', title: 'T', status: 'needsAction' };
    const { ctx } = setup({
      'GET /lists/L1/tasks/t1': () => ({ body: task }),
      'PATCH /lists/L1/tasks/t1': () => ({ body: { ...task, deleted: true } }),
    });
    const result = await callTool('update_task', { list_id: 'L1', task_id: 't1', title: 'T2' }, ctx);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('Google Tasks request failed: This task was deleted on another device.');
  });

  it('reports notes that are too long with the Swift text', async () => {
    const { ctx } = setup({ 'GET /users/@me/lists': () => ({ body: { items: [{ id: 'L1', title: 'Work' }] } }) });
    const result = await callTool('create_task', { title: 'A', notes: 'x'.repeat(8193) }, ctx);
    expect(textOf(result)).toBe(
      'These notes are too long for Google Tasks (8193 characters; the limit is 8192). Shorten the note text.',
    );
  });

  it('checks the type of create_tasks.tasks before the handler runs', async () => {
    const { ctx, requests } = setup();
    const result = await callTool('create_tasks', { tasks: 'Buy milk' }, ctx);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("Parameter 'tasks' for create_tasks must be an array, but a string was supplied.");
    expect(requests).toHaveLength(0);
  });

  it('returns a partly failed create_tasks as a result to read, not an error', async () => {
    const { ctx } = setup({
      'GET /users/@me/lists': () => ({ body: { items: [{ id: 'L1', title: 'Work' }] } }),
      'POST /lists/L1/tasks': (request) =>
        (request.body as { title: string }).title === 'Bad'
          ? googleError(400, 'Invalid Value', 'invalid')
          : { body: { id: 'n1', status: 'needsAction', title: 'A' } },
    });
    const result = await callTool('create_tasks', { tasks: [{ title: 'A' }, { title: 'Bad' }] }, ctx);
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(textOf(result))).toMatchObject({ created: 1, failed: 1 });
  });

  it('returns a malformed create_tasks as an error', async () => {
    const { ctx, requests } = setup();
    const result = await callTool('create_tasks', { tasks: [{ title: 'A' }, {}] }, ctx);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("tasks[1]: Missing required parameter 'title' for create_tasks. Nothing was created.");
    expect(requests).toHaveLength(0);
  });
});
