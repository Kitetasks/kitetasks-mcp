// `plan_day`'s result, assembled from what the handler read: the calendars' events, the
// open tasks and the clock. Pure: every Google call and `new Date()` happen in the handler.
import type { CalendarEvent } from '../google/calendar-client';
import { formatTimeOfDay } from '../notes/time-of-day';
import type { TaskDTO } from '../tools/dto';
import { type AllDayEvent, dayEvents, type PlanCalendar, type PlanEvent } from './events';
import { type FreeGap, freeTime } from './free';
import { type PinnedTask, type PlanTask, planTasks } from './tasks';
import { formatHm, todayIn } from './zoned-time';

const NOT_CONNECTED_NOTE =
  'Calendar events are not included: reconnect KiteTasks and allow Google Calendar access to add them.';

export type TimeZoneSource = 'argument' | 'calendar' | 'utc';

/**
 * One chosen calendar's events: Google's answer, or `failed` when the read was refused.
 * `truncated`: Google had more events than were read, so the later ones are missing.
 */
export type CalendarRead =
  | { calendar: PlanCalendar; events: CalendarEvent[]; truncated?: boolean }
  | { calendar: PlanCalendar; failed: true };

/**
 * How reading the calendar list went. On `ok`, `reads` follows `chooseCalendars`' `chosen`
 * (read order) and `overCap` is its `overCap`.
 */
export type CalendarListOutcome =
  | { status: 'ok'; reads: CalendarRead[]; overCap: PlanCalendar[] }
  | { status: 'not_connected' }
  | { status: 'error' };

export interface PlanInput {
  /** `YYYY-MM-DD`. */
  date: string;
  timeZone: string;
  timeZoneSource: TimeZoneSource;
  /** The working window, in minutes since local midnight; `dayEnd` after `dayStart`. */
  dayStart: number;
  dayEnd: number;
  now: Date;
  /** The signed-in email, to find the person among an event's attendees. */
  email: string;
  calendars: CalendarListOutcome;
  /** Every open task, from every list, in list order then position. */
  tasks: TaskDTO[];
}

export interface CalendarReport {
  status: 'ok' | 'partial' | 'not_connected' | 'error';
  /** Names of the calendars whose events are in the plan, in read order. */
  read: string[];
  /**
   * `cap` and `error`: not read. `too_many_events`: read, but only its earlier events (it is
   * in `read` too), so the free time late in the day may not be free.
   */
  skipped: { name: string; reason: 'cap' | 'error' | 'too_many_events' }[];
  /** For `not_connected`: what the person can do about it. */
  note?: string;
}

export interface PlanResult {
  date: string;
  timeZone: string;
  timeZoneSource: TimeZoneSource;
  /** The window as asked, `HH:mm`, even when today's free time starts later. */
  window: { start: string; end: string };
  /** `HH:mm` in the zone, present only when the plan date is today. */
  now?: string;
  calendar: CalendarReport;
  allDay: AllDayEvent[];
  events: PlanEvent[];
  free: FreeGap[];
  windowOver?: true;
  pinned: PinnedTask[];
  queue: PlanTask[];
  queueTotal: number;
  totals: { freeMinutes: number; busyMinutes: number; overdue: number; dueToday: number };
}

const hm = (minutes: number) => formatTimeOfDay({ hour: Math.floor(minutes / 60), minute: minutes % 60 });

export function buildPlan(input: PlanInput): PlanResult {
  const { date, timeZone, dayStart, dayEnd, now, calendars } = input;
  const today = date === todayIn(timeZone, now);
  const nowHm = today ? formatHm(now.getTime(), timeZone) : undefined;

  const reads = calendars.status === 'ok' ? calendars.reads : [];
  const day = dayEvents({
    calendars: reads.filter((read) => 'events' in read),
    date,
    timeZone,
    email: input.email,
  });
  const free = freeTime({ date, timeZone, dayStart, dayEnd, busy: day.busy, now: today ? now.getTime() : undefined });
  const tasks = planTasks({ tasks: input.tasks, date, nowHm });

  return {
    date,
    timeZone,
    timeZoneSource: input.timeZoneSource,
    window: { start: hm(dayStart), end: hm(dayEnd) },
    ...(nowHm !== undefined && { now: nowHm }),
    calendar: calendarReport(calendars),
    allDay: day.allDay,
    events: day.events,
    free: free.free,
    ...(free.windowOver && { windowOver: true as const }),
    pinned: tasks.pinned,
    queue: tasks.queue,
    queueTotal: tasks.queueTotal,
    totals: { freeMinutes: free.freeMinutes, busyMinutes: free.busyMinutes, ...tasks.totals },
  };
}

function calendarReport(outcome: CalendarListOutcome): CalendarReport {
  if (outcome.status === 'not_connected') {
    return { status: 'not_connected', read: [], skipped: [], note: NOT_CONNECTED_NOTE };
  }
  if (outcome.status === 'error') return { status: 'error', read: [], skipped: [] };
  const failed = outcome.reads.filter((read) => 'failed' in read);
  const truncated = outcome.reads.filter((read) => 'events' in read && read.truncated === true);
  return {
    status: failed.length > 0 || truncated.length > 0 ? 'partial' : 'ok',
    read: outcome.reads.filter((read) => 'events' in read).map((read) => read.calendar.name),
    skipped: [
      ...failed.map((read) => ({ name: read.calendar.name, reason: 'error' as const })),
      ...truncated.map((read) => ({ name: read.calendar.name, reason: 'too_many_events' as const })),
      ...outcome.overCap.map((calendar) => ({ name: calendar.name, reason: 'cap' as const })),
    ],
  };
}
