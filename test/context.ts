import type { FetchFn } from '../src/env';
import { CalendarClient } from '../src/google/calendar-client';
import { TasksClient } from '../src/google/tasks-client';
import type { ToolContext } from '../src/tools/read';

/** The fixed clock: Friday 2026-11-27, 09:02 UTC (10:02 in Madrid). */
export const NOW = new Date('2026-11-27T09:02:00Z');

/** A tool context signed in as me@example.com, both Google clients answering through `fetchFn`. */
export function makeContext(fetchFn: FetchFn, overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    client: new TasksClient('tok', fetchFn),
    calendar: new CalendarClient('tok', fetchFn),
    email: 'me@example.com',
    displayName: 'Me',
    now: () => new Date(NOW),
    refusal: async () => undefined,
    ...overrides,
  };
}
