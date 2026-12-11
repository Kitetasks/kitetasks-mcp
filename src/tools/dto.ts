// What the tools return. A port of MCPDTOs.swift.
import type { GoogleTask, GoogleTaskList, TaskStatus } from '../google/tasks-client';
import { parseNotes, type Priority } from '../notes/parser';
import { formatTimeOfDay } from '../notes/time-of-day';

/**
 * One task as a model sees it. `notes` is the prose only: time and priority are
 * fields of their own, and attachments, labels and unknown lines are not shown at
 * all. A caller cannot address what it cannot see, so it cannot destroy it.
 * Absent values are left out, never null.
 */
export interface TaskDTO {
  id: string;
  title: string;
  notes?: string;
  /** `yyyy-MM-dd`. */
  due?: string;
  /** `HH:mm`. */
  time?: string;
  priority?: Priority;
  status: TaskStatus;
  listId: string;
  listTitle: string;
  parent?: string;
}

export function taskDTO(task: GoogleTask, listId: string, listTitle: string): TaskDTO {
  const ext = parseNotes(task.notes ?? '');
  return {
    id: task.id,
    title: task.title ?? '',
    ...(ext.prose !== '' && { notes: ext.prose }),
    ...(task.due !== undefined && { due: task.due.slice(0, 10) }),
    ...(ext.time !== null && { time: formatTimeOfDay(ext.time) }),
    ...(ext.priority !== null && { priority: ext.priority }),
    status: task.status,
    listId,
    listTitle,
    ...(task.parent !== undefined && { parent: task.parent }),
  };
}

export function listDTO(list: GoogleTaskList): { id: string; title: string } {
  return { id: list.id, title: list.title };
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, inner]) => [key, sortKeys(inner)]),
    );
  }
  return value;
}

/** Pretty-printed JSON with sorted keys, so the same result is always the same text. */
export function toJson(value: unknown): string {
  return JSON.stringify(sortKeys(value), null, 2);
}
