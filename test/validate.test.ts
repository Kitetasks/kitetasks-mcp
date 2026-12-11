import { describe, expect, it } from 'vitest';
import { CLEAR, OMITTED, set } from '../src/notes/merge';
import { TOOLS_BY_NAME } from '../src/tools/catalog';
import {
  type Args,
  ArgumentError,
  clearableDue,
  clearablePriority,
  clearableString,
  clearableTime,
  isRealDate,
  optionalBoolean,
  optionalDate,
  optionalDue,
  optionalStatus,
  optionalString,
  optionalTime,
  parseDue,
  rejectBlankTitle,
  requireString,
  validateArguments,
} from '../src/tools/validate';

const tool = (name: string) => {
  const found = TOOLS_BY_NAME.get(name);
  if (!found) throw new Error(`no tool ${name}`);
  return found;
};
const messageOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    if (error instanceof ArgumentError) return error.message;
    throw error;
  }
  throw new Error('did not throw');
};

describe('validateArguments', () => {
  it('accepts no arguments, and well-typed ones', () => {
    expect(() => validateArguments(tool('list_accounts'), undefined)).not.toThrow();
    expect(() => validateArguments(tool('list_tasks'), {})).not.toThrow();
    expect(() => validateArguments(tool('update_task'), { list_id: 'L', task_id: 't', due: null, notes: null })).not.toThrow();
    expect(() => validateArguments(tool('list_tasks'), { include_completed: true })).not.toThrow();
  });

  it('rejects an unknown parameter and lists the valid ones, sorted', () => {
    expect(messageOf(() => validateArguments(tool('complete_task'), { listId: 'L' }))).toBe(
      "Unknown parameter 'listId' for complete_task. Valid parameters: account, list_id, task_id.",
    );
  });

  it('says a tool takes no parameters when it has none', () => {
    expect(messageOf(() => validateArguments(tool('list_accounts'), { account: 'a@b.c' }))).toBe(
      "Unknown parameter 'account' for list_accounts. This tool takes no parameters.",
    );
  });

  it.each([
    ['create_task', { title: 'A', list_id: 12345 }, "Parameter 'list_id' for create_task must be a string, but an integer was supplied."],
    ['list_tasks', { include_completed: 'true' }, "Parameter 'include_completed' for list_tasks must be a boolean, but a string was supplied."],
    ['update_task', { due: 2026.5 }, "Parameter 'due' for update_task must be a string or null, but a number was supplied."],
    ['create_task', { title: null }, "Parameter 'title' for create_task must be a string, but null was supplied."],
    ['create_task', { title: ['A'] }, "Parameter 'title' for create_task must be a string, but an array was supplied."],
    ['create_task', { title: { a: 1 } }, "Parameter 'title' for create_task must be a string, but an object was supplied."],
  ])('rejects a wrong type in %s %j', (name, args, start) => {
    expect(messageOf(() => validateArguments(tool(name), args as Args))).toBe(
      `${start} Re-send the argument with the right type — do not assume the call took effect.`,
    );
  });

  it('reports the first bad argument in key order', () => {
    expect(messageOf(() => validateArguments(tool('create_task'), { zzz: 1, aaa: 1 }))).toContain("'aaa'");
  });
});

describe('typed readers', () => {
  it('requireString trims and rejects a missing or blank value', () => {
    expect(requireString({ title: '  A  ' }, 'title', 'create_task')).toBe('A');
    for (const args of [{}, { title: '' }, { title: ' \n\t ' }]) {
      expect(messageOf(() => requireString(args, 'title', 'create_task'))).toBe(
        "Missing required parameter 'title' for create_task.",
      );
    }
  });

  it('optionalString and optionalBoolean read only their own type', () => {
    expect(optionalString({ a: 'x' }, 'a')).toBe('x');
    expect(optionalString({ a: null }, 'a')).toBeUndefined();
    expect(optionalString({}, 'a')).toBeUndefined();
    expect(optionalBoolean({ a: true }, 'a', false)).toBe(true);
    expect(optionalBoolean({}, 'a', false)).toBe(false);
  });

  it('parseDue accepts a real calendar date only', () => {
    expect(parseDue('2026-08-15')).toBe('2026-08-15');
    expect(parseDue('2028-02-29')).toBe('2028-02-29');
    for (const bad of ['2026-06-31', '2026-02-30', '2026-13-01', '2026-8-5', '2026-08-15T10:00:00Z', '٢٠٢٦-٠٨-٠٧', 'tomorrow', '']) {
      expect(messageOf(() => parseDue(bad)), bad).toBe(
        `Invalid due date '${bad}'. Expected an ISO-8601 date in YYYY-MM-DD format, e.g. "2026-08-15" — no time component.`,
      );
    }
  });

  it('isRealDate is the check parseDue makes, as a yes or no', () => {
    expect(isRealDate('2026-08-15')).toBe(true);
    expect(isRealDate('2028-02-29')).toBe(true);
    for (const bad of ['2026-06-31', '2027-02-29', '2026-13-01', '2026-8-5', '2026-08-15T10:00:00Z', 'tomorrow', '']) {
      expect(isRealDate(bad), bad).toBe(false);
    }
  });

  it('optionalDate is undefined when absent, and names the argument when the date is not real', () => {
    expect(optionalDate({}, 'date')).toBeUndefined();
    expect(optionalDate({ date: '2026-11-27' }, 'date')).toBe('2026-11-27');
    for (const bad of ['2026-02-30', '27/11/2026', '']) {
      expect(messageOf(() => optionalDate({ date: bad }, 'date')), bad).toBe(
        `Invalid date '${bad}'. Expected a real calendar date in YYYY-MM-DD format, e.g. "2026-08-15".`,
      );
    }
  });

  it('optionalDate refuses a year before 1970, which Date.UTC would read as 19xx', () => {
    expect(optionalDate({ date: '1970-01-01' }, 'date')).toBe('1970-01-01');
    for (const early of ['0026-11-27', '1969-12-31']) {
      expect(messageOf(() => optionalDate({ date: early }, 'date')), early).toBe(
        `Invalid date '${early}'. Expected a date from 1970 on, in YYYY-MM-DD format, e.g. "2026-08-15".`,
      );
    }
  });

  it('optionalTime is undefined when absent, and names the argument when the time is not HH:mm', () => {
    expect(optionalTime({}, 'day_start')).toBeUndefined();
    expect(optionalTime({ day_start: '08:30' }, 'day_start')).toEqual({ hour: 8, minute: 30 });
    for (const bad of ['9am', '24:00', '']) {
      expect(messageOf(() => optionalTime({ day_end: bad }, 'day_end')), bad).toBe(
        `Invalid day_end '${bad}'. Expected a 24-hour wall-clock time in HH:mm format, e.g. "09:30" — no am/pm, no date.`,
      );
    }
  });

  it('optionalDue is null when absent or null, and rejects an empty string', () => {
    expect(optionalDue({}, 'due')).toBeNull();
    expect(optionalDue({ due: null }, 'due')).toBeNull();
    expect(optionalDue({ due: '2026-08-15' }, 'due')).toBe('2026-08-15');
    expect(() => optionalDue({ due: '' }, 'due')).toThrow(ArgumentError);
  });

  it('optionalStatus accepts the two statuses', () => {
    expect(optionalStatus({}, 'status')).toBeUndefined();
    expect(optionalStatus({ status: 'completed' }, 'status')).toBe('completed');
    expect(messageOf(() => optionalStatus({ status: 'done' }, 'status'))).toBe(
      `Invalid status 'done'. Expected "needsAction" or "completed".`,
    );
  });

  it('rejectBlankTitle rejects a blank title and allows a missing one', () => {
    expect(() => rejectBlankTitle({}, 'update_task')).not.toThrow();
    expect(() => rejectBlankTitle({ title: 'A' }, 'update_task')).not.toThrow();
    expect(messageOf(() => rejectBlankTitle({ title: '   ' }, 'update_task'))).toBe(
      "The 'title' parameter for update_task cannot be empty. Omit it to leave the title unchanged.",
    );
  });

  it('clearableString: only null clears, an empty string is a value', () => {
    expect(clearableString({}, 'notes')).toEqual(OMITTED);
    expect(clearableString({ notes: null }, 'notes')).toEqual(CLEAR);
    expect(clearableString({ notes: '' }, 'notes')).toEqual(set(''));
    expect(clearableString({ notes: 'x' }, 'notes')).toEqual(set('x'));
  });

  it('clearableDue: null and an empty string both clear', () => {
    expect(clearableDue({}, 'due')).toEqual(OMITTED);
    expect(clearableDue({ due: null }, 'due')).toEqual(CLEAR);
    expect(clearableDue({ due: '' }, 'due')).toEqual(CLEAR);
    expect(clearableDue({ due: '2026-08-15' }, 'due')).toEqual(set('2026-08-15'));
    expect(() => clearableDue({ due: 'soon' }, 'due')).toThrow(ArgumentError);
  });

  it('clearablePriority: null and an empty string clear, case is ignored', () => {
    expect(clearablePriority({}, 'priority')).toEqual(OMITTED);
    expect(clearablePriority({ priority: null }, 'priority')).toEqual(CLEAR);
    expect(clearablePriority({ priority: '' }, 'priority')).toEqual(CLEAR);
    expect(clearablePriority({ priority: 'HIGH' }, 'priority')).toEqual(set('high'));
    expect(messageOf(() => clearablePriority({ priority: 'asap' }, 'priority'))).toBe(
      "Invalid priority 'asap'. Expected one of: low, medium, high, urgent.",
    );
  });

  it('clearableTime: null and an empty string clear, and HH:mm is required', () => {
    expect(clearableTime({}, 'time')).toEqual(OMITTED);
    expect(clearableTime({ time: null }, 'time')).toEqual(CLEAR);
    expect(clearableTime({ time: '' }, 'time')).toEqual(CLEAR);
    expect(clearableTime({ time: '09:30' }, 'time')).toEqual(set({ hour: 9, minute: 30 }));
    expect(messageOf(() => clearableTime({ time: '9am' }, 'time'))).toBe(
      `Invalid time '9am'. Expected a 24-hour wall-clock time in HH:mm format, e.g. "09:30" — no am/pm, no date.`,
    );
  });
});
