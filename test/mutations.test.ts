import { describe, expect, it } from 'vitest';
import { ConflictError, guardedWrite, RemoteDeleteError } from '../src/google/mutations';
import { type GoogleTask, TasksApiError, TasksClient } from '../src/google/tasks-client';
import { googleError, googleMock, type Reply } from './google-mock';

const record: GoogleTask = {
  id: 't1',
  etag: '"e1"',
  title: 'A',
  notes: 'n',
  due: '2026-08-01T00:00:00.000Z',
  status: 'needsAction',
};
const STALE = googleError(412, 'Precondition Failed', 'conditionNotMet');

const caught = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('did not throw');
};

/** Answers PATCHes and GETs from two queues, in order. */
function scripted(patches: Reply[], gets: Reply[] = []) {
  return googleMock((request) => {
    const next = request.method === 'PATCH' ? patches.shift() : gets.shift();
    if (!next) throw new Error(`unexpected ${request.method}`);
    return next;
  });
}

describe('guardedWrite', () => {
  it('sends only the fields that differ from the record, with its etag', async () => {
    const { fetchFn, requests } = scripted([{ body: { ...record, status: 'completed', etag: '"e2"' } }]);
    const written = await guardedWrite(new TasksClient('tok', fetchFn), 'L1', 't1', record, () => ({
      title: 'A',
      status: 'completed',
    }));
    expect(written.etag).toBe('"e2"');
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ method: 'PATCH', path: '/lists/L1/tasks/t1', body: { status: 'completed' } });
    expect(requests[0]?.headers['if-match']).toBe('"e1"');
  });

  it('treats the same day, the same notes and an already-absent field as unchanged', async () => {
    const { fetchFn, requests } = scripted([]);
    const client = new TasksClient('tok', fetchFn);
    expect(await guardedWrite(client, 'L1', 't1', record, () => ({ due: '2026-08-01T00:00:00.000Z', notes: 'n' }))).toBe(record);
    const bare: GoogleTask = { id: 't2', etag: '"e"', status: 'needsAction' };
    expect(await guardedWrite(client, 'L1', 't2', bare, () => ({ due: null, notes: null }))).toBe(bare);
    expect(requests).toHaveLength(0);
  });

  it('writes nothing and returns the record when nothing changed', async () => {
    const { fetchFn, requests } = scripted([]);
    expect(await guardedWrite(new TasksClient('tok', fetchFn), 'L1', 't1', record, () => ({}))).toBe(record);
    expect(requests).toHaveLength(0);
  });

  it('sends a cleared field as null', async () => {
    const { fetchFn, requests } = scripted([{ body: { ...record } }]);
    await guardedWrite(new TasksClient('tok', fetchFn), 'L1', 't1', record, () => ({ due: null, notes: null }));
    expect(requests[0]?.body).toEqual({ due: null, notes: null });
  });

  it('on a stale etag, re-reads and recomputes from the fresh record', async () => {
    const fresh: GoogleTask = { ...record, etag: '"e2"', notes: 'fresh' };
    const { fetchFn, requests } = scripted([STALE, { body: { ...fresh, notes: 'fresh!', etag: '"e3"' } }], [{ body: fresh }]);
    const written = await guardedWrite(new TasksClient('tok', fetchFn), 'L1', 't1', record, (current) => ({
      notes: `${current.notes}!`,
    }));
    expect(requests.map((r) => r.method)).toEqual(['PATCH', 'GET', 'PATCH']);
    expect(requests[0]?.body).toEqual({ notes: 'n!' });
    expect(requests[2]?.body).toEqual({ notes: 'fresh!' });
    expect(requests[2]?.headers['if-match']).toBe('"e2"');
    expect(written.notes).toBe('fresh!');
  });

  it('stops without writing when the fresh record already has the change', async () => {
    const fresh: GoogleTask = { ...record, etag: '"e2"', status: 'completed' };
    const { fetchFn, requests } = scripted([STALE], [{ body: fresh }]);
    const written = await guardedWrite(new TasksClient('tok', fetchFn), 'L1', 't1', record, () => ({ status: 'completed' }));
    expect(written).toEqual(fresh);
    expect(requests.map((r) => r.method)).toEqual(['PATCH', 'GET']);
  });

  it('reports a conflict after three attempts: 3 PATCHes and 3 GETs', async () => {
    const fresh = (n: number): Reply => ({ body: { ...record, etag: `"e${n}"` } });
    const { fetchFn, requests } = scripted([STALE, STALE, STALE], [fresh(2), fresh(3), fresh(4)]);
    const error = await caught(guardedWrite(new TasksClient('tok', fetchFn), 'L1', 't1', record, () => ({ title: 'B' })));
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).message).toBe('This task was changed elsewhere. Refresh and try again.');
    expect((error as ConflictError).latest.etag).toBe('"e4"');
    expect(requests.map((r) => r.method)).toEqual(['PATCH', 'GET', 'PATCH', 'GET', 'PATCH', 'GET']);
  });

  it('reports a remote delete when the PATCH answers with a tombstone', async () => {
    const { fetchFn, requests } = scripted([{ body: { ...record, deleted: true } }]);
    const error = await caught(guardedWrite(new TasksClient('tok', fetchFn), 'L1', 't1', record, () => ({ title: 'B' })));
    expect(error).toBeInstanceOf(RemoteDeleteError);
    expect((error as RemoteDeleteError).message).toBe('This task was deleted on another device.');
    expect(requests).toHaveLength(1);
  });

  it('reports a remote delete when the re-read finds a tombstone, and never retries it', async () => {
    const { fetchFn, requests } = scripted([STALE], [{ body: { ...record, deleted: true } }]);
    const error = await caught(guardedWrite(new TasksClient('tok', fetchFn), 'L1', 't1', record, () => ({ title: 'B' })));
    expect(error).toBeInstanceOf(RemoteDeleteError);
    expect(requests.map((r) => r.method)).toEqual(['PATCH', 'GET']);
  });

  it('lets a 412 through when the record had no etag to send', async () => {
    const { fetchFn, requests } = scripted([STALE]);
    const error = await caught(
      guardedWrite(new TasksClient('tok', fetchFn), 'L1', 't1', { ...record, etag: undefined }, () => ({ title: 'B' })),
    );
    expect(error).toBeInstanceOf(TasksApiError);
    expect(requests).toHaveLength(1);
  });

  it('lets any other error through untouched', async () => {
    const { fetchFn } = scripted([googleError(500, 'Backend Error', 'backendError')]);
    const error = await caught(guardedWrite(new TasksClient('tok', fetchFn), 'L1', 't1', record, () => ({ title: 'B' })));
    expect(error).toBeInstanceOf(TasksApiError);
    expect((error as TasksApiError).status).toBe(500);
  });
});
