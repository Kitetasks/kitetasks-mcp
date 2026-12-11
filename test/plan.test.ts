import { describe, expect, it } from 'vitest';
import type { CalendarEvent } from '../src/google/calendar-client';
import type { PlanCalendar } from '../src/plan/events';
import { buildPlan, type PlanInput } from '../src/plan/plan';
import type { TaskDTO } from '../src/tools/dto';

const TZ = 'Europe/Madrid';
/** A Friday in CET, UTC+1. */
const DATE = '2026-11-27';
const EMAIL = 'me@example.com';
/** 10:02 in Madrid on DATE. */
const NOW = new Date('2026-11-27T09:02:00Z');

const PRIMARY: PlanCalendar = { id: EMAIL, name: 'Me', own: true };
const WORK: PlanCalendar = { id: 'work', name: 'Work', own: true };
const COLLEAGUE: PlanCalendar = { id: 'ana@example.com', name: 'Ana', own: false };

const timed = (id: string, start: string, end: string, fields: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id,
  start: { dateTime: `${DATE}T${start}:00+01:00` },
  end: { dateTime: `${DATE}T${end}:00+01:00` },
  ...fields,
});

const task = (id: string, fields: Partial<TaskDTO> = {}): TaskDTO => ({
  id,
  title: id,
  status: 'needsAction',
  listId: 'inbox',
  listTitle: 'Inbox',
  ...fields,
});

const TASKS = [
  task('pay', { due: DATE, time: '16:00' }),
  task('email', { due: DATE }),
  task('call', { due: DATE, time: '09:30' }),
  task('tax', { due: '2026-11-25', priority: 'high' }),
  task('later', { due: '2026-12-01' }),
];

const input = (fields: Partial<PlanInput> = {}): PlanInput => ({
  date: DATE,
  timeZone: TZ,
  timeZoneSource: 'calendar',
  dayStart: 9 * 60,
  dayEnd: 18 * 60,
  now: NOW,
  email: EMAIL,
  calendars: { status: 'ok', reads: [], overCap: [] },
  tasks: TASKS,
  ...fields,
});

describe('buildPlan', () => {
  it('plans today: events from the calendars read, free time from now, pinned and queued tasks', () => {
    const plan = buildPlan(
      input({
        calendars: {
          status: 'ok',
          reads: [
            {
              calendar: PRIMARY,
              events: [
                { id: 'h', start: { date: DATE }, end: { date: '2026-11-28' }, summary: 'Holiday' },
                timed('gym', '09:00', '10:00', { summary: 'Gym' }),
                timed('p', '11:00', '12:00', { iCalUID: 'm1', summary: 'Planning' }),
              ],
            },
            {
              calendar: COLLEAGUE,
              events: [
                timed('c', '11:00', '12:00', { iCalUID: 'm1', summary: 'Planning' }),
                timed('f', '14:00', '15:00', { summary: 'Focus' }),
              ],
            },
          ],
          overCap: [],
        },
      }),
    );
    expect(plan).toStrictEqual({
      date: DATE,
      timeZone: TZ,
      timeZoneSource: 'calendar',
      window: { start: '09:00', end: '18:00' },
      now: '10:02',
      calendar: { status: 'ok', read: ['Me', 'Ana'], skipped: [] },
      allDay: [{ title: 'Holiday', calendar: 'Me', mine: true }],
      events: [
        { start: '09:00', end: '10:00', title: 'Gym', calendar: 'Me', mine: true, busy: true },
        { start: '11:00', end: '12:00', title: 'Planning', calendar: 'Me', alsoOn: ['Ana'], mine: true, busy: true },
        { start: '14:00', end: '15:00', title: 'Focus', calendar: 'Ana', mine: false, busy: false },
      ],
      free: [
        { start: '10:05', end: '11:00', minutes: 55 },
        { start: '12:00', end: '18:00', minutes: 360 },
      ],
      pinned: [
        { ...task('call', { due: DATE, time: '09:30' }), timePassed: true },
        { ...task('pay', { due: DATE, time: '16:00' }), timePassed: false },
      ],
      queue: [
        { ...task('tax', { due: '2026-11-25', priority: 'high' }), daysOverdue: 2 },
        task('email', { due: DATE }),
      ],
      queueTotal: 2,
      totals: { freeMinutes: 415, busyMinutes: 60, overdue: 1, dueToday: 3 },
    });
  });

  it('plans another day from day_start, with no now and no timePassed', () => {
    const call = task('call', { due: '2026-11-26', time: '09:30' });
    const plan = buildPlan(input({ date: '2026-11-26', timeZoneSource: 'argument', tasks: [call] }));
    expect(plan).not.toHaveProperty('now');
    expect(plan.timeZoneSource).toBe('argument');
    expect(plan.free).toStrictEqual([{ start: '09:00', end: '18:00', minutes: 540 }]);
    expect(plan.pinned).toStrictEqual([call]);
  });

  it('flags a window that is already over and echoes the window as asked', () => {
    const plan = buildPlan(input({ now: new Date('2026-11-27T17:30:00Z') }));
    expect(plan.now).toBe('18:30');
    expect(plan.window).toStrictEqual({ start: '09:00', end: '18:00' });
    expect(plan.windowOver).toBe(true);
    expect(plan.free).toStrictEqual([]);
    expect(plan.totals).toMatchObject({ freeMinutes: 0, busyMinutes: 0 });
  });

  it('names the calendars skipped over the cap and keeps the status ok', () => {
    const plan = buildPlan(
      input({
        calendars: {
          status: 'ok',
          reads: [{ calendar: PRIMARY, events: [] }],
          overCap: [
            { id: 'eleven', name: 'Team 11', own: false },
            { id: 'twelve', name: 'Team 12', own: false },
          ],
        },
      }),
    );
    expect(plan.calendar).toStrictEqual({
      status: 'ok',
      read: ['Me'],
      skipped: [
        { name: 'Team 11', reason: 'cap' },
        { name: 'Team 12', reason: 'cap' },
      ],
    });
  });

  it("reports partial when one calendar's events fail, and keeps the rest of the plan", () => {
    const plan = buildPlan(
      input({
        calendars: {
          status: 'ok',
          reads: [
            { calendar: PRIMARY, events: [timed('m', '12:00', '13:00', { summary: 'Lunch' })] },
            { calendar: WORK, failed: true },
          ],
          overCap: [{ id: 'eleven', name: 'Team 11', own: false }],
        },
      }),
    );
    expect(plan.calendar).toStrictEqual({
      status: 'partial',
      read: ['Me'],
      skipped: [
        { name: 'Work', reason: 'error' },
        { name: 'Team 11', reason: 'cap' },
      ],
    });
    expect(plan.events.map((event) => event.title)).toEqual(['Lunch']);
    expect(plan.totals.busyMinutes).toBe(60);
    expect(plan.queueTotal).toBe(2);
  });

  it('plans from tasks only when the calendar is not connected, with a note to relay', () => {
    const plan = buildPlan(input({ calendars: { status: 'not_connected' } }));
    expect(plan.calendar).toStrictEqual({
      status: 'not_connected',
      read: [],
      skipped: [],
      note: 'Calendar events are not included: reconnect KiteTasks and allow Google Calendar access to add them.',
    });
    expect(plan.allDay).toStrictEqual([]);
    expect(plan.events).toStrictEqual([]);
    expect(plan.free).toStrictEqual([{ start: '10:05', end: '18:00', minutes: 475 }]);
    expect(plan.pinned.map((t) => t.id)).toEqual(['call', 'pay']);
    expect(plan.queue.map((t) => t.id)).toEqual(['tax', 'email']);
    expect(plan.totals).toStrictEqual({ freeMinutes: 475, busyMinutes: 0, overdue: 1, dueToday: 3 });
  });

  it('reports a calendar list error without a note', () => {
    const plan = buildPlan(input({ calendars: { status: 'error' } }));
    expect(plan.calendar).toStrictEqual({ status: 'error', read: [], skipped: [] });
    expect(plan.events).toStrictEqual([]);
  });

  it('plans a clock-change day in wall time and elapsed minutes', () => {
    // Madrid skips 02:00 to 03:00 on 2027-03-28.
    const plan = buildPlan(
      input({
        date: '2027-03-28',
        dayStart: 0,
        dayEnd: 6 * 60,
        tasks: [],
        calendars: {
          status: 'ok',
          reads: [
            {
              calendar: PRIMARY,
              events: [
                {
                  id: 'e',
                  start: { dateTime: '2027-03-28T01:00:00+01:00' },
                  end: { dateTime: '2027-03-28T03:00:00+02:00' },
                  summary: 'Night train',
                },
              ],
            },
          ],
          overCap: [],
        },
      }),
    );
    expect(plan.window).toStrictEqual({ start: '00:00', end: '06:00' });
    expect(plan.events).toStrictEqual([
      { start: '01:00', end: '03:00', title: 'Night train', calendar: 'Me', mine: true, busy: true },
    ]);
    expect(plan.free).toStrictEqual([
      { start: '00:00', end: '01:00', minutes: 60 },
      { start: '03:00', end: '06:00', minutes: 180 },
    ]);
    expect(plan.totals).toMatchObject({ freeMinutes: 240, busyMinutes: 60 });
  });
});
