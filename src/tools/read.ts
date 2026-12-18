// The four read tools. Ports of the read half of MCPToolExecutor.swift.
import type { CalendarClient } from '../google/calendar-client';
import type { GoogleTask, GoogleTaskList, TasksClient } from '../google/tasks-client';
import { listDTO, type TaskDTO, taskDTO, toJson } from './dto';
import { ToolError } from './errors';
import { type Args, optionalBoolean, optionalString } from './validate';

/** What a tool call runs with: clients holding this request's Google token, who is signed in, and the clock. */
export interface ToolContext {
  client: TasksClient;
  calendar: CalendarClient;
  email: string;
  displayName: string;
  /** Injected, so tests can fix the time. */
  now: () => Date;
  /** Why no tool that asks Google may run now (src/budget.ts), or undefined when one may. */
  refusal: () => Promise<string | undefined>;
}

/** One Google account per grant: `account`, when given, must be the signed-in email. */
export function checkAccount(args: Args, ctx: ToolContext): void {
  const account = optionalString(args, 'account');
  if (account !== undefined && account.toLowerCase() !== ctx.email.toLowerCase()) {
    throw new ToolError(`Unknown account '${account}'. Available accounts: ${ctx.email}.`);
  }
}

export const noSuchList = (listId: string) =>
  `No task list with id '${listId}' for this account. Call list_task_lists to see available lists.`;

export async function listAccounts(_args: Args, ctx: ToolContext): Promise<string> {
  return toJson([{ email: ctx.email, displayName: ctx.displayName, isActive: true }]);
}

export async function listTaskLists(args: Args, ctx: ToolContext): Promise<string> {
  checkAccount(args, ctx);
  return toJson((await ctx.client.listTaskLists()).map(listDTO));
}

/** Every list's tasks, fetched concurrently. One list failing fails the whole call. */
export async function allTasks(ctx: ToolContext, includeCompleted: boolean): Promise<TaskDTO[]> {
  return tasksOf(ctx, await ctx.client.listTaskLists(), includeCompleted);
}

/** `allTasks` for lists already read: one read per list, all sent before this returns. */
export async function tasksOf(ctx: ToolContext, lists: GoogleTaskList[], includeCompleted: boolean): Promise<TaskDTO[]> {
  const perList = await Promise.all(lists.map((list) => ctx.client.listTasks(list.id, { includeCompleted })));
  return lists.flatMap((list, index) => listDTOs(perList[index] ?? [], list, includeCompleted));
}

/** Filtered here whatever Google was asked: without the flag it still returns recently completed tasks. */
const listDTOs = (tasks: GoogleTask[], list: GoogleTaskList, includeCompleted: boolean): TaskDTO[] =>
  tasks.filter((task) => includeCompleted || task.status !== 'completed').map((task) => taskDTO(task, list.id, list.title));

export async function listTasks(args: Args, ctx: ToolContext): Promise<string> {
  checkAccount(args, ctx);
  const includeCompleted = optionalBoolean(args, 'include_completed', false);
  const listId = optionalString(args, 'list_id');
  if (listId === undefined) return toJson(await allTasks(ctx, includeCompleted));

  const list = (await ctx.client.listTaskLists()).find((candidate) => candidate.id === listId);
  if (!list) throw new ToolError(noSuchList(listId));
  const tasks = await ctx.client.listTasks(listId, { includeCompleted });
  return toJson(listDTOs(tasks, list, includeCompleted));
}

/** Case- and diacritic-insensitive: decompose, drop the combining marks, lowercase. */
const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export async function searchTasks(args: Args, ctx: ToolContext): Promise<string> {
  const query = optionalString(args, 'query');
  if (!query) throw new ToolError("The 'query' argument is required for search_tasks.");
  checkAccount(args, ctx);
  const includeCompleted = optionalBoolean(args, 'include_completed', false);
  const needle = fold(query);
  // The DTO's notes are the prose, so the block below the separator is never searched.
  const matches = (await allTasks(ctx, includeCompleted)).filter(
    (task) => fold(task.title).includes(needle) || (task.notes !== undefined && fold(task.notes).includes(needle)),
  );
  return toJson(matches);
}
