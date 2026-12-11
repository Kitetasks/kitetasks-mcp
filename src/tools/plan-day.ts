// plan_day: the person's day from their open tasks and the calendars they ticked in Google
// Calendar. This file checks the arguments, reads Google and hands what it read to buildPlan
// (src/plan/), which does the planning. Calendar trouble degrades the plan; it never fails it.
import { CALENDARS_PER_PAGE, type CalendarListEntry, MAX_EVENT_PAGES } from '../google/calendar-client';
import { TasksApiError } from '../google/http';
import { formatTimeOfDay, type TimeOfDay } from '../notes/time-of-day';
import { chooseCalendars, dayBounds, MAX_PLAN_CALENDARS } from '../plan/events';
import { buildPlan, type CalendarListOutcome, type CalendarRead, type TimeZoneSource } from '../plan/plan';
import { isTimeZone, todayIn } from '../plan/zoned-time';
import { toJson } from './dto';
import { checkAccount, tasksOf, type ToolContext } from './read';
import { type Args, ArgumentError, optionalDate, optionalString, optionalTime } from './validate';

const DEFAULT_DAY_START: TimeOfDay = { hour: 9, minute: 0 };
const DEFAULT_DAY_END: TimeOfDay = { hour: 18, minute: 0 };
/** `day_end` alone may be `24:00`: midnight at the end of the plan date. */
const END_OF_DAY: TimeOfDay = { hour: 24, minute: 0 };

/**
 * An IANA name's shape: letters first, then letters, digits, `_`, `+` and `-`, in
 * `/`-separated parts (`UTC`, `Etc/GMT-5`, `America/Port-au-Prince`). Intl also takes
 * offsets such as `+05:00`, which are not zone names and are refused.
 */
const IANA_SHAPE = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/;

/** Workers Free allows 50 subrequests a call: every Google fetch counts. */
const SUBREQUEST_LIMIT = 50;

/**
 * Google's reasons for a token granted without a calendar scope: a grant from before plan_day,
 * or one where the person unticked a calendar scope on Google's consent screen.
 */
const MISSING_SCOPE = new Set(['insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT']);

const isMissingScope = (error: unknown) =>
  error instanceof TasksApiError && error.status === 403 && error.reason !== null && MISSING_SCOPE.has(error.reason);

type CalendarList = { status: 'ok'; entries: CalendarListEntry[] } | { status: 'not_connected' } | { status: 'error' };

interface Zone {
  timeZone: string;
  source: TimeZoneSource;
}

export async function planDay(args: Args, ctx: ToolContext): Promise<string> {
  checkAccount(args, ctx);
  const { date: requestedDate, timeZone, dayStart, dayEnd } = readArguments(args);
  const now = ctx.now();
  const listing = readCalendarList(ctx);

  // The zone sets which day "today" is and the span to read. Given, it is known now, and the
  // tasks are read alongside the calendar list; otherwise the primary calendar's zone decides,
  // so the calendar list comes first.
  const zone: Zone = timeZone !== undefined ? { timeZone, source: 'argument' } : zoneOf(await listing);
  const date = requestedDate ?? todayIn(zone.timeZone, now);
  // The task lists come before the events: the calendars get what the task reads leave of the
  // budget, so a calendar read never takes a subrequest a task read needs. A list with more
  // than one page of open tasks costs more than this counts; past 100 lists the tasks alone
  // are over the budget, as for list_tasks (KT-277).
  const lists = await ctx.client.listTaskLists();
  const left = SUBREQUEST_LIMIT - 1 - lists.length;
  const [tasks, calendars] = await Promise.all([
    tasksOf(ctx, lists, false),
    listing.then((list) => readEvents(ctx, list, date, zone.timeZone, left)),
  ]);

  return toJson(
    buildPlan({
      date,
      timeZone: zone.timeZone,
      timeZoneSource: zone.source,
      dayStart,
      dayEnd,
      now,
      email: ctx.email,
      calendars,
      tasks,
    }),
  );
}

/** Every argument checked before any request. The window comes back in minutes since local midnight. */
function readArguments(args: Args) {
  const date = optionalDate(args, 'date');
  const rawZone = optionalString(args, 'time_zone');
  const timeZone = rawZone === undefined ? undefined : canonicalZone(rawZone);
  if (rawZone !== undefined && timeZone === undefined) {
    throw new ArgumentError(`Unknown time_zone '${rawZone}'. Expected an IANA time zone name, e.g. "Europe/Madrid".`);
  }
  const start = optionalTime(args, 'day_start') ?? DEFAULT_DAY_START;
  const end = optionalString(args, 'day_end') === '24:00' ? END_OF_DAY : (optionalTime(args, 'day_end') ?? DEFAULT_DAY_END);
  const dayStart = start.hour * 60 + start.minute;
  const dayEnd = end.hour * 60 + end.minute;
  if (dayEnd <= dayStart) {
    throw new ArgumentError(
      `day_end (${formatTimeOfDay(end)}) must be after day_start (${formatTimeOfDay(start)}). ` +
        `When omitted, day_start is ${formatTimeOfDay(DEFAULT_DAY_START)} ` +
        `and day_end is ${formatTimeOfDay(DEFAULT_DAY_END)}.`,
    );
  }
  return { date, timeZone, dayStart, dayEnd };
}

/** The zone's canonical name (`europe/madrid` is `Europe/Madrid`), or undefined when it is not an IANA name Intl knows. */
function canonicalZone(name: string): string | undefined {
  return IANA_SHAPE.test(name) && isTimeZone(name)
    ? new Intl.DateTimeFormat('en-US', { timeZone: name }).resolvedOptions().timeZone
    : undefined;
}

/** The calendar list as an outcome. Never rejects, so it can run unawaited while the tasks are read. */
async function readCalendarList(ctx: ToolContext): Promise<CalendarList> {
  try {
    return { status: 'ok', entries: await ctx.calendar.listCalendars() };
  } catch (error) {
    return { status: isMissingScope(error) ? 'not_connected' : 'error' };
  }
}

/** The primary calendar's zone, else UTC. */
function zoneOf(list: CalendarList): Zone {
  const primary = list.status === 'ok' ? list.entries.find((entry) => entry.primary === true) : undefined;
  const timeZone = primary?.timeZone === undefined ? undefined : canonicalZone(primary.timeZone);
  return timeZone === undefined ? { timeZone: 'UTC', source: 'utc' } : { timeZone, source: 'calendar' };
}

/**
 * The chosen calendars' events for the plan date, asked for exactly the span the planner clips
 * to, with at most `left` subrequests (the calendar list's own pages come out of them). One
 * calendar failing marks only that calendar; it never rejects.
 */
async function readEvents(
  ctx: ToolContext,
  list: CalendarList,
  date: string,
  timeZone: string,
  left: number,
): Promise<CalendarListOutcome> {
  if (list.status !== 'ok') return list;
  const room = left - Math.max(1, Math.ceil(list.entries.length / CALENDARS_PER_PAGE));
  // One page for each calendar that fits; a second each only when there is room for it.
  const { chosen, overCap } = chooseCalendars(list.entries, Math.max(0, Math.min(MAX_PLAN_CALENDARS, room)));
  const pages = Math.min(MAX_EVENT_PAGES, Math.floor(room / Math.max(1, chosen.length)));
  const { start, end } = dayBounds(date, timeZone);
  const settled = await Promise.allSettled(
    chosen.map((calendar) => ctx.calendar.listEvents(calendar.id, start, end, timeZone, pages)),
  );
  // One token reads every calendar, so one read refused for a missing scope means the grant
  // has no events access: the person kept the calendar list and unticked the events.
  if (settled.some((result) => result.status === 'rejected' && isMissingScope(result.reason))) {
    return { status: 'not_connected' };
  }
  const reads = chosen.map((calendar, index): CalendarRead => {
    const result = settled[index];
    return result?.status === 'fulfilled' ? { calendar, ...result.value } : { calendar, failed: true };
  });
  return { status: 'ok', reads, overCap };
}
