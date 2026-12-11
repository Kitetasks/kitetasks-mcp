import { describe, expect, it } from 'vitest';
import type { FetchFn } from '../src/env';
import { InvalidIdError, NetworkError, TasksApiError, TasksClient } from '../src/google/tasks-client';
import { googleError, googleMock, routes } from './google-mock';

const caught = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('did not throw');
};

describe('TasksClient', () => {
  it('sends the bearer token, and a JSON content type only with a body', async () => {
    const { fetchFn, requests } = googleMock(() => ({ body: { id: 'L1', title: 'Work' } }));
    const client = new TasksClient('tok', fetchFn);
    await client.listTaskLists();
    await client.insertTaskList('Work');
    expect(requests[0]?.headers.authorization).toBe('Bearer tok');
    expect(requests[0]?.headers['content-type']).toBeUndefined();
    expect(requests[1]?.headers['content-type']).toBe('application/json');
    expect(requests[1]).toMatchObject({ method: 'POST', path: '/users/@me/lists', body: { title: 'Work' } });
  });

  it('follows nextPageToken for task lists', async () => {
    const { fetchFn, requests } = googleMock((request) =>
      request.query.pageToken === 't2'
        ? { body: { items: [{ id: 'b', title: 'B' }] } }
        : { body: { items: [{ id: 'a', title: 'A' }], nextPageToken: 't2' } },
    );
    expect(await new TasksClient('tok', fetchFn).listTaskLists()).toEqual([
      { id: 'a', title: 'A' },
      { id: 'b', title: 'B' },
    ]);
    expect(requests.map((r) => r.query)).toEqual([{ maxResults: '100' }, { maxResults: '100', pageToken: 't2' }]);
  });

  it('returns an empty array when Google omits items', async () => {
    const { fetchFn } = googleMock(() => ({ body: { kind: 'tasks#tasks' } }));
    const client = new TasksClient('tok', fetchFn);
    expect(await client.listTasks('L1')).toEqual([]);
    expect(await client.listTaskLists()).toEqual([]);
  });

  it('asks for hidden and completed tasks only when they are wanted', async () => {
    const { fetchFn, requests } = googleMock(() => ({ body: { items: [] } }));
    const client = new TasksClient('tok', fetchFn);
    await client.listTasks('L1');
    await client.listTasks('L1', { includeCompleted: true });
    expect(requests[0]).toMatchObject({ path: '/lists/L1/tasks', query: { showAssigned: 'true', maxResults: '100' } });
    expect(requests[1]?.query).toEqual({
      showAssigned: 'true',
      maxResults: '100',
      showHidden: 'true',
      showCompleted: 'true',
    });
  });

  it('percent-encodes each id as one path segment', async () => {
    const { fetchFn, requests } = googleMock(() => ({ body: { id: 'x', status: 'needsAction' } }));
    await new TasksClient('tok', fetchFn).getTask('a/b c', 'x?y#z');
    expect(requests[0]?.path).toBe('/lists/a%2Fb%20c/tasks/x%3Fy%23z');
  });

  it.each(['', '.', '..'])('refuses the id %j before any request', async (id) => {
    const { fetchFn, requests } = googleMock(() => ({ body: {} }));
    const error = await caught(new TasksClient('tok', fetchFn).getTask('L1', id));
    expect(error).toBeInstanceOf(InvalidIdError);
    expect((error as Error).message).toBe(`Could not build a valid request URL from '${id}'.`);
    expect(requests).toHaveLength(0);
  });

  it('inserts a task, with the parent in the query', async () => {
    const { fetchFn, requests } = googleMock(() => ({ body: { id: 't1', status: 'needsAction' } }));
    await new TasksClient('tok', fetchFn).insertTask('L1', { title: 'A', due: '2026-08-15T00:00:00.000Z' }, 'p1');
    expect(requests[0]).toMatchObject({
      method: 'POST',
      path: '/lists/L1/tasks',
      query: { parent: 'p1' },
      body: { title: 'A', due: '2026-08-15T00:00:00.000Z' },
    });
  });

  it('inserts a task after a sibling, and names neither when neither is given', async () => {
    const { fetchFn, requests } = googleMock(() => ({ body: { id: 't1', status: 'needsAction' } }));
    const client = new TasksClient('tok', fetchFn);
    await client.insertTask('L1', { title: 'A' }, 'p1', 's1');
    await client.insertTask('L1', { title: 'B' }, undefined, 's1');
    await client.insertTask('L1', { title: 'C' });
    expect(requests.map((r) => r.query)).toEqual([{ parent: 'p1', previous: 's1' }, { previous: 's1' }, {}]);
  });

  it('patches with If-Match, and sends a cleared field as null', async () => {
    const { fetchFn, requests } = googleMock(() => ({ body: { id: 't1', status: 'needsAction' } }));
    const client = new TasksClient('tok', fetchFn);
    await client.patchTask('L1', 't1', { due: null, title: 'B' }, '"e1"');
    await client.patchTask('L1', 't1', { title: 'C' });
    expect(requests[0]).toMatchObject({ method: 'PATCH', path: '/lists/L1/tasks/t1', body: { due: null, title: 'B' } });
    expect(requests[0]?.headers['if-match']).toBe('"e1"');
    expect(requests[1]?.headers['if-match']).toBeUndefined();
  });

  it('moves with only the parameters given', async () => {
    const { fetchFn, requests } = googleMock(() => ({ body: { id: 't1', status: 'needsAction' } }));
    const client = new TasksClient('tok', fetchFn);
    await client.moveTask('L1', 't1', {});
    await client.moveTask('L1', 't1', { parent: 'p', previous: 's', destinationTasklist: 'L2' });
    expect(requests[0]).toMatchObject({ method: 'POST', path: '/lists/L1/tasks/t1/move', query: {} });
    expect(requests[1]?.query).toEqual({ parent: 'p', previous: 's', destinationTasklist: 'L2' });
  });

  it('deletes, and accepts an empty 204', async () => {
    const { fetchFn, requests } = googleMock(() => ({ status: 204 }));
    await expect(new TasksClient('tok', fetchFn).deleteTask('L1', 't1')).resolves.toBeUndefined();
    expect(requests[0]).toMatchObject({ method: 'DELETE', path: '/lists/L1/tasks/t1' });
  });

  it("throws TasksApiError with the status, Google's reason and the Swift text", async () => {
    const { fetchFn } = googleMock(() => googleError(404, 'Task not found.', 'notFound'));
    const error = (await caught(new TasksClient('tok', fetchFn).getTask('L1', 't1'))) as TasksApiError;
    expect(error).toBeInstanceOf(TasksApiError);
    expect(error).toMatchObject({ status: 404, reason: 'notFound', isStaleEtag: false });
    expect(error.message).toBe('HTTP 404: Task not found.');
  });

  it('describes an error with no JSON body from its text, or from the status alone', async () => {
    const text = googleMock(() => ({ status: 502, body: 'Bad   gateway\n upstream' }));
    expect(((await caught(new TasksClient('tok', text.fetchFn).listTaskLists())) as Error).message).toBe(
      'HTTP 502: "Bad gateway\\n upstream"',
    );
    const empty = googleMock(() => ({ status: 500 }));
    expect(((await caught(new TasksClient('tok', empty.fetchFn).listTaskLists())) as Error).message).toBe(
      'HTTP error: 500',
    );
  });

  it('calls a 412 a stale etag only when it sent If-Match', async () => {
    const { fetchFn } = googleMock(routes({ 'PATCH /lists/L1/tasks/t1': () => googleError(412, 'Precondition Failed', 'conditionNotMet') }));
    const client = new TasksClient('tok', fetchFn);
    expect(((await caught(client.patchTask('L1', 't1', { title: 'B' }, '"e1"'))) as TasksApiError).isStaleEtag).toBe(true);
    expect(((await caught(client.patchTask('L1', 't1', { title: 'B' }))) as TasksApiError).isStaleEtag).toBe(false);
  });

  it('throws NetworkError when fetch itself fails', async () => {
    const fetchFn: FetchFn = async () => {
      throw new TypeError('fetch failed');
    };
    expect(await caught(new TasksClient('tok', fetchFn).listTaskLists())).toBeInstanceOf(NetworkError);
  });
});
