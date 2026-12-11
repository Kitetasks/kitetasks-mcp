// A port of TaskNotesMerge.swift and FieldUpdate.swift from the app repo.
// The one way any tool writes notes: attachments, labels and unknown lines always survive.
import { encodeNotes } from './encoder';
import { parseNotes, type Priority } from './parser';
import type { TimeOfDay } from './time-of-day';

/** What a caller wants done to one field: leave it, remove it, or give it a value. */
export type FieldUpdate<T> = { kind: 'omitted' } | { kind: 'clear' } | { kind: 'set'; value: T };

export const OMITTED: { kind: 'omitted' } = { kind: 'omitted' };
export const CLEAR: { kind: 'clear' } = { kind: 'clear' };
export function set<T>(value: T): FieldUpdate<T> {
  return { kind: 'set', value };
}

export function resolveUpdate<T>(update: FieldUpdate<T>, existing: T | null): T | null {
  if (update.kind === 'omitted') return existing;
  if (update.kind === 'clear') return null;
  return update.value;
}

export interface NotesChanges {
  prose?: FieldUpdate<string>;
  priority?: FieldUpdate<Priority>;
  time?: FieldUpdate<TimeOfDay>;
  alarm?: FieldUpdate<boolean>;
  /** The day the task will have after this write, or null. With no due date, any time is dropped. */
  due: string | null;
}

/** The re-encoded notes, or null when nothing is left. Throws NotesTooLongError. */
export function mergeNotes(existingNotes: string | null, changes: NotesChanges): string | null {
  const ext = parseNotes(existingNotes ?? '');
  ext.prose = resolveUpdate(changes.prose ?? OMITTED, ext.prose) ?? '';
  ext.priority = resolveUpdate(changes.priority ?? OMITTED, ext.priority);
  ext.time = resolveUpdate(changes.time ?? OMITTED, ext.time);
  ext.alarm = resolveUpdate(changes.alarm ?? OMITTED, ext.alarm);
  if (changes.due === null) ext.time = null;
  const encoded = encodeNotes(ext);
  return encoded === '' ? null : encoded;
}
