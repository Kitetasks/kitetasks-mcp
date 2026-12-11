// The one way the Worker changes a task: only the fields that changed, guarded by
// the task's etag, retried a bounded number of times. A task deleted elsewhere stays
// deleted. Mirrors TaskMutationService.updateTask in the app, with one difference
// the spec asks for: each retry recomputes its fields from the fresh record.
import { type GoogleTask, type TaskPatch, TasksApiError, type TasksClient } from './tasks-client';

export const MAX_WRITE_ATTEMPTS = 3;

export class RemoteDeleteError extends Error {
  constructor(readonly taskId: string) {
    super('This task was deleted on another device.');
    this.name = 'RemoteDeleteError';
  }
}

export class ConflictError extends Error {
  constructor(
    readonly taskId: string,
    readonly latest: GoogleTask,
  ) {
    super('This task was changed elsewhere. Refresh and try again.');
    this.name = 'ConflictError';
  }
}

/** `patch` without the fields whose value `record` already holds. */
function dropUnchanged(patch: TaskPatch, record: GoogleTask): TaskPatch {
  const changed: TaskPatch = {};
  if (patch.title !== undefined && patch.title !== (record.title ?? '')) changed.title = patch.title;
  if (patch.notes !== undefined && patch.notes !== (record.notes ?? null)) changed.notes = patch.notes;
  // Google keeps only the date, so two due values are equal when their days are.
  if (patch.due !== undefined && (patch.due?.slice(0, 10) ?? null) !== (record.due?.slice(0, 10) ?? null)) {
    changed.due = patch.due;
  }
  if (patch.status !== undefined && patch.status !== record.status) changed.status = patch.status;
  return changed;
}

/**
 * Writes what `compute` returns for `record`, minus what is unchanged. `compute`
 * runs again on the fresh record after each stale-etag answer. At most 3 PATCHes
 * and 3 GETs.
 */
export async function guardedWrite(
  client: TasksClient,
  listId: string,
  taskId: string,
  record: GoogleTask,
  compute: (record: GoogleTask) => TaskPatch,
): Promise<GoogleTask> {
  let current = record;
  for (let attempt = 1; ; attempt += 1) {
    const patch = dropUnchanged(compute(current), current);
    if (Object.keys(patch).length === 0) return current;

    try {
      const written = await client.patchTask(listId, taskId, patch, current.etag);
      // A PATCH can land on a task deleted elsewhere; Google then answers with the tombstone.
      if (written.deleted === true) throw new RemoteDeleteError(taskId);
      return written;
    } catch (error) {
      if (!(error instanceof TasksApiError) || !error.isStaleEtag) throw error;
    }

    // Re-read after every stale answer, the last included, so a conflict carries
    // the record the other writer left.
    const fresh = await client.getTask(listId, taskId);
    if (fresh.deleted === true) throw new RemoteDeleteError(taskId);
    if (attempt >= MAX_WRITE_ATTEMPTS) throw new ConflictError(taskId, fresh);
    current = fresh;
  }
}
