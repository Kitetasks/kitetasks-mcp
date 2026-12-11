import { describe, expect, it } from 'vitest';
import { RemoteDeleteError } from '../src/google/mutations';
import { type GoogleTask, TasksApiError } from '../src/google/tasks-client';
import { NotesTooLongError, SEPARATOR } from '../src/notes/encoder';
import { MAX_BATCH_TASKS } from '../src/tools/catalog';
import { ToolError } from '../src/tools/errors';
import {
  completeTask,
  createTask,
  createTaskList,
  createTasks,
  deleteTask,
  moveTask,
  renameTaskList,
  updateTask,
} from '../src/tools/write';
import { makeContext } from './context';
import { googleError, googleMock, type RecordedRequest, type Reply, routes } from './google-mock';

const LISTS = (): Reply => ({ body: { items: [{ id: 'L1', title: 'Work' }, { id: 'L2', title: 'Home' }] } });
const TAIL = `${SEPARATOR}\nAttachment: f.pdf · https://drive.google.com/file/d/x/view\nLabels: a`;
const STALE = googleError(412, 'Precondition Failed', 'conditionNotMet');

function setup(table: Record<string, (request: RecordedRequest) => Reply>) {
  const mock = googleMock(routes(table));
  return { ctx: makeContext(mock.fetchFn), requests: mock.requests };
}
const calls = (requests: RecordedRequest[]) => requests.map((r) => `${r.method} ${r.path}`);
/** Answers a write with the record plus whatever was sent. A cleared field is left out, as Google leaves it out. */
const applied =
  (record: object) =>
  (request: RecordedRequest): Reply => ({
    body: Object.fromEntries(
      Object.entries({ ...record, ...(request.body as object) }).filter(([, value]) => value !== null),
    ),
  });
const messageOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ToolError) return error.message;
    throw error;
  }
  throw new Error('did not throw');
};

describe('create_task', () => {
  const created = applied({ id: 'new', status: 'needsAction' });

  it('creates in the first list, with the notes built by the merge', async () => {
    const { ctx, requests } = setup({ 'GET /users/@me/lists': LISTS, 'POST /lists/L1/tasks': created });
    const result = await createTask(
      { title: '  Buy milk ', notes: '2%', due: '2026-08-15', time: '09:30', priority: 'high' },
      ctx,
    );
    expect(requests[1]?.body).toEqual({
      title: 'Buy milk',
      notes: `2%\n\n${SEPARATOR}\nTime: 09:30\nPriority: High`,
      due: '2026-08-15T00:00:00.000Z',
    });
    expect(requests[1]?.query).toEqual({});
    expect(JSON.parse(result)).toEqual({
      id: 'new',
      title: 'Buy milk',
      notes: '2%',
      due: '2026-08-15',
      time: '09:30',
      priority: 'high',
      status: 'needsAction',
      listId: 'L1',
      listTitle: 'Work',
    });
  });

  it('drops a time given without a due date, and sends no empty notes', async () => {
    const { ctx, requests } = setup({ 'GET /users/@me/lists': LISTS, 'POST /lists/L1/tasks': created });
    await createTask({ title: 'A', time: '09:30' }, ctx);
    expect(requests[1]?.body).toEqual({ title: 'A' });
  });

  it('creates in the named list, under the named parent', async () => {
    const { ctx, requests } = setup({ 'GET /users/@me/lists': LISTS, 'POST /lists/L2/tasks': created });
    const result = await createTask({ title: 'A', list_id: 'L2', parent: 'p1' }, ctx);
    expect(requests[1]?.query).toEqual({ parent: 'p1' });
    expect(JSON.parse(result).listTitle).toBe('Home');
  });

  it('rejects a list id the account does not have, without writing', async () => {
    const { ctx, requests } = setup({ 'GET /users/@me/lists': LISTS });
    expect(await messageOf(createTask({ title: 'A', list_id: 'nope' }, ctx))).toBe(
      "No task list with id 'nope' for this account. Call list_task_lists to see available lists.",
    );
    expect(requests).toHaveLength(1);
  });

  it('says so when the account has no lists', async () => {
    const { ctx } = setup({ 'GET /users/@me/lists': () => ({ body: {} }) });
    expect(await messageOf(createTask({ title: 'A' }, ctx))).toBe(
      'This account has no task lists yet. Call create_task_list first.',
    );
  });

  it('rejects bad arguments before any request', async () => {
    const { ctx, requests } = setup({});
    expect(await messageOf(createTask({ title: ' ' }, ctx))).toBe("Missing required parameter 'title' for create_task.");
    expect(await messageOf(createTask({ title: 'A', due: '' }, ctx))).toContain("Invalid due date ''");
    expect(await messageOf(createTask({ title: 'A', account: 'x@y.z' }, ctx))).toContain("Unknown account 'x@y.z'");
    expect(requests).toHaveLength(0);
  });

  it('refuses notes that are too long, without writing', async () => {
    const { ctx, requests } = setup({ 'GET /users/@me/lists': LISTS });
    await expect(createTask({ title: 'A', notes: 'x'.repeat(8193) }, ctx)).rejects.toBeInstanceOf(NotesTooLongError);
    expect(requests).toHaveLength(1);
  });
});

describe('create_tasks', () => {
  /** Answers each insert with ids n1, n2, … and whatever was sent. `fail` answers for the titles it names. */
  const inserts = (fail: Record<string, Reply> = {}) => {
    let count = 0;
    return (request: RecordedRequest): Reply => {
      const body = request.body as { title: string };
      const failure = fail[body.title];
      if (failure) return failure;
      count += 1;
      return { body: { id: `n${count}`, status: 'needsAction', ...body, ...(request.query.parent && { parent: request.query.parent }) } };
    };
  };
  const batch = (fail: Record<string, Reply> = {}) =>
    setup({ 'GET /users/@me/lists': LISTS, 'POST /lists/L1/tasks': inserts(fail), 'POST /lists/L2/tasks': inserts(fail) });
  const posts = (requests: RecordedRequest[]) => requests.filter((r) => r.method === 'POST');

  it('creates every task in order, each placed after the one before', async () => {
    const { ctx, requests } = batch();
    const result = JSON.parse(await createTasks({ tasks: [{ title: ' A ' }, { title: 'B' }, { title: 'C' }] }, ctx));
    expect(calls(requests)).toEqual(['GET /users/@me/lists', 'POST /lists/L1/tasks', 'POST /lists/L1/tasks', 'POST /lists/L1/tasks']);
    expect(posts(requests).map((r) => [(r.body as { title: string }).title, r.query])).toEqual([
      ['A', {}],
      ['B', { previous: 'n1' }],
      ['C', { previous: 'n2' }],
    ]);
    expect(result).toEqual({
      created: 3,
      failed: 0,
      results: [
        { index: 0, task: { id: 'n1', title: 'A', status: 'needsAction', listId: 'L1', listTitle: 'Work' } },
        { index: 1, task: { id: 'n2', title: 'B', status: 'needsAction', listId: 'L1', listTitle: 'Work' } },
        { index: 2, task: { id: 'n3', title: 'C', status: 'needsAction', listId: 'L1', listTitle: 'Work' } },
      ],
    });
  });

  it('builds each task as create_task does, in the named list', async () => {
    const { ctx, requests } = batch();
    const result = JSON.parse(
      await createTasks(
        { list_id: 'L2', tasks: [{ title: 'A', notes: '2%', due: '2026-08-15', time: '09:30', priority: 'high' }, { title: 'B', time: '09:30' }] },
        ctx,
      ),
    );
    expect(posts(requests).map((r) => r.path)).toEqual(['/lists/L2/tasks', '/lists/L2/tasks']);
    expect(posts(requests)[0]?.body).toEqual({
      title: 'A',
      notes: `2%\n\n${SEPARATOR}\nTime: 09:30\nPriority: High`,
      due: '2026-08-15T00:00:00.000Z',
    });
    // A time without a due date is dropped, and no empty notes are sent.
    expect(posts(requests)[1]?.body).toEqual({ title: 'B' });
    expect(result.results[0].task).toEqual({
      id: 'n1',
      title: 'A',
      notes: '2%',
      due: '2026-08-15',
      time: '09:30',
      priority: 'high',
      status: 'needsAction',
      listId: 'L2',
      listTitle: 'Home',
    });
  });

  it('creates subtasks under a parent from the same call, each group in its own order', async () => {
    const { ctx, requests } = batch();
    const result = JSON.parse(
      await createTasks(
        {
          tasks: [
            { title: 'P1', ref: 'p1' },
            { title: 'P1a', parent_ref: 'p1' },
            { title: 'P2', ref: 'p2' },
            { title: 'P1b', parent_ref: 'p1', ref: 'x' },
            { title: 'P2a', parent_ref: 'p2' },
            { title: 'E1', parent: 'existing' },
            { title: 'E2', parent: 'existing' },
          ],
        },
        ctx,
      ),
    );
    expect(posts(requests).map((r) => [(r.body as { title: string }).title, r.query])).toEqual([
      ['P1', {}],
      ['P1a', { parent: 'n1' }],
      ['P2', { previous: 'n1' }],
      ['P1b', { parent: 'n1', previous: 'n2' }],
      ['P2a', { parent: 'n3' }],
      ['E1', { parent: 'existing' }],
      ['E2', { parent: 'existing', previous: 'n6' }],
    ]);
    expect(result.created).toBe(7);
    expect(result.results[0]).toMatchObject({ index: 0, ref: 'p1', task: { id: 'n1' } });
    expect(result.results[3]).toMatchObject({ index: 3, ref: 'x', task: { id: 'n4', parent: 'n1' } });
    // The labels are the caller's own: they are never sent to Google.
    expect(JSON.stringify(posts(requests).map((r) => r.body))).not.toContain('ref');
  });

  it('reports a refused item and goes on, skipping only its subtasks', async () => {
    const { ctx, requests } = batch({ Bad: googleError(400, 'Invalid Value', 'invalid') });
    const result = JSON.parse(
      await createTasks(
        {
          tasks: [
            { title: 'A' },
            { title: 'Bad', ref: 'bad' },
            { title: 'Child', parent_ref: 'bad' },
            { title: 'C' },
          ],
        },
        ctx,
      ),
    );
    expect(result).toMatchObject({ created: 2, failed: 2 });
    expect(result.results[1]).toEqual({ index: 1, ref: 'bad', error: 'Google Tasks request failed: HTTP 400: Invalid Value' });
    expect(result.results[2]).toEqual({ index: 2, error: 'Not created, because its parent (tasks[1]) was not created.' });
    // The child was never sent, and C follows the last task that was created.
    expect(posts(requests).map((r) => [(r.body as { title: string }).title, r.query])).toEqual([
      ['A', {}],
      ['Bad', { previous: 'n1' }],
      ['C', { previous: 'n1' }],
    ]);
  });

  it.each([
    ['a rejected sign-in', googleError(401, 'Invalid Credentials', 'authError'), 'Google rejected the sign-in for me@example.com. Reconnect KiteTasks and try again.'],
    ['a used-up quota', googleError(403, 'Quota Exceeded', 'quotaExceeded'), 'Google Tasks request failed: HTTP 403: Quota Exceeded'],
    ['a rate limit', googleError(429, 'Rate Limit Exceeded', 'rateLimitExceeded'), 'Google Tasks request failed: HTTP 429: Rate Limit Exceeded'],
    ['a Google outage', googleError(503, 'Backend Error', 'backendError'), 'Google Tasks request failed: HTTP 503: Backend Error'],
  ])('stops after %s, which every later item would meet too', async (_name, reply, message) => {
    const { ctx, requests } = batch({ B: reply });
    const result = JSON.parse(await createTasks({ tasks: [{ title: 'A' }, { title: 'B' }, { title: 'C' }, { title: 'D', ref: 'd' }] }, ctx));
    expect(posts(requests)).toHaveLength(2);
    expect(result).toMatchObject({ created: 1, failed: 3 });
    expect(result.results[1]).toEqual({ index: 1, error: message });
    expect(result.results[2]).toEqual({ index: 2, error: `Not attempted, because an earlier item failed with: ${message}` });
    expect(result.results[3]).toEqual({ index: 3, ref: 'd', error: `Not attempted, because an earlier item failed with: ${message}` });
  });

  it('stops when Google cannot be reached', async () => {
    let sent = 0;
    const ctx = makeContext(async (input) => {
      if (String(input).includes('/users/@me/lists')) return new Response(JSON.stringify({ items: [{ id: 'L1', title: 'Work' }] }));
      sent += 1;
      throw new TypeError('fetch failed');
    });
    const result = JSON.parse(await createTasks({ tasks: [{ title: 'A' }, { title: 'B' }] }, ctx));
    expect(sent).toBe(1);
    expect(result).toMatchObject({ created: 0, failed: 2 });
    expect(result.results[0].error).toBe('Google Tasks request failed: Could not reach Google Tasks. Try again.');
  });

  it('takes the limit and refuses one more, without any request', async () => {
    const many = (count: number) => Array.from({ length: count }, (_, i) => ({ title: `T${i}` }));
    const full = batch();
    expect(JSON.parse(await createTasks({ tasks: many(MAX_BATCH_TASKS) }, full.ctx)).created).toBe(MAX_BATCH_TASKS);
    // Everything Google is asked in one call: what a Worker's subrequest limit counts.
    expect(full.requests).toHaveLength(MAX_BATCH_TASKS + 1);

    const over = batch();
    expect(await messageOf(createTasks({ tasks: many(MAX_BATCH_TASKS + 1) }, over.ctx))).toBe(
      `create_tasks takes at most ${MAX_BATCH_TASKS} tasks per call, but ${MAX_BATCH_TASKS + 1} were supplied. Split them across several calls. Nothing was created.`,
    );
    expect(over.requests).toHaveLength(0);
  });

  it.each<[string, unknown, string]>([
    ['no tasks argument', {}, "Missing required parameter 'tasks' for create_tasks. Pass at least one task."],
    ['an empty array', { tasks: [] }, "Missing required parameter 'tasks' for create_tasks. Pass at least one task."],
    ['an entry that is not an object', { tasks: [{ title: 'A' }, 'B'] }, 'tasks[1]: Each entry of tasks must be an object with at least a title. Nothing was created.'],
    ['a missing title', { tasks: [{ title: 'A' }, { notes: 'x' }] }, "tasks[1]: Missing required parameter 'title' for create_tasks. Nothing was created."],
    [
      'a misspelled field',
      { tasks: [{ title: 'A', parentRef: 'p' }] },
      "tasks[0]: Unknown parameter 'parentRef' for create_tasks. Valid parameters: due, notes, parent, parent_ref, priority, ref, time, title. Nothing was created.",
    ],
    [
      'a field of the wrong type',
      { tasks: [{ title: 'A', ref: 7 }] },
      "tasks[0]: Parameter 'ref' for create_tasks must be a string, but an integer was supplied. Re-send the argument with the right type — do not assume the call took effect. Nothing was created.",
    ],
    ['a bad due date', { tasks: [{ title: 'A' }, { title: 'B' }, { title: 'C', due: 'tomorrow' }] }, "tasks[2]: Invalid due date 'tomorrow'. Expected an ISO-8601 date in YYYY-MM-DD format, e.g. \"2026-08-15\" — no time component. Nothing was created."],
    [
      'notes that are too long',
      { tasks: [{ title: 'A', notes: 'x'.repeat(8193) }] },
      'tasks[0]: These notes are too long for Google Tasks (8193 characters; the limit is 8192). Shorten the note text. Nothing was created.',
    ],
    ['an empty ref', { tasks: [{ title: 'A', ref: '' }] }, "tasks[0]: 'ref' cannot be empty. Omit it when the item needs no label. Nothing was created."],
    ['a ref used twice', { tasks: [{ title: 'A', ref: 'a' }, { title: 'B', ref: 'a' }] }, "tasks[1]: ref 'a' is already used by tasks[0]. Nothing was created."],
    [
      'a parent_ref with no such ref',
      { tasks: [{ title: 'A', parent_ref: 'nope' }] },
      "tasks[0]: parent_ref 'nope' does not match the ref of an earlier item. List a parent before its subtasks. Nothing was created.",
    ],
    [
      'a parent listed after its subtask',
      { tasks: [{ title: 'Child', parent_ref: 'p' }, { title: 'P', ref: 'p' }] },
      "tasks[0]: parent_ref 'p' does not match the ref of an earlier item. List a parent before its subtasks. Nothing was created.",
    ],
    [
      'an item that names itself',
      { tasks: [{ title: 'A', ref: 'a', parent_ref: 'a' }] },
      "tasks[0]: parent_ref 'a' does not match the ref of an earlier item. List a parent before its subtasks. Nothing was created.",
    ],
    [
      'a subtask of a subtask from this call',
      { tasks: [{ title: 'P', ref: 'p' }, { title: 'C', ref: 'c', parent_ref: 'p' }, { title: 'G', parent_ref: 'c' }] },
      "tasks[2]: parent_ref 'c' names a subtask, and a subtask cannot have subtasks. Nothing was created.",
    ],
    [
      'a subtask of a subtask of an existing task',
      { tasks: [{ title: 'C', ref: 'c', parent: 'existing' }, { title: 'G', parent_ref: 'c' }] },
      "tasks[1]: parent_ref 'c' names a subtask, and a subtask cannot have subtasks. Nothing was created.",
    ],
    ['both kinds of parent', { tasks: [{ title: 'P', ref: 'p' }, { title: 'C', parent: 'x', parent_ref: 'p' }] }, "tasks[1]: Pass either 'parent' or 'parent_ref', not both. Nothing was created."],
    ['another account', { account: 'x@y.z', tasks: [{ title: 'A' }] }, "Unknown account 'x@y.z'. Available accounts: me@example.com."],
  ])('refuses %s before any request', async (_name, args, message) => {
    const { ctx, requests } = batch();
    expect(await messageOf(createTasks(args as Record<string, unknown>, ctx))).toBe(message);
    expect(requests).toHaveLength(0);
  });

  it('rejects a list the account does not have, without writing', async () => {
    const { ctx, requests } = batch();
    expect(await messageOf(createTasks({ list_id: 'nope', tasks: [{ title: 'A' }] }, ctx))).toBe(
      "No task list with id 'nope' for this account. Call list_task_lists to see available lists.",
    );
    expect(calls(requests)).toEqual(['GET /users/@me/lists']);
  });
});

describe('update_task', () => {
  const T: GoogleTask = { id: 't1', etag: '"e1"', title: 'T', status: 'needsAction', notes: `old\n\n${TAIL}` };
  const one = (record: GoogleTask, extra: Record<string, (request: RecordedRequest) => Reply> = {}) =>
    setup({
      'GET /lists/L1/tasks/t1': () => ({ body: record }),
      'PATCH /lists/L1/tasks/t1': applied(record),
      'GET /users/@me/lists': LISTS,
      ...extra,
    });
  const ARGS = { list_id: 'L1', task_id: 't1' };

  it('replaces the prose and keeps the attachments and labels', async () => {
    const { ctx, requests } = one(T);
    const result = await updateTask({ ...ARGS, notes: 'new' }, ctx);
    expect(calls(requests)).toEqual(['GET /lists/L1/tasks/t1', 'PATCH /lists/L1/tasks/t1', 'GET /users/@me/lists']);
    expect(requests[1]?.body).toEqual({ notes: `new\n\n${TAIL}` });
    expect(requests[1]?.headers['if-match']).toBe('"e1"');
    expect(JSON.parse(result)).toMatchObject({ id: 't1', notes: 'new', listId: 'L1', listTitle: 'Work' });
  });

  it('clears only the prose when notes is null', async () => {
    const { ctx, requests } = one(T);
    await updateTask({ ...ARGS, notes: null }, ctx);
    expect(requests[1]?.body).toEqual({ notes: TAIL });
  });

  it('does not send notes when the call did not touch them', async () => {
    const { ctx, requests } = one(T);
    await updateTask({ ...ARGS, title: 'T2' }, ctx);
    expect(requests[1]?.body).toEqual({ title: 'T2' });
  });

  it('writes nothing when every field is restated', async () => {
    const { ctx, requests } = one({ ...T, due: '2026-08-15T00:00:00.000Z', notes: 'p\n\n==== kitetasks ====\npriority: low' });
    await updateTask({ ...ARGS, title: 'T', due: '2026-08-15', status: 'needsAction' }, ctx);
    expect(calls(requests)).toEqual(['GET /lists/L1/tasks/t1', 'GET /users/@me/lists']);
  });

  it('clearing the due date also drops the time', async () => {
    const record = { ...T, due: '2026-08-15T00:00:00.000Z', notes: `p\n\n${SEPARATOR}\nTime: 09:30\nPriority: Low` };
    const { ctx, requests } = one(record);
    await updateTask({ ...ARGS, due: '' }, ctx);
    expect(requests[1]?.body).toEqual({ due: null, notes: `p\n\n${SEPARATOR}\nPriority: Low` });
  });

  it('sets a priority and a time on a task that has a due date', async () => {
    const { ctx, requests } = one({ ...T, due: '2026-08-15T00:00:00.000Z', notes: 'p' });
    await updateTask({ ...ARGS, priority: 'urgent', time: '7:05' }, ctx);
    expect(requests[1]?.body).toEqual({ notes: `p\n\n${SEPARATOR}\nTime: 07:05\nPriority: Urgent` });
  });

  it('stops at a task deleted elsewhere before the cascade or any write', async () => {
    const tomb = { ...T, deleted: true };
    const child: GoogleTask = { id: 'c1', etag: '"c1e"', title: 'First', status: 'needsAction', parent: 't1' };
    const { ctx, requests } = one(tomb, {
      'GET /lists/L1/tasks': () => ({ body: { items: [tomb, child] } }),
      'PATCH /lists/L1/tasks/c1': applied(child),
    });
    await expect(updateTask({ ...ARGS, status: 'completed' }, ctx)).rejects.toBeInstanceOf(RemoteDeleteError);
    expect(requests.filter((r) => r.method === 'PATCH')).toEqual([]);
  });

  it('rejects a blank title before any request', async () => {
    const { ctx, requests } = one(T);
    expect(await messageOf(updateTask({ ...ARGS, title: '  ' }, ctx))).toBe(
      "The 'title' parameter for update_task cannot be empty. Omit it to leave the title unchanged.",
    );
    expect(requests).toHaveLength(0);
  });

  it('completing a top-level task completes its open children first', async () => {
    const children = [
      T,
      { id: 'c1', etag: '"c1e"', title: 'First', status: 'needsAction', parent: 't1' },
      { id: 'c2', title: 'Second', status: 'completed', parent: 't1' },
      { id: 'x', title: 'Unrelated', status: 'needsAction', parent: 'zz' },
    ];
    const { ctx, requests } = one(T, {
      'GET /lists/L1/tasks': () => ({ body: { items: children } }),
      'PATCH /lists/L1/tasks/c1': applied(children[1] as object),
    });
    await updateTask({ ...ARGS, status: 'completed' }, ctx);
    expect(calls(requests)).toEqual([
      'GET /lists/L1/tasks/t1',
      'GET /lists/L1/tasks',
      'PATCH /lists/L1/tasks/c1',
      'PATCH /lists/L1/tasks/t1',
      'GET /users/@me/lists',
    ]);
    expect(requests[2]?.body).toEqual({ status: 'completed' });
    expect(requests[2]?.headers['if-match']).toBe('"c1e"');
    expect(requests[3]?.body).toEqual({ status: 'completed' });
  });

  it('reopening does not cascade', async () => {
    const { ctx, requests } = one({ ...T, status: 'completed' });
    await updateTask({ ...ARGS, status: 'needsAction' }, ctx);
    expect(calls(requests)).toEqual(['GET /lists/L1/tasks/t1', 'PATCH /lists/L1/tasks/t1', 'GET /users/@me/lists']);
  });

  it('refuses notes that are too long before completing any child', async () => {
    const children = [
      T,
      { id: 'c1', etag: '"c1e"', title: 'First', status: 'needsAction', parent: 't1' },
    ];
    const { ctx, requests } = one(T, {
      'GET /lists/L1/tasks': () => ({ body: { items: children } }),
      'PATCH /lists/L1/tasks/c1': applied(children[1] as object),
      'PATCH /lists/L1/tasks/t1': applied(T),
    });
    await expect(updateTask({ ...ARGS, status: 'completed', notes: 'x'.repeat(8193) }, ctx)).rejects.toBeInstanceOf(NotesTooLongError);
    expect(calls(requests)).toEqual(['GET /lists/L1/tasks/t1']);
  });

  it('on a stale etag, merges the change onto the notes the other writer left', async () => {
    const mine = { ...T, notes: 'mine' };
    const theirs = { ...T, etag: '"e2"', notes: `theirs\n\n${SEPARATOR}\nLabels: x` };
    let reads = 0;
    let writes = 0;
    const { ctx, requests } = setup({
      'GET /lists/L1/tasks/t1': () => ({ body: (reads += 1) === 1 ? mine : theirs }),
      'PATCH /lists/L1/tasks/t1': (request) => ((writes += 1) === 1 ? STALE : applied(theirs)(request)),
      'GET /users/@me/lists': LISTS,
    });
    await updateTask({ ...ARGS, priority: 'high' }, ctx);
    const patches = requests.filter((r) => r.method === 'PATCH');
    expect(patches[0]?.body).toEqual({ notes: `mine\n\n${SEPARATOR}\nPriority: High` });
    expect(patches[1]?.body).toEqual({ notes: `theirs\n\n${SEPARATOR}\nLabels: x\nPriority: High` });
    expect(patches[1]?.headers['if-match']).toBe('"e2"');
  });

  it('still succeeds, with the list id as its title, when the title lookup fails', async () => {
    const { ctx } = one(T, { 'GET /users/@me/lists': () => googleError(500, 'Backend Error', 'backendError') });
    expect(JSON.parse(await updateTask({ ...ARGS, title: 'T2' }, ctx))).toMatchObject({ title: 'T2', listTitle: 'L1' });
  });
});

describe('complete_task', () => {
  const parent: GoogleTask = { id: 't1', etag: '"e1"', title: 'T', status: 'needsAction' };
  const child: GoogleTask = { id: 'c1', etag: '"c1e"', title: 'First', status: 'needsAction', parent: 't1' };
  const ARGS = { list_id: 'L1', task_id: 't1' };
  const board = (items: GoogleTask[], extra: Record<string, (request: RecordedRequest) => Reply> = {}) =>
    setup({
      'GET /lists/L1/tasks': () => ({ body: { items } }),
      'PATCH /lists/L1/tasks/t1': applied(parent),
      'PATCH /lists/L1/tasks/c1': applied(child),
      'GET /users/@me/lists': LISTS,
      ...extra,
    });

  it('completes open children first, then the task, each under its own etag', async () => {
    const { ctx, requests } = board([parent, child]);
    const result = await completeTask(ARGS, ctx);
    expect(calls(requests)).toEqual([
      'GET /lists/L1/tasks',
      'PATCH /lists/L1/tasks/c1',
      'PATCH /lists/L1/tasks/t1',
      'GET /users/@me/lists',
    ]);
    expect(requests[0]?.query.showCompleted).toBe('true');
    expect(requests[1]?.headers['if-match']).toBe('"c1e"');
    expect(requests[2]?.body).toEqual({ status: 'completed' });
    expect(JSON.parse(result)).toMatchObject({ id: 't1', status: 'completed', listTitle: 'Work' });
  });

  it('writes nothing for a task that is already completed', async () => {
    const { ctx, requests } = board([{ ...parent, status: 'completed' }, child]);
    const result = await completeTask(ARGS, ctx);
    expect(calls(requests)).toEqual(['GET /lists/L1/tasks', 'GET /users/@me/lists']);
    expect(JSON.parse(result).status).toBe('completed');
  });

  it('does not cascade from a subtask', async () => {
    const { ctx, requests } = board([parent, child]);
    await completeTask({ list_id: 'L1', task_id: 'c1' }, ctx);
    expect(calls(requests)).toEqual(['GET /lists/L1/tasks', 'PATCH /lists/L1/tasks/c1', 'GET /users/@me/lists']);
  });

  it('skips a child deleted elsewhere and still completes the task', async () => {
    const { ctx, requests } = board([parent, child], {
      'PATCH /lists/L1/tasks/c1': () => ({ body: { ...child, deleted: true } }),
    });
    await expect(completeTask(ARGS, ctx)).resolves.toBeTypeOf('string');
    expect(calls(requests)).toContain('PATCH /lists/L1/tasks/t1');
  });

  it('stops before the task when a child fails for any other reason', async () => {
    const { ctx, requests } = board([parent, child], {
      'PATCH /lists/L1/tasks/c1': () => googleError(500, 'Backend Error', 'backendError'),
    });
    await expect(completeTask(ARGS, ctx)).rejects.toBeInstanceOf(TasksApiError);
    expect(calls(requests)).not.toContain('PATCH /lists/L1/tasks/t1');
  });

  it('falls back to reading the task itself, and says so when it does not exist', async () => {
    const found = board([], { 'GET /lists/L1/tasks/t1': () => ({ body: parent }) });
    await completeTask(ARGS, found.ctx);
    expect(calls(found.requests)).toContain('PATCH /lists/L1/tasks/t1');

    const missing = board([], { 'GET /lists/L1/tasks/t1': () => googleError(404, 'Task not found.', 'notFound') });
    expect(await messageOf(completeTask(ARGS, missing.ctx))).toBe(
      "No task with id 't1' in list 'L1'. Call list_tasks to see the tasks in this list.",
    );
  });

  it.each([
    ['in the list', (tomb: GoogleTask) => board([tomb, child])],
    [
      'by the fallback read',
      (tomb: GoogleTask) => board([child], { 'GET /lists/L1/tasks/t1': () => ({ body: tomb }) }),
    ],
  ])('stops at a task deleted elsewhere, found %s, before writing anything', async (_name, make) => {
    const { ctx, requests } = make({ ...parent, deleted: true });
    await expect(completeTask(ARGS, ctx)).rejects.toBeInstanceOf(RemoteDeleteError);
    expect(requests.filter((r) => r.method === 'PATCH')).toEqual([]);
  });

  it('reports a failed fallback lookup as the failure, not as a missing task', async () => {
    const dead = board([], {
      'GET /lists/L1/tasks/t1': () => googleError(401, 'Invalid Credentials', 'authError'),
    });
    const error = await completeTask(ARGS, dead.ctx).then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(TasksApiError);
    expect(error).not.toBeInstanceOf(ToolError);
    expect((error as TasksApiError).status).toBe(401);
  });
});

describe('delete_task', () => {
  const items: GoogleTask[] = [
    { id: 't1', title: 'T', status: 'needsAction' },
    { id: 'c1', title: 'First', status: 'needsAction', parent: 't1' },
    { id: 'c2', title: 'Second', status: 'completed', parent: 't1' },
    { id: 'x', title: 'Unrelated', status: 'needsAction' },
  ];
  const ARGS = { list_id: 'L1', task_id: 't1' };
  const GONE = (): Reply => ({ status: 204 });
  const BROKEN = (): Reply => googleError(500, 'Backend Error', 'backendError');
  const board = (extra: Record<string, (request: RecordedRequest) => Reply> = {}, tasks = items) =>
    setup({
      'GET /lists/L1/tasks': () => ({ body: { items: tasks } }),
      'DELETE /lists/L1/tasks/t1': GONE,
      'DELETE /lists/L1/tasks/c1': GONE,
      'DELETE /lists/L1/tasks/c2': GONE,
      ...extra,
    });

  it('deletes the direct children, completed ones included, then the task', async () => {
    const { ctx, requests } = board();
    expect(await deleteTask(ARGS, ctx)).toBe("Deleted task 't1'. Also deleted 2 subtasks.");
    expect(requests[0]?.query.showCompleted).toBe('true');
    expect(calls(requests).slice(1).sort()).toEqual([
      'DELETE /lists/L1/tasks/c1',
      'DELETE /lists/L1/tasks/c2',
      'DELETE /lists/L1/tasks/t1',
    ]);
    expect(calls(requests).at(-1)).toBe('DELETE /lists/L1/tasks/t1');
    expect(requests.every((r) => r.headers['if-match'] === undefined)).toBe(true);
  });

  it('says only that the task was deleted when it had no children', async () => {
    const { ctx } = board({}, [items[0] as GoogleTask]);
    expect(await deleteTask(ARGS, ctx)).toBe("Deleted task 't1'.");
  });

  it('counts one subtask in the singular', async () => {
    const { ctx } = board({}, items.slice(0, 2));
    expect(await deleteTask(ARGS, ctx)).toBe("Deleted task 't1'. Also deleted 1 subtask.");
  });

  it('names a child that could not be deleted, and still deletes the task', async () => {
    const { ctx, requests } = board({ 'DELETE /lists/L1/tasks/c2': BROKEN });
    expect(await deleteTask(ARGS, ctx)).toBe(
      "Deleted task 't1'. Also deleted 1 subtask. These subtasks could not be deleted and are now orphaned: Second.",
    );
    expect(calls(requests)).toContain('DELETE /lists/L1/tasks/t1');
  });

  it('says what is already gone when the task itself cannot be deleted', async () => {
    const { ctx } = board({ 'DELETE /lists/L1/tasks/t1': BROKEN });
    expect(await messageOf(deleteTask(ARGS, ctx))).toBe(
      'Google Tasks request failed: HTTP 500: Backend Error The task itself was NOT deleted, but 2 of its subtasks were already permanently deleted and cannot be recovered.',
    );
  });

  it('lets the failure through when nothing was deleted', async () => {
    const { ctx } = board({ 'DELETE /lists/L1/tasks/t1': BROKEN }, [items[0] as GoogleTask]);
    await expect(deleteTask(ARGS, ctx)).rejects.toBeInstanceOf(TasksApiError);
  });
});

describe('move_task', () => {
  const T: GoogleTask = { id: 't1', title: 'T', status: 'needsAction', parent: 'p1' };
  const moved = (id: string) => (): Reply => ({ body: { id, title: id === 't1' ? 'T' : id, status: 'needsAction' } });
  const ARGS = { list_id: 'L1', task_id: 't1' };
  const sameList = () =>
    setup({
      'GET /lists/L1/tasks/t1': () => ({ body: T }),
      'POST /lists/L1/tasks/t1/move': moved('t1'),
      'GET /users/@me/lists': LISTS,
    });

  it('in the same list, an omitted parent keeps the current one', async () => {
    const { ctx, requests } = sameList();
    const result = await moveTask(ARGS, ctx);
    expect(calls(requests)).toEqual(['GET /lists/L1/tasks/t1', 'POST /lists/L1/tasks/t1/move', 'GET /users/@me/lists']);
    expect(requests[1]?.query).toEqual({ parent: 'p1' });
    expect(requests[1]?.headers['if-match']).toBeUndefined();
    expect(JSON.parse(result)).toMatchObject({ id: 't1', listId: 'L1', listTitle: 'Work' });
  });

  it('in the same list, a null parent makes the task top-level', async () => {
    const { ctx, requests } = sameList();
    await moveTask({ ...ARGS, parent: null, previous: 's1' }, ctx);
    expect(requests[1]?.query).toEqual({ previous: 's1' });
  });

  it('naming the current list as the destination is still a same-list move', async () => {
    const { ctx, requests } = sameList();
    await moveTask({ ...ARGS, destination_list_id: 'L1' }, ctx);
    expect(requests[1]?.query).toEqual({ parent: 'p1', destinationTasklist: 'L1' });
  });

  const family: GoogleTask[] = [
    { id: 't1', title: 'T', status: 'needsAction' },
    { id: 'c1', title: 'First', status: 'needsAction', parent: 't1' },
    { id: 'c2', title: 'Second', status: 'completed', parent: 't1' },
    { id: 'c3', title: 'Third', status: 'needsAction', parent: 't1' },
  ];
  const crossList = (extra: Record<string, (request: RecordedRequest) => Reply> = {}) =>
    setup({
      'GET /lists/L1/tasks': () => ({ body: { items: family } }),
      'GET /lists/L1/tasks/t1': () => ({ body: { ...T } }),
      'POST /lists/L1/tasks/t1/move': moved('t1'),
      'POST /lists/L1/tasks/c1/move': moved('c1'),
      'POST /lists/L1/tasks/c2/move': moved('c2'),
      'POST /lists/L1/tasks/c3/move': moved('c3'),
      'GET /users/@me/lists': LISTS,
      ...extra,
    });
  const CROSS = { ...ARGS, destination_list_id: 'L2' };
  const moveOf = (requests: RecordedRequest[], id: string) =>
    requests.find((r) => r.path === `/lists/L1/tasks/${id}/move`)?.query;

  it('to another list, lands top-level and brings its children in order', async () => {
    const { ctx, requests } = crossList();
    const result = await moveTask(CROSS, ctx);
    expect(calls(requests)).toEqual([
      'GET /lists/L1/tasks',
      'GET /lists/L1/tasks/t1',
      'POST /lists/L1/tasks/t1/move',
      'POST /lists/L1/tasks/c1/move',
      'POST /lists/L1/tasks/c2/move',
      'POST /lists/L1/tasks/c3/move',
      'GET /users/@me/lists',
    ]);
    // The old list's parent id means nothing in the new list.
    expect(moveOf(requests, 't1')).toEqual({ destinationTasklist: 'L2' });
    expect(moveOf(requests, 'c1')).toEqual({ parent: 't1', destinationTasklist: 'L2' });
    // A completed child moves unanchored; Google rejects `previous` for it.
    expect(moveOf(requests, 'c2')).toEqual({ parent: 't1', destinationTasklist: 'L2' });
    expect(moveOf(requests, 'c3')).toEqual({ parent: 't1', previous: 'c1', destinationTasklist: 'L2' });
    expect(JSON.parse(result)).toMatchObject({ id: 't1', listId: 'L2', listTitle: 'Home' });
  });

  it('to another list, an explicit parent is passed through', async () => {
    const { ctx, requests } = crossList();
    await moveTask({ ...CROSS, parent: 'dest-parent' }, ctx);
    expect(moveOf(requests, 't1')).toEqual({ parent: 'dest-parent', destinationTasklist: 'L2' });
  });

  it('treats a 404 on a child as already carried, and keeps the chain', async () => {
    const { ctx, requests } = crossList({
      'POST /lists/L1/tasks/c1/move': () => googleError(404, 'Task not found.', 'notFound'),
    });
    await expect(moveTask(CROSS, ctx)).resolves.toBeTypeOf('string');
    expect(moveOf(requests, 'c3')).toEqual({ parent: 't1', previous: 'c1', destinationTasklist: 'L2' });
  });

  it('names a child that could not be moved, and does not anchor the next one to it', async () => {
    const { ctx, requests } = crossList({
      'POST /lists/L1/tasks/c1/move': () => googleError(500, 'Backend Error', 'backendError'),
    });
    expect(await messageOf(moveTask(CROSS, ctx))).toBe(
      "Moved 'T' to 'Home', but these subtasks could not be moved and are now orphaned: First.",
    );
    expect(moveOf(requests, 'c3')).toEqual({ parent: 't1', destinationTasklist: 'L2' });
  });

  it('to another list, chains the children in position order, not the order Google lists them', async () => {
    const { ctx, requests } = crossList({
      'GET /lists/L1/tasks': () => ({
        body: {
          items: [
            { id: 't1', title: 'T', status: 'needsAction' },
            { id: 'c1', title: 'First', status: 'needsAction', parent: 't1', position: '00000000000000000001' },
            { id: 'c3', title: 'Third', status: 'needsAction', parent: 't1', position: '00000000000000000000' },
          ],
        },
      }),
    });
    await moveTask(CROSS, ctx);
    expect(calls(requests)).toEqual([
      'GET /lists/L1/tasks',
      'GET /lists/L1/tasks/t1',
      'POST /lists/L1/tasks/t1/move',
      'POST /lists/L1/tasks/c3/move',
      'POST /lists/L1/tasks/c1/move',
      'GET /users/@me/lists',
    ]);
    expect(moveOf(requests, 'c3')).toEqual({ parent: 't1', destinationTasklist: 'L2' });
    expect(moveOf(requests, 'c1')).toEqual({ parent: 't1', previous: 'c3', destinationTasklist: 'L2' });
  });
});

describe('create_task_list and rename_task_list', () => {
  it('creates a list with the trimmed title', async () => {
    const { ctx, requests } = setup({ 'POST /users/@me/lists': () => ({ body: { id: 'L9', title: 'Errands', etag: '"x"' } }) });
    expect(JSON.parse(await createTaskList({ title: ' Errands ' }, ctx))).toEqual({ id: 'L9', title: 'Errands' });
    expect(requests[0]?.body).toEqual({ title: 'Errands' });
    expect(requests[0]?.headers['if-match']).toBeUndefined();
  });

  it('renames a list', async () => {
    const { ctx, requests } = setup({ 'PATCH /users/@me/lists/L1': () => ({ body: { id: 'L1', title: 'Office' } }) });
    expect(JSON.parse(await renameTaskList({ list_id: 'L1', title: 'Office' }, ctx))).toEqual({ id: 'L1', title: 'Office' });
    expect(requests[0]?.body).toEqual({ title: 'Office' });
  });

  it('requires their arguments', async () => {
    const { ctx, requests } = setup({});
    expect(await messageOf(createTaskList({}, ctx))).toBe("Missing required parameter 'title' for create_task_list.");
    expect(await messageOf(renameTaskList({ title: 'A' }, ctx))).toBe(
      "Missing required parameter 'list_id' for rename_task_list.",
    );
    expect(requests).toHaveLength(0);
  });
});
