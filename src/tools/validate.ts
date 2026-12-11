// Checks a tools/call's arguments against the schema the same tool published, then
// reads them as typed values. A port of MCPArgumentValidator.swift and MCPArgs.
//
// Arguments are written by a model, so a wrong type or a misspelled name is expected
// input. Read loosely, either one looks like an omitted argument, and every optional
// argument has a default: the call would do the wrong thing and report success.
import type { TaskStatus } from '../google/tasks-client';
import { CLEAR, type FieldUpdate, OMITTED, set } from '../notes/merge';
import { PRIORITIES, type Priority } from '../notes/parser';
import { parseTimeOfDay, type TimeOfDay } from '../notes/time-of-day';
import type { ToolDef, ToolProperty } from './catalog';
import { ToolError } from './errors';

export type Args = Record<string, unknown>;

export class ArgumentError extends ToolError {
  constructor(message: string) {
    super(message);
    this.name = 'ArgumentError';
  }
}

const TYPE_PHRASE: Record<string, string> = {
  string: 'a string',
  boolean: 'a boolean',
  integer: 'an integer',
  number: 'a number',
  object: 'an object',
  array: 'an array',
  null: 'null',
};

/** `["string", "null"]` reads "a string or null". */
function phrase(types: string[]): string {
  const names = types.map((type) => TYPE_PHRASE[type] ?? type);
  const last = names.at(-1) ?? '';
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${last}` : last;
}

function typeName(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'an array';
  if (typeof value === 'string') return 'a string';
  if (typeof value === 'boolean') return 'a boolean';
  if (typeof value === 'number') return Number.isInteger(value) ? 'an integer' : 'a number';
  return 'an object';
}

function matches(value: unknown, type: string): boolean {
  switch (type) {
    case 'string':
      return typeof value === 'string';
    case 'boolean':
      return typeof value === 'boolean';
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'number':
      return typeof value === 'number';
    case 'array':
      return Array.isArray(value);
    case 'object':
      return typeof value === 'object' && value !== null && !Array.isArray(value);
    case 'null':
      return value === null;
    default:
      return false;
  }
}

/** Throws for the first unknown or wrong-typed argument, in key order. Presence is checked by requireString. */
export function validateArguments(tool: ToolDef, args: Args | undefined): void {
  if (args === undefined) return;
  validateProperties(tool.name, tool.inputSchema.properties, args);
}

/** The same check for any object written by a model: a tool's arguments, or one entry of an array argument. */
export function validateProperties(toolName: string, properties: Record<string, ToolProperty>, args: Args): void {
  for (const key of Object.keys(args).sort()) {
    const declared = Object.hasOwn(properties, key) ? properties[key] : undefined;
    if (declared === undefined) {
      const known = Object.keys(properties).sort();
      throw new ArgumentError(
        known.length === 0
          ? `Unknown parameter '${key}' for ${toolName}. This tool takes no parameters.`
          : `Unknown parameter '${key}' for ${toolName}. Valid parameters: ${known.join(', ')}.`,
      );
    }
    const accepted = Array.isArray(declared.type) ? declared.type : [declared.type];
    const value = args[key];
    if (!accepted.some((type) => matches(value, type))) {
      throw new ArgumentError(
        `Parameter '${key}' for ${toolName} must be ${phrase(accepted)}, but ${typeName(value)} was supplied. ` +
          'Re-send the argument with the right type — do not assume the call took effect.',
      );
    }
  }
}

export function optionalString(args: Args, key: string): string | undefined {
  const value = args[key];
  return typeof value === 'string' ? value : undefined;
}

export function optionalBoolean(args: Args, key: string, fallback: boolean): boolean {
  const value = args[key];
  return typeof value === 'boolean' ? value : fallback;
}

/** The trimmed value. Missing, empty or all whitespace is an error. */
export function requireString(args: Args, key: string, tool: string): string {
  const trimmed = optionalString(args, key)?.trim();
  if (!trimmed) throw new ArgumentError(`Missing required parameter '${key}' for ${tool}.`);
  return trimmed;
}

/** `yyyy-MM-dd` naming a real calendar day. `2026-06-31` is not one: it is not rolled into July. */
export function isRealDate(raw: string): boolean {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(raw)) return false;
  const date = new Date(`${raw}T00:00:00.000Z`);
  // An impossible day either fails to parse or rolls over; both differ from the input.
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === raw;
}

/** A real calendar day as `yyyy-MM-dd`. */
export function parseDue(raw: string): string {
  if (!isRealDate(raw)) {
    throw new ArgumentError(
      `Invalid due date '${raw}'. Expected an ISO-8601 date in YYYY-MM-DD format, e.g. "2026-08-15" — no time component.`,
    );
  }
  return raw;
}

/** create_task's due: absent or null is no due date; any string must be a date. */
export function optionalDue(args: Args, key: string): string | null {
  const raw = optionalString(args, key);
  return raw === undefined ? null : parseDue(raw);
}

/** The earliest year plan_day plans: Date.UTC reads years 0-99 as 1900-1999, and no one plans 1969. */
const FIRST_PLAN_YEAR = 1970;

/** plan_day's date: absent is undefined; any string must be a real date from 1970 on. */
export function optionalDate(args: Args, key: string): string | undefined {
  const raw = optionalString(args, key);
  if (raw !== undefined && !isRealDate(raw)) {
    throw new ArgumentError(
      `Invalid ${key} '${raw}'. Expected a real calendar date in YYYY-MM-DD format, e.g. "2026-08-15".`,
    );
  }
  if (raw !== undefined && Number(raw.slice(0, 4)) < FIRST_PLAN_YEAR) {
    throw new ArgumentError(`Invalid ${key} '${raw}'. Expected a date from 1970 on, in YYYY-MM-DD format, e.g. "2026-08-15".`);
  }
  return raw;
}

export function optionalStatus(args: Args, key: string): TaskStatus | undefined {
  const raw = optionalString(args, key);
  if (raw === undefined) return undefined;
  if (raw !== 'needsAction' && raw !== 'completed') {
    throw new ArgumentError(`Invalid status '${raw}'. Expected "needsAction" or "completed".`);
  }
  return raw;
}

/** A task cannot have an empty title, and writing one would erase the title for good. */
export function rejectBlankTitle(args: Args, tool: string): void {
  const title = optionalString(args, 'title');
  if (title !== undefined && title.trim() === '') {
    throw new ArgumentError(`The 'title' parameter for ${tool} cannot be empty. Omit it to leave the title unchanged.`);
  }
}

/** Absent keeps, null clears, any string (the empty one too) is the new value. */
export function clearableString(args: Args, key: string): FieldUpdate<string> {
  if (!Object.hasOwn(args, key)) return OMITTED;
  const value = args[key];
  if (value === null) return CLEAR;
  return typeof value === 'string' ? set(value) : OMITTED;
}

/** Absent keeps; null or "" clears; anything else goes through `parse`. */
function clearable<T>(args: Args, key: string, parse: (raw: string) => T): FieldUpdate<T> {
  if (!Object.hasOwn(args, key)) return OMITTED;
  const value = args[key];
  if (value === null || value === '') return CLEAR;
  return typeof value === 'string' ? set(parse(value)) : OMITTED;
}

export function clearableDue(args: Args, key: string): FieldUpdate<string> {
  return clearable(args, key, parseDue);
}

export function clearablePriority(args: Args, key: string): FieldUpdate<Priority> {
  return clearable(args, key, (raw) => {
    const priority = PRIORITIES.find((p) => p === raw.toLowerCase());
    if (!priority) throw new ArgumentError(`Invalid priority '${raw}'. Expected one of: ${PRIORITIES.join(', ')}.`);
    return priority;
  });
}

/** `HH:mm`, or an error that calls the value `label`. */
function parseTime(raw: string, label: string): TimeOfDay {
  const time = parseTimeOfDay(raw);
  if (!time) {
    throw new ArgumentError(
      `Invalid ${label} '${raw}'. Expected a 24-hour wall-clock time in HH:mm format, e.g. "09:30" — no am/pm, no date.`,
    );
  }
  return time;
}

export function clearableTime(args: Args, key: string): FieldUpdate<TimeOfDay> {
  return clearable(args, key, (raw) => parseTime(raw, 'time'));
}

/** A time with no "clear" meaning (unlike clearableTime): absent is undefined, any string must be `HH:mm`. */
export function optionalTime(args: Args, key: string): TimeOfDay | undefined {
  const raw = optionalString(args, key);
  return raw === undefined ? undefined : parseTime(raw, key);
}
