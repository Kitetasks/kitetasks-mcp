import { describe, expect, it } from 'vitest';
import type { CalendarEvent, CalendarListEntry } from '../src/google/calendar-client';
import { chooseCalendars, dayBounds, dayEvents, MAX_PLAN_CALENDARS, type PlanCalendar } from '../src/plan/events';

const TZ = 'Europe/Madrid';
/** A Friday in CET, UTC+1. */
const DATE = '2026-11-27';
const EMAIL = 'me@example.com';

const PRIMARY: PlanCalendar = { id: EMAIL, name: 'Me', own: true, primary: true };
const WORK: PlanCalendar = { id: 'work', name: 'Work', own: true };
const COLLEAGUE: PlanCalendar = { id: 'ana@example.com', name: 'Ana', own: false };

const entry = (id: string, fields: Partial<CalendarListEntry> = {}): CalendarListEntry => ({
  id,
  summary: id,
  accessRole: 'reader',
  selected: true,
  ...fields,
});

/** An instant on DATE, or another CET date, from a local `HH:mm`. */
const at = (hm: string, date = DATE) => Date.parse(`${date}T${hm}:00+01:00`);

/** A timed event on DATE between two local `HH:mm` times. */
const timed = (id: string, start: string, end: string, fields: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id,
  start: { dateTime: `${DATE}T${start}:00+01:00` },
  end: { dateTime: `${DATE}T${end}:00+01:00` },
  ...fields,
});

/** A timed event between two full RFC 3339 instants. */
const between = (id: string, start: string, end: string, fields: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id,
  start: { dateTime: start },
  end: { dateTime: end },
  ...fields,
});

const allDay = (id: string, start: string, end?: string, fields: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id,
  start: { date: start },
  end: end === undefined ? {} : { date: end },
  ...fields,
});

const run = (calendars: { calendar: PlanCalendar; events: CalendarEvent[] }[]) =>
  dayEvents({ calendars, date: DATE, timeZone: TZ, email: EMAIL });

describe('chooseCalendars', () => {
  it('keeps the ticked calendars that are not deleted, named as the person renamed them', () => {
    const { chosen, overCap } = chooseCalendars([
      entry(EMAIL, { primary: true, accessRole: 'owner', summaryOverride: 'Me' }),
      entry('hidden', { selected: false, accessRole: 'owner' }),
      { id: 'never-ticked', summary: 'Never ticked', accessRole: 'owner' },
      entry('gone', { deleted: true, accessRole: 'owner' }),
      entry('team', { summary: 'Team', accessRole: 'writer' }),
      entry('holidays', { summary: 'Holidays in Spain' }),
    ]);
    expect(chosen).toStrictEqual([
      { id: EMAIL, name: 'Me', own: true, primary: true },
      { id: 'team', name: 'Team', own: true },
      { id: 'holidays', name: 'Holidays in Spain', own: false },
    ]);
    expect(overCap).toStrictEqual([]);
  });

  it("reads the primary calendar first, then the person's own, then everyone else's, each in list order", () => {
    const { chosen } = chooseCalendars([
      entry('ana', { accessRole: 'reader' }),
      entry('side', { accessRole: 'owner' }),
      entry('busy-only', { accessRole: 'freeBusyReader' }),
      entry(EMAIL, { primary: true, accessRole: 'owner' }),
      entry('team', { accessRole: 'writer' }),
    ]);
    expect(chosen.map((calendar) => calendar.id)).toEqual([EMAIL, 'side', 'team', 'ana', 'busy-only']);
  });

  it("caps the calendars read, skipping other people's calendars before own ones", () => {
    const others = Array.from({ length: 8 }, (_, i) => entry(`other${i + 1}`));
    const own = Array.from({ length: 3 }, (_, i) => entry(`own${i + 1}`, { accessRole: 'owner' }));
    const primary = entry(EMAIL, { primary: true, accessRole: 'owner' });
    const { chosen, overCap } = chooseCalendars([...others, primary, ...own]);
    expect(MAX_PLAN_CALENDARS).toBe(10);
    expect(chosen.map((calendar) => calendar.id)).toEqual([
      EMAIL,
      'own1',
      'own2',
      'own3',
      'other1',
      'other2',
      'other3',
      'other4',
      'other5',
      'other6',
    ]);
    expect(overCap).toStrictEqual([
      { id: 'other7', name: 'other7', own: false },
      { id: 'other8', name: 'other8', own: false },
    ]);
  });
});

describe('dayBounds', () => {
  it("spans the plan date's local midnight to the next, 23 hours on a spring-forward day", () => {
    expect(dayBounds(DATE, TZ)).toStrictEqual({ start: at('00:00'), end: at('00:00', '2026-11-28') });
    const { start, end } = dayBounds('2027-03-28', TZ);
    expect(new Date(start).toISOString()).toBe('2027-03-27T23:00:00.000Z');
    expect((end - start) / 3_600_000).toBe(23);
  });
});

describe('dayEvents', () => {
  it('labels each event with its calendar and orders by start, then calendar read order', () => {
    const { events } = run([
      {
        calendar: PRIMARY,
        events: [
          timed('a', '11:00', '12:00', { summary: 'Standup' }),
          timed('b', '09:00', '10:00', { summary: 'Gym' }),
        ],
      },
      { calendar: WORK, events: [timed('c', '09:00', '09:30', { summary: 'Review' })] },
    ]);
    expect(events).toStrictEqual([
      { start: '09:00', end: '10:00', title: 'Gym', calendar: 'Me', mine: true, busy: true },
      { start: '09:00', end: '09:30', title: 'Review', calendar: 'Work', mine: true, busy: true },
      { start: '11:00', end: '12:00', title: 'Standup', calendar: 'Me', mine: true, busy: true },
    ]);
  });

  it('lists a meeting on several calendars once, under the calendar read first, also on the others', () => {
    const attendees = [
      { email: EMAIL, self: true, responseStatus: 'accepted' },
      { email: 'ana@example.com', responseStatus: 'accepted' },
    ];
    const { events, busy } = run([
      { calendar: PRIMARY, events: [timed('p', '10:00', '11:00', { iCalUID: 'm1', summary: 'Planning', attendees })] },
      // The same instant written in UTC is the same start.
      {
        calendar: WORK,
        events: [between('w', '2026-11-27T09:00:00Z', '2026-11-27T10:00:00Z', { iCalUID: 'm1', summary: 'Planning' })],
      },
      {
        calendar: COLLEAGUE,
        events: [timed('c', '10:00', '11:00', { iCalUID: 'm1', summary: 'Planning', attendees })],
      },
    ]);
    expect(events).toStrictEqual([
      {
        start: '10:00',
        end: '11:00',
        title: 'Planning',
        calendar: 'Me',
        alsoOn: ['Work', 'Ana'],
        mine: true,
        busy: true,
      },
    ]);
    expect(busy).toStrictEqual([{ start: at('10:00'), end: at('11:00') }]);
  });

  it('merges only copies with the same start, and never events without an iCalUID', () => {
    const { events } = run([
      {
        calendar: PRIMARY,
        events: [timed('r1', '09:00', '09:15', { iCalUID: 'daily' }), timed('x', '12:00', '13:00')],
      },
      { calendar: WORK, events: [timed('r2', '17:00', '17:15', { iCalUID: 'daily' }), timed('y', '12:00', '13:00')] },
    ]);
    expect(events.map((event) => [event.start, event.calendar, event.alsoOn])).toEqual([
      ['09:00', 'Me', undefined],
      ['12:00', 'Me', undefined],
      ['12:00', 'Work', undefined],
      ['17:00', 'Work', undefined],
    ]);
  });

  it('marks a merged event mine when any copy is, even when the copy kept is not', () => {
    const { events } = run([
      { calendar: COLLEAGUE, events: [timed('c', '14:00', '15:00', { iCalUID: 'x', summary: 'Offsite' })] },
      { calendar: WORK, events: [timed('w', '14:00', '15:00', { iCalUID: 'x', summary: 'Offsite' })] },
    ]);
    expect(events).toStrictEqual([
      { start: '14:00', end: '15:00', title: 'Offsite', calendar: 'Ana', alsoOn: ['Work'], mine: true, busy: true },
    ]);
  });

  it('drops cancelled events, working-location events and meetings the person declined', () => {
    const { allDay: allDayEvents, events } = run([
      {
        calendar: PRIMARY,
        events: [
          timed('cx', '09:00', '10:00', { status: 'cancelled', summary: 'Cancelled' }),
          timed('wl', '09:00', '17:00', { eventType: 'workingLocation', summary: 'Office' }),
          allDay('wl-day', DATE, '2026-11-28', { eventType: 'workingLocation', summary: 'Home' }),
          timed('d', '11:00', '12:00', {
            summary: 'Declined',
            attendees: [{ email: 'Me@Example.com', self: true, responseStatus: 'declined' }],
          }),
          timed('k', '13:00', '14:00', { summary: 'Kept' }),
        ],
      },
    ]);
    expect(allDayEvents).toStrictEqual([]);
    expect(events.map((event) => event.title)).toEqual(['Kept']);
  });

  it('drops a meeting the person declined under an alias address, on their primary calendar', () => {
    const { events, busy } = run([
      {
        calendar: PRIMARY,
        events: [
          timed('alias', '11:00', '12:00', {
            summary: 'Invited as an alias',
            attendees: [
              { email: 'boss@example.com', responseStatus: 'accepted' },
              { email: 'me@example.co.uk', self: true, responseStatus: 'declined' },
            ],
          }),
        ],
      },
    ]);
    expect(events).toStrictEqual([]);
    expect(busy).toStrictEqual([]);
  });

  it('keeps a meeting whose self attendee declined on an own calendar that is not the primary', () => {
    // There `self` is that calendar, not the person.
    const { events } = run([
      {
        calendar: WORK,
        events: [
          timed('room', '11:00', '12:00', {
            summary: 'Booked',
            attendees: [{ email: 'work', self: true, responseStatus: 'declined' }],
          }),
        ],
      },
    ]);
    expect(events.map((event) => event.title)).toEqual(['Booked']);
  });

  it("drops a meeting the person declined on a colleague's calendar, where self is the colleague", () => {
    const { events } = run([
      {
        calendar: COLLEAGUE,
        events: [
          timed('m', '10:00', '11:00', {
            summary: 'One to one',
            attendees: [
              { email: 'ana@example.com', self: true, responseStatus: 'accepted' },
              { email: 'ME@example.com', responseStatus: 'declined' },
            ],
          }),
          timed('n', '12:00', '13:00', {
            summary: 'Lunch',
            attendees: [
              { email: 'ana@example.com', self: true, responseStatus: 'declined' },
              { email: EMAIL, responseStatus: 'accepted' },
            ],
          }),
        ],
      },
    ]);
    expect(events).toStrictEqual([
      { start: '12:00', end: '13:00', title: 'Lunch', calendar: 'Ana', mine: true, busy: true },
    ]);
  });

  it("lists other people's events as not the person's time, unless the person is invited", () => {
    const { events, busy } = run([
      {
        calendar: COLLEAGUE,
        events: [
          timed('a', '09:00', '10:00', { summary: 'Focus' }),
          timed('b', '11:00', '12:00', {
            summary: 'Sync',
            attendees: [
              { email: 'ana@example.com', self: true, responseStatus: 'accepted' },
              { email: EMAIL, responseStatus: 'needsAction' },
            ],
          }),
        ],
      },
    ]);
    expect(events).toStrictEqual([
      { start: '09:00', end: '10:00', title: 'Focus', calendar: 'Ana', mine: false, busy: false },
      { start: '11:00', end: '12:00', title: 'Sync', calendar: 'Ana', mine: true, busy: true },
    ]);
    expect(busy).toStrictEqual([{ start: at('11:00'), end: at('12:00') }]);
  });

  it('lists free-shown events without blocking time; out of office blocks it', () => {
    const { events, busy } = run([
      {
        calendar: PRIMARY,
        events: [
          timed('f', '13:00', '14:00', { summary: 'Lunch', transparency: 'transparent' }),
          timed('o', '15:00', '17:00', { summary: 'Out of office', eventType: 'outOfOffice' }),
        ],
      },
    ]);
    expect(events).toStrictEqual([
      { start: '13:00', end: '14:00', title: 'Lunch', calendar: 'Me', mine: true, busy: false },
      { start: '15:00', end: '17:00', title: 'Out of office', calendar: 'Me', mine: true, busy: true },
    ]);
    expect(busy).toStrictEqual([{ start: at('15:00'), end: at('17:00') }]);
  });

  it('puts all-day events covering the date in allDay, multi-day ones included, and never blocks time', () => {
    const { allDay: allDayEvents, events, busy } = run([
      {
        calendar: PRIMARY,
        events: [
          allDay('one', DATE, '2026-11-28', { summary: 'Holiday' }),
          allDay('multi', '2026-11-25', '2026-11-30', { iCalUID: 'conf', summary: 'Conference' }),
          allDay('ended', '2026-11-26', DATE, { summary: 'Yesterday' }),
          allDay('later', '2026-11-28', '2026-11-29', { summary: 'Tomorrow' }),
          allDay('no-end', DATE, undefined, { summary: 'No end date' }),
        ],
      },
      {
        calendar: WORK,
        events: [allDay('multi-copy', '2026-11-25', '2026-11-30', { iCalUID: 'conf', summary: 'Conference' })],
      },
      { calendar: COLLEAGUE, events: [allDay('away', DATE, '2026-11-28', { summary: 'Ana away' })] },
    ]);
    expect(allDayEvents).toStrictEqual([
      { title: 'Holiday', calendar: 'Me', mine: true },
      { title: 'Conference', calendar: 'Me', alsoOn: ['Work'], mine: true },
      { title: 'No end date', calendar: 'Me', mine: true },
      { title: 'Ana away', calendar: 'Ana', mine: false },
    ]);
    expect(events).toStrictEqual([]);
    expect(busy).toStrictEqual([]);
  });

  it('clips timed events to the day and flags the ones that cross midnight', () => {
    const { events, busy } = run([
      {
        calendar: PRIMARY,
        events: [
          between('night', '2026-11-26T22:00:00+01:00', '2026-11-27T01:30:00+01:00', { summary: 'Night shift' }),
          between('flight', '2026-11-27T23:00:00+01:00', '2026-11-28T02:00:00+01:00', { summary: 'Flight' }),
          between('party', '2026-11-27T22:00:00+01:00', '2026-11-28T00:00:00+01:00', { summary: 'Party' }),
          between('yesterday', '2026-11-26T20:00:00+01:00', '2026-11-27T00:00:00+01:00', { summary: 'Yesterday' }),
          between('retreat', '2026-11-26T12:00:00+01:00', '2026-11-28T12:00:00+01:00', { summary: 'Retreat' }),
        ],
      },
    ]);
    const base = { calendar: 'Me', mine: true, busy: true };
    expect(events).toStrictEqual([
      { start: '00:00', end: '24:00', title: 'Retreat', ...base, startedEarlier: true, continuesNextDay: true },
      { start: '00:00', end: '01:30', title: 'Night shift', ...base, startedEarlier: true },
      { start: '22:00', end: '24:00', title: 'Party', ...base },
      { start: '23:00', end: '24:00', title: 'Flight', ...base, continuesNextDay: true },
    ]);
    const dayStart = at('00:00');
    const dayEnd = at('00:00', '2026-11-28');
    expect(busy).toStrictEqual([
      { start: dayStart, end: dayEnd },
      { start: dayStart, end: at('01:30') },
      { start: at('22:00'), end: dayEnd },
      { start: at('23:00'), end: dayEnd },
    ]);
  });

  it('titles an event Google sends without a summary "(No title)"', () => {
    const { allDay: allDayEvents, events } = run([
      { calendar: COLLEAGUE, events: [timed('private', '10:00', '11:00'), allDay('private-day', DATE, '2026-11-28')] },
    ]);
    expect(events.map((event) => event.title)).toEqual(['(No title)']);
    expect(allDayEvents.map((event) => event.title)).toEqual(['(No title)']);
  });
});
