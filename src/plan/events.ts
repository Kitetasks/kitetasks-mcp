// The day's events for `plan_day`: which calendars to read, and their events merged,
// labelled and clipped to the plan date in the person's zone. Pure: Google is read elsewhere.
import type { CalendarEvent, CalendarListEntry } from '../google/calendar-client';
import type { Interval } from './free';
import { addDays, formatHm, zonedInstant } from './zoned-time';

/**
 * The most calendars one plan reads. Workers Free allows 50 subrequests a call, so the
 * handler can lower it further for an account whose task reads take most of them.
 */
export const MAX_PLAN_CALENDARS = 10;

const NO_TITLE = '(No title)';

/** A calendar the plan reads. `own` is the app's "My calendars": primary, owner or writer. */
export interface PlanCalendar {
  id: string;
  /** `summaryOverride` (the person's rename), else `summary`. */
  name: string;
  own: boolean;
  /** The person's primary calendar, the one place an attendee's `self` is the person. */
  primary?: true;
}

export interface CalendarChoice {
  /** In read order: primary, then own calendars, then everyone else's, each in list order. */
  chosen: PlanCalendar[];
  /** Ticked calendars past the cap, to be named as skipped. */
  overCap: PlanCalendar[];
}

/**
 * The ticked calendars to read, in read order, at most `cap` of them. Other people's
 * calendars come last, so the cap skips them before the person's own.
 */
export function chooseCalendars(entries: CalendarListEntry[], cap = MAX_PLAN_CALENDARS): CalendarChoice {
  const group = (entry: CalendarListEntry) => (entry.primary === true ? 0 : isOwn(entry) ? 1 : 2);
  const ordered = entries
    .filter((entry) => entry.selected === true && entry.deleted !== true)
    .sort((a, b) => group(a) - group(b))
    .map((entry) => ({
      id: entry.id,
      name: entry.summaryOverride ?? entry.summary,
      own: isOwn(entry),
      ...(entry.primary === true && { primary: true as const }),
    }));
  return { chosen: ordered.slice(0, cap), overCap: ordered.slice(cap) };
}

const isOwn = (entry: CalendarListEntry) =>
  entry.primary === true || entry.accessRole === 'owner' || entry.accessRole === 'writer';

/** The plan date in the zone, [00:00, next day 00:00), epoch ms: the span to ask Google for. */
export function dayBounds(date: string, timeZone: string): Interval {
  return { start: zonedInstant(date, 0, timeZone), end: zonedInstant(addDays(date, 1), 0, timeZone) };
}

export interface AllDayEvent {
  title: string;
  calendar: string;
  /** Other calendars the same event is on; present only when there are some. */
  alsoOn?: string[];
  mine: boolean;
}

export interface PlanEvent {
  /** `HH:mm` in the plan's zone; `00:00` when the event started the day before. */
  start: string;
  /** `HH:mm` in the plan's zone; `24:00` when the event runs to or past midnight. */
  end: string;
  title: string;
  calendar: string;
  alsoOn?: string[];
  /** On one of the person's own calendars, or the person is invited. */
  mine: boolean;
  /** `mine` and not shown as free: the event blocks the person's time. */
  busy: boolean;
  startedEarlier?: true;
  continuesNextDay?: true;
}

export interface DayEventsInput {
  /** Each calendar whose events were read, in read order, with Google's events. */
  calendars: { calendar: PlanCalendar; events: CalendarEvent[] }[];
  /** `YYYY-MM-DD`. */
  date: string;
  timeZone: string;
  /** The signed-in email: an attendee with it is the person (so is `self`, on the primary calendar). */
  email: string;
}

export interface DayEvents {
  /** Calendar read order, then Google's order. */
  allDay: AllDayEvent[];
  /** By start, then calendar read order. */
  events: PlanEvent[];
  /** The busy events' spans, clipped to the day, for the free-time math. */
  busy: Interval[];
}

/** One event copy kept for the result, with the instants the display fields came from. */
interface Kept {
  event: CalendarEvent;
  calendar: PlanCalendar;
  order: number;
  alsoOn: string[];
  mine: boolean;
  /** Timed events only: the event's own start and end, epoch ms. */
  span?: Interval;
}

/**
 * The plan date's events: declined, cancelled and working-location events dropped, copies of
 * one meeting on several calendars merged under the calendar read first.
 */
export function dayEvents({ calendars, date, timeZone, email }: DayEventsInput): DayEvents {
  const { start: dayStart, end: dayEnd } = dayBounds(date, timeZone);
  const me = email.toLowerCase();

  const kept: Kept[] = [];
  const byKey = new Map<string, Kept>();
  calendars.forEach(({ calendar, events }, order) => {
    for (const event of events) {
      if (event.status === 'cancelled' || event.eventType === 'workingLocation') continue;
      // `self` only on the primary calendar, where it is the person under whatever alias they
      // were invited as. On any other calendar `self` is that calendar (a colleague's: them).
      const attendee = event.attendees?.find(
        (candidate) => candidate.email?.toLowerCase() === me || (calendar.primary === true && candidate.self === true),
      );
      if (attendee?.responseStatus === 'declined') continue;
      const mine = calendar.own || attendee !== undefined;

      let span: Interval | undefined;
      let start: string | number;
      if (event.start.date !== undefined) {
        const end = event.end.date ?? addDays(event.start.date, 1);
        if (!(event.start.date <= date && date < end)) continue;
        start = event.start.date;
      } else {
        span = { start: Date.parse(event.start.dateTime ?? ''), end: Date.parse(event.end.dateTime ?? '') };
        // An event ending exactly at midnight belongs to the day before. NaN fails both tests.
        if (!(span.start < dayEnd && span.end > dayStart)) continue;
        start = span.start;
      }

      // Recurring instances share an iCalUID, so the start is part of the key.
      const key = event.iCalUID === undefined ? undefined : `${event.iCalUID} ${start}`;
      const first = key === undefined ? undefined : byKey.get(key);
      if (first) {
        first.alsoOn.push(calendar.name);
        first.mine ||= mine;
        continue;
      }
      const copy: Kept = { event, calendar, order, alsoOn: [], mine, ...(span && { span }) };
      kept.push(copy);
      if (key !== undefined) byKey.set(key, copy);
    }
  });

  const label = (copy: Kept) => ({
    title: copy.event.summary ?? NO_TITLE,
    calendar: copy.calendar.name,
    ...(copy.alsoOn.length > 0 && { alsoOn: copy.alsoOn }),
    mine: copy.mine,
  });

  const allDay = kept.filter((copy) => copy.span === undefined).map(label);
  // Array sort is stable, so equal starts on one calendar keep Google's order.
  const timed = kept
    .filter((copy): copy is Kept & { span: Interval } => copy.span !== undefined)
    .sort((a, b) => a.span.start - b.span.start || a.order - b.order);

  const events: PlanEvent[] = [];
  const busy: Interval[] = [];
  for (const copy of timed) {
    const { start, end } = copy.span;
    const isBusy = copy.mine && copy.event.transparency !== 'transparent';
    events.push({
      start: formatHm(Math.max(start, dayStart), timeZone),
      end: end >= dayEnd ? '24:00' : formatHm(end, timeZone),
      ...label(copy),
      busy: isBusy,
      ...(start < dayStart && { startedEarlier: true as const }),
      ...(end > dayEnd && { continuesNextDay: true as const }),
    });
    if (isBusy) busy.push({ start: Math.max(start, dayStart), end: Math.min(end, dayEnd) });
  }
  return { allDay, events, busy };
}
