import { describe, expect, it } from 'vitest';
import { SEPARATOR } from '../src/notes/encoder';
import { toJson } from '../src/tools/dto';
import { ToolError } from '../src/tools/errors';
import { listAccounts, listTaskLists, listTasks, searchTasks } from '../src/tools/read';
import { makeContext } from './context';
import { googleError, googleMock, type RecordedRequest, type Reply, routes } from './google-mock';

const LISTS: Reply = { body: { items: [{ id: 'L1', title: 'Work' }, { id: 'L2', title: 'Home' }] } };
const NOTES = `body text\n\n${SEPARATOR}\nTime: 09:30\nPriority: High`;
const L1: Reply = {
  body: {
    items: [
      { id: 't1', title: 'Café run', notes: NOTES, due: '2026-08-15T00:00:00.000Z', status: 'needsAction' },
      { id: 't2', title: 'Done thing', status: 'completed', parent: 't1' },
    ],
  },
};
const L2: Reply = { body: { items: [{ id: 't3', title: 'Water plants', status: 'needsAction' }] } };

function setup(table: Record<string, (request: RecordedRequest) => Reply>) {
  const mock = googleMock(routes(table));
  return { ctx: makeContext(mock.fetchFn), requests: mock.requests };
}
const all = () =>
  setup({ 'GET /users/@me/lists': () => LISTS, 'GET /lists/L1/tasks': () => L1, 'GET /lists/L2/tasks': () => L2 });
const messageOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ToolError) return error.message;
    throw error;
  }
  throw new Error('did not throw');
};

describe('toJson', () => {
  it('pretty-prints with sorted keys at every level', () => {
    expect(toJson([{ b: 1, a: { d: 1, c: 2 } }])).toBe('[\n  {\n    "a": {\n      "c": 2,\n      "d": 1\n    },\n    "b": 1\n  }\n]');
  });
});

describe('list_accounts', () => {
  it('returns the one signed-in account, with no request to Google', async () => {
    const { ctx, requests } = setup({});
    expect(JSON.parse(await listAccounts({}, ctx))).toEqual([{ email: 'me@example.com', displayName: 'Me', isActive: true }]);
    expect(requests).toHaveLength(0);
  });
});

describe('the account argument', () => {
  it('accepts the signed-in email in any case', async () => {
    const { ctx } = all();
    await expect(listTaskLists({ account: 'ME@Example.com' }, ctx)).resolves.toBeTypeOf('string');
  });

  it('rejects any other value, naming the signed-in email, before any request', async () => {
    const { ctx, requests } = all();
    expect(await messageOf(listTaskLists({ account: 'other@example.com' }, ctx))).toBe(
      "Unknown account 'other@example.com'. Available accounts: me@example.com.",
    );
    expect(requests).toHaveLength(0);
  });
});

describe('list_task_lists', () => {
  it('returns each list id and title', async () => {
    const { ctx } = all();
    expect(JSON.parse(await listTaskLists({}, ctx))).toEqual([
      { id: 'L1', title: 'Work' },
      { id: 'L2', title: 'Home' },
    ]);
  });
});

describe('list_tasks', () => {
  it('shows prose-only notes, a day-only due date, and time and priority as fields', async () => {
    const { ctx } = all();
    expect(JSON.parse(await listTasks({ list_id: 'L1' }, ctx))).toEqual([
      {
        id: 't1',
        title: 'Café run',
        notes: 'body text',
        due: '2026-08-15',
        time: '09:30',
        priority: 'high',
        status: 'needsAction',
        listId: 'L1',
        listTitle: 'Work',
      },
    ]);
  });

  it('leaves out completed tasks unless asked, and asks Google for them only then', async () => {
    const { ctx, requests } = all();
    const tasks = JSON.parse(await listTasks({ list_id: 'L1', include_completed: true }, ctx)) as { id: string; parent?: string }[];
    expect(tasks.map((t) => t.id)).toEqual(['t1', 't2']);
    expect(tasks[1]?.parent).toBe('t1');
    expect(requests.at(-1)?.query.showCompleted).toBe('true');
  });

  it('rejects a list id the account does not have', async () => {
    const { ctx, requests } = all();
    expect(await messageOf(listTasks({ list_id: 'nope' }, ctx))).toBe(
      "No task list with id 'nope' for this account. Call list_task_lists to see available lists.",
    );
    expect(requests.map((r) => r.path)).toEqual(['/users/@me/lists']);
  });

  it('without list_id, returns open tasks from every list, in list order', async () => {
    const { ctx } = all();
    const tasks = JSON.parse(await listTasks({}, ctx)) as { id: string; listTitle: string }[];
    expect(tasks.map((t) => [t.id, t.listTitle])).toEqual([
      ['t1', 'Work'],
      ['t3', 'Home'],
    ]);
  });

  it('fails as a whole when one list fails', async () => {
    const { ctx } = setup({
      'GET /users/@me/lists': () => LISTS,
      'GET /lists/L1/tasks': () => L1,
      'GET /lists/L2/tasks': () => googleError(500, 'Backend Error', 'backendError'),
    });
    await expect(listTasks({}, ctx)).rejects.toThrow('HTTP 500: Backend Error');
  });

  it('gives an untitled task an empty title and still searches it', async () => {
    const { ctx } = setup({
      'GET /users/@me/lists': () => ({ body: { items: [{ id: 'L1', title: 'Work' }] } }),
      'GET /lists/L1/tasks': () => ({ body: { items: [{ id: 'u1', status: 'needsAction' }] } }),
    });
    expect(JSON.parse(await listTasks({ list_id: 'L1' }, ctx))).toEqual([
      { id: 'u1', title: '', status: 'needsAction', listId: 'L1', listTitle: 'Work' },
    ]);
    expect(JSON.parse(await searchTasks({ query: 'anything' }, ctx))).toEqual([]);
  });
});

describe('search_tasks', () => {
  const ids = async (args: Record<string, unknown>) => {
    const { ctx } = all();
    return (JSON.parse(await searchTasks(args, ctx)) as { id: string }[]).map((t) => t.id);
  };

  it('matches the title, ignoring case and diacritics', async () => {
    expect(await ids({ query: 'cafe' })).toEqual(['t1']);
    expect(await ids({ query: 'WATER' })).toEqual(['t3']);
  });

  it('matches the prose', async () => {
    expect(await ids({ query: 'Body Text' })).toEqual(['t1']);
  });

  it('does not match the notes block below the separator', async () => {
    expect(await ids({ query: 'high' })).toEqual([]);
    expect(await ids({ query: 'KiteTasks' })).toEqual([]);
  });

  it('searches completed tasks only when asked', async () => {
    expect(await ids({ query: 'thing' })).toEqual([]);
    expect(await ids({ query: 'thing', include_completed: true })).toEqual(['t2']);
  });

  it('requires a query', async () => {
    const { ctx } = all();
    expect(await messageOf(searchTasks({ query: '' }, ctx))).toBe("The 'query' argument is required for search_tasks.");
  });
});
