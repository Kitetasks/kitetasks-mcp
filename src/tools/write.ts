// The write tools. Ports of the write half of MCPToolExecutor.swift.
//
// Every task write goes through guardedWrite, and notes are only ever written
// through mergeNotes: there is no whole-record update here, and there must never be one.
import { guardedWrite, RemoteDeleteError } from '../google/mutations';
import {
  type GoogleTask,
  type GoogleTaskList,
  InvalidIdError,
  NetworkError,
  type TaskPatch,
  TasksApiError,
  type TasksClient,
} from '../google/tasks-client';
import { mergeNotes, OMITTED, resolveUpdate, set } from '../notes/merge';
import { BATCH_TASK_PROPERTIES, MAX_BATCH_TASKS } from './catalog';
import { listDTO, type TaskDTO, taskDTO, toJson } from './dto';
import { describeError, ToolError } from './errors';
import { checkAccount, noSuchList, type ToolContext } from './read';
import {
  type Args,
  ArgumentError,
  clearableDue,
  clearablePriority,
  clearableString,
  clearableTime,
  optionalDue,
  optionalStatus,
  optionalString,
  rejectBlankTitle,
  requireString,
  validateProperties,
} from './validate';

/** Google keeps only the date, and a Worker has no local zone to take noon from. */
export const dueWire = (day: string) => `${day}T00:00:00.000Z`;
const dayOf = (task: GoogleTask) => task.due?.slice(0, 10) ?? null;

/**
 * The list's title for a result. It runs after the write has landed, so a failure
 * here must not turn a successful write into an error: the id stands in.
 */
export async function lookupListTitle(client: TasksClient, listId: string): Promise<string> {
  try {
    return (await client.listTaskLists()).find((list) => list.id === listId)?.title ?? listId;
  } catch {
    return listId;
  }
}

/**
 * The child half of completing a task. Only a top-level task that is being completed
 * cascades, and only to its open direct children. Callers run this BEFORE writing the
 * task itself: a failure must never leave a completed task over an open child.
 * `task` is the record as read, before the write.
 */
async function completeChildren(
  client: TasksClient,
  listId: string,
  task: GoogleTask,
  listTasks: GoogleTask[],
): Promise<void> {
  if (task.status === 'completed' || task.parent !== undefined) return;
  for (const child of listTasks) {
    if (child.parent !== task.id || child.status !== 'needsAction') continue;
    try {
      await guardedWrite(client, listId, child.id, child, () => ({ status: 'completed' }));
    } catch (error) {
      // Delete wins for that child only; its siblings and the task go on.
      if (!(error instanceof RemoteDeleteError)) throw error;
    }
  }
}

type NewTaskBody = { title: string; notes?: string; due?: string };

/**
 * What create_task and each create_tasks item send to Google. The notes are built by the
 * merge even on create, so time and priority land in the block in the form the app's
 * parser expects, and a time with no due date is dropped. Throws for a bad argument or
 * notes that are too long.
 */
function newTaskBody(args: Args, tool: string): NewTaskBody {
  const title = requireString(args, 'title', tool);
  const prose = optionalString(args, 'notes');
  const priority = clearablePriority(args, 'priority');
  const time = clearableTime(args, 'time');
  const due = optionalDue(args, 'due');
  const notes = mergeNotes(null, { prose: prose === undefined ? OMITTED : set(prose), priority, time, due });
  return { title, ...(notes !== null && { notes }), ...(due !== null && { due: dueWire(due) }) };
}

/** Google Tasks has no default list; the first one stands in for it. */
async function targetList(ctx: ToolContext, listId: string | undefined): Promise<GoogleTaskList> {
  const lists = await ctx.client.listTaskLists();
  const list = listId === undefined ? lists[0] : lists.find((candidate) => candidate.id === listId);
  if (!list) {
    throw new ToolError(
      listId === undefined ? 'This account has no task lists yet. Call create_task_list first.' : noSuchList(listId),
    );
  }
  return list;
}

export async function createTask(args: Args, ctx: ToolContext): Promise<string> {
  // Read before any request, so a bad argument costs none.
  requireString(args, 'title', 'create_task');
  clearablePriority(args, 'priority');
  clearableTime(args, 'time');
  optionalDue(args, 'due');
  const parent = optionalString(args, 'parent');
  const listId = optionalString(args, 'list_id');
  checkAccount(args, ctx);

  const list = await targetList(ctx, listId);
  const created = await ctx.client.insertTask(list.id, newTaskBody(args, 'create_task'), parent);
  return toJson(taskDTO(created, list.id, list.title));
}

interface BatchItem {
  body: NewTaskBody;
  ref?: string;
  /** An existing task's id. */
  parent?: string;
  /** The index of the earlier item this one goes under. */
  parentIndex?: number;
}

type BatchResult = { index: number; ref?: string } & ({ task: TaskDTO } | { error: string });

/** A failure the next item would meet too: not signed in, out of quota, Google down. */
const wouldRepeat = (error: unknown) =>
  error instanceof NetworkError ||
  (error instanceof TasksApiError && (error.status === 401 || error.status === 403 || error.status === 429 || error.status >= 500));

/** Reads every item, or throws naming the first bad one. Nothing has been requested yet. */
function readBatch(raw: unknown[], email: string): BatchItem[] {
  const indexByRef = new Map<string, number>();
  const items: BatchItem[] = [];
  raw.forEach((entry, index) => {
    try {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
        throw new ArgumentError('Each entry of tasks must be an object with at least a title.');
      }
      const args = entry as Args;
      validateProperties('create_tasks', BATCH_TASK_PROPERTIES, args);
      const item: BatchItem = { body: newTaskBody(args, 'create_tasks') };

      const parent = optionalString(args, 'parent');
      const parentRef = optionalString(args, 'parent_ref');
      if (parent !== undefined && parentRef !== undefined) {
        throw new ArgumentError("Pass either 'parent' or 'parent_ref', not both.");
      }
      if (parent !== undefined) item.parent = parent;
      if (parentRef !== undefined) {
        const parentIndex = indexByRef.get(parentRef);
        const target = parentIndex === undefined ? undefined : items[parentIndex];
        if (parentIndex === undefined || target === undefined) {
          throw new ArgumentError(
            `parent_ref '${parentRef}' does not match the ref of an earlier item. List a parent before its subtasks.`,
          );
        }
        if (target.parent !== undefined || target.parentIndex !== undefined) {
          throw new ArgumentError(`parent_ref '${parentRef}' names a subtask, and a subtask cannot have subtasks.`);
        }
        item.parentIndex = parentIndex;
      }

      // Registered last, so an item cannot name itself as its parent.
      const ref = optionalString(args, 'ref');
      if (ref !== undefined) {
        if (ref === '') throw new ArgumentError("'ref' cannot be empty. Omit it when the item needs no label.");
        const taken = indexByRef.get(ref);
        if (taken !== undefined) throw new ArgumentError(`ref '${ref}' is already used by tasks[${taken}].`);
        indexByRef.set(ref, index);
        item.ref = ref;
      }
      items.push(item);
    } catch (error) {
      throw new ToolError(`tasks[${index}]: ${describeError(error, email)} Nothing was created.`);
    }
  });
  return items;
}

/**
 * Many tasks in one call, for an import. Google has no bulk insert, so this is one insert
 * per task, in order: each is placed after the sibling created before it, which is what
 * keeps the order given.
 *
 * A malformed call creates nothing. After that the call is not all-or-nothing: an item
 * Google refuses is reported and the rest go on, except its own subtasks, and except when
 * the failure would repeat for every item left (see wouldRepeat).
 */
export async function createTasks(args: Args, ctx: ToolContext): Promise<string> {
  const raw = args.tasks;
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new ArgumentError("Missing required parameter 'tasks' for create_tasks. Pass at least one task.");
  }
  if (raw.length > MAX_BATCH_TASKS) {
    throw new ArgumentError(
      `create_tasks takes at most ${MAX_BATCH_TASKS} tasks per call, but ${raw.length} were supplied. Split them across several calls. Nothing was created.`,
    );
  }
  const listId = optionalString(args, 'list_id');
  checkAccount(args, ctx);
  const items = readBatch(raw, ctx.email);

  const list = await targetList(ctx, listId);

  const results: BatchResult[] = [];
  const createdIds = new Map<number, string>();
  /** The last task created under each parent ('' is the top level). */
  const lastSibling = new Map<string, string>();
  let halted: string | undefined;

  for (const [index, item] of items.entries()) {
    const label = { index, ...(item.ref !== undefined && { ref: item.ref }) };
    if (halted !== undefined) {
      results.push({ ...label, error: `Not attempted, because an earlier item failed with: ${halted}` });
      continue;
    }
    let parent = item.parent;
    if (item.parentIndex !== undefined) {
      parent = createdIds.get(item.parentIndex);
      if (parent === undefined) {
        results.push({ ...label, error: `Not created, because its parent (tasks[${item.parentIndex}]) was not created.` });
        continue;
      }
    }
    try {
      const created = await ctx.client.insertTask(list.id, item.body, parent, lastSibling.get(parent ?? ''));
      createdIds.set(index, created.id);
      lastSibling.set(parent ?? '', created.id);
      results.push({ ...label, task: taskDTO(created, list.id, list.title) });
    } catch (error) {
      const message = describeError(error, ctx.email);
      results.push({ ...label, error: message });
      if (wouldRepeat(error)) halted = message;
    }
  }

  const created = results.filter((result) => 'task' in result).length;
  return toJson({ created, failed: results.length - created, results });
}

export async function updateTask(args: Args, ctx: ToolContext): Promise<string> {
  const listId = requireString(args, 'list_id', 'update_task');
  const taskId = requireString(args, 'task_id', 'update_task');
  rejectBlankTitle(args, 'update_task');
  const title = optionalString(args, 'title');
  const status = optionalStatus(args, 'status');
  const due = clearableDue(args, 'due');
  const priority = clearablePriority(args, 'priority');
  const time = clearableTime(args, 'time');
  const prose = clearableString(args, 'notes');
  checkAccount(args, ctx);

  const existing = await ctx.client.getTask(listId, taskId);
  // A tombstone is never written to: the cascade below would complete its children first.
  if (existing.deleted === true) throw new RemoteDeleteError(taskId);

  // The notes are merged only when the call touched something that lives in them.
  // The merge rewrites the whole block, so merging on an unrelated edit would rewrite
  // a block another writer left in a non-canonical shape. A due date reaches the notes
  // only through "no due date, no time", so a restated due date does not count.
  const dueChanged = due.kind !== 'omitted' && resolveUpdate(due, dayOf(existing)) !== dayOf(existing);
  const notesTouched = prose.kind !== 'omitted' || priority.kind !== 'omitted' || time.kind !== 'omitted' || dueChanged;

  // Validate notes fit before any write.
  if (notesTouched) {
    mergeNotes(existing.notes ?? null, { prose, priority, time, due: resolveUpdate(due, dayOf(existing)) });
  }

  // Children first: see completeChildren.
  if (status === 'completed' && existing.status !== 'completed' && existing.parent === undefined) {
    const listTasks = await ctx.client.listTasks(listId, { includeCompleted: true });
    await completeChildren(ctx.client, listId, existing, listTasks);
  }

  const updated = await guardedWrite(ctx.client, listId, taskId, existing, (record) => {
    // Runs again on the fresh record after a stale etag, so the caller's prose is
    // merged onto the notes that are live now, not the ones first read.
    const patch: TaskPatch = {};
    if (title !== undefined) patch.title = title;
    if (notesTouched) {
      patch.notes = mergeNotes(record.notes ?? null, { prose, priority, time, due: resolveUpdate(due, dayOf(record)) });
    }
    if (due.kind === 'set') patch.due = dueWire(due.value);
    if (due.kind === 'clear') patch.due = null;
    if (status !== undefined) patch.status = status;
    return patch;
  });
  return toJson(taskDTO(updated, listId, await lookupListTitle(ctx.client, listId)));
}

export async function completeTask(args: Args, ctx: ToolContext): Promise<string> {
  const listId = requireString(args, 'list_id', 'complete_task');
  const taskId = requireString(args, 'task_id', 'complete_task');
  checkAccount(args, ctx);

  // The list is needed for the cascade anyway, so the task is found in it.
  const listTasks = await ctx.client.listTasks(listId, { includeCompleted: true });
  let existing = listTasks.find((task) => task.id === taskId);
  if (!existing) {
    try {
      existing = await ctx.client.getTask(listId, taskId);
    } catch (error) {
      // Only "no such task" is a missing task. A 401, 429 or 500 is the failure it is:
      // calling it missing could lead a model to create a duplicate.
      const missing = (error instanceof TasksApiError && error.status === 404) || error instanceof InvalidIdError;
      if (!missing) throw error;
      existing = undefined;
    }
  }
  if (!existing) {
    throw new ToolError(`No task with id '${taskId}' in list '${listId}'. Call list_tasks to see the tasks in this list.`);
  }

  if (existing.deleted === true) throw new RemoteDeleteError(taskId);

  await completeChildren(ctx.client, listId, existing, listTasks);

  // "Mark it done" on a done task is a no-op, not an error.
  const updated =
    existing.status === 'completed'
      ? existing
      : await guardedWrite(ctx.client, listId, existing.id, existing, () => ({ status: 'completed' }));
  return toJson(taskDTO(updated, listId, await lookupListTitle(ctx.client, listId)));
}

/**
 * Deletes the task's direct children too, children first, as the app does. Google's
 * delete does not promise to cascade, and a parent deleted alone leaves live tasks
 * whose parent no longer exists. This is the only irreversible tool, so what happened
 * to each part is always reported.
 */
export async function deleteTask(args: Args, ctx: ToolContext): Promise<string> {
  const listId = requireString(args, 'list_id', 'delete_task');
  const taskId = requireString(args, 'task_id', 'delete_task');
  checkAccount(args, ctx);

  // Completed children count: they are still tasks that would be stranded.
  const listTasks = await ctx.client.listTasks(listId, { includeCompleted: true });
  const children = listTasks.filter((task) => task.parent === taskId);
  const outcomes = await Promise.all(
    children.map((child) =>
      ctx.client.deleteTask(listId, child.id).then(
        () => true,
        () => false,
      ),
    ),
  );
  const failed = children.filter((_, index) => !outcomes[index]).map((child) => child.title ?? '');
  const deleted = children.length - failed.length;

  try {
    await ctx.client.deleteTask(listId, taskId);
  } catch (error) {
    if (deleted === 0) throw error;
    // The children are already gone. Saying only "the request failed" would tell
    // the person nothing was deleted.
    throw new ToolError(
      `${describeError(error, ctx.email)} The task itself was NOT deleted, but ${deleted} of its ` +
        `subtask${deleted === 1 ? ' was' : 's were'} already permanently deleted and cannot be recovered.`,
    );
  }

  let message = `Deleted task '${taskId}'.`;
  if (children.length > 0) message += ` Also deleted ${deleted} subtask${deleted === 1 ? '' : 's'}.`;
  if (failed.length > 0) {
    message += ` These subtasks could not be deleted and are now orphaned: ${failed.join(', ')}.`;
  }
  return message;
}

/**
 * In the same list an omitted `parent` keeps the current parent, and null makes the
 * task top-level. Across lists an omitted `parent` makes it top-level, because the old
 * list's parent id means nothing in the new one. A move to another list then moves
 * each direct child after it, since Google does not promise to carry them.
 */
export async function moveTask(args: Args, ctx: ToolContext): Promise<string> {
  const listId = requireString(args, 'list_id', 'move_task');
  const taskId = requireString(args, 'task_id', 'move_task');
  const previous = optionalString(args, 'previous');
  const destination = optionalString(args, 'destination_list_id');
  const crossList = destination !== undefined && destination !== listId;
  checkAccount(args, ctx);

  // Only a move to another list needs the source list, for the children.
  const listTasks = crossList ? await ctx.client.listTasks(listId, { includeCompleted: true }) : [];
  const existing = await ctx.client.getTask(listId, taskId);
  const parent = resolveUpdate(clearableString(args, 'parent'), crossList ? null : (existing.parent ?? null));

  const moved = await ctx.client.moveTask(listId, taskId, {
    ...(parent !== null && { parent }),
    ...(previous !== undefined && { previous }),
    ...(destination !== undefined && { destinationTasklist: destination }),
  });

  const failed: string[] = [];
  if (destination !== undefined && crossList) {
    let previousChild: string | undefined;
    // listTasks returns the user's order, which the chain needs.
    const children = listTasks.filter((task) => task.parent === taskId);
    for (const child of children) {
      // Google rejects `previous` for a completed task, so those move unanchored.
      const chains = child.status === 'needsAction';
      try {
        const movedChild = await ctx.client.moveTask(listId, child.id, {
          parent: taskId,
          ...(chains && previousChild !== undefined && { previous: previousChild }),
          destinationTasklist: destination,
        });
        if (chains) previousChild = movedChild.id;
      } catch (error) {
        if (error instanceof TasksApiError && error.status === 404) {
          // Google already carried it with the parent.
          if (chains) previousChild = child.id;
        } else {
          // The next sibling is not anchored to a child that did not move.
          failed.push(child.title ?? '');
        }
      }
    }
  }

  const finalListId = destination ?? listId;
  const listTitle = await lookupListTitle(ctx.client, finalListId);
  if (failed.length > 0) {
    throw new ToolError(
      `Moved '${moved.title ?? ''}' to '${listTitle}', but these subtasks could not be moved and are now orphaned: ${failed.join(', ')}.`,
    );
  }
  return toJson(taskDTO(moved, finalListId, listTitle));
}

export async function createTaskList(args: Args, ctx: ToolContext): Promise<string> {
  const title = requireString(args, 'title', 'create_task_list');
  checkAccount(args, ctx);
  return toJson(listDTO(await ctx.client.insertTaskList(title)));
}

export async function renameTaskList(args: Args, ctx: ToolContext): Promise<string> {
  const listId = requireString(args, 'list_id', 'rename_task_list');
  const title = requireString(args, 'title', 'rename_task_list');
  checkAccount(args, ctx);
  return toJson(listDTO(await ctx.client.patchTaskList(listId, title)));
}
