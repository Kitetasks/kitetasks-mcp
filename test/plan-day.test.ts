import { describe, expect, it, vi } from 'vitest';
import type { FetchFn } from '../src/env';
import { callTool } from '../src/mcp';
import { SEPARATOR } from '../src/notes/encoder';
import { MAX_PLAN_CALENDARS } from '../src/plan/events';
import { ToolError } from '../src/tools/errors';
import { planDay } from '../src/tools/plan-day';
import type { Args } from '../src/tools/validate';
import { makeContext } from './context';
import { googleError, googleMock, type RecordedRequest, type Reply, routes } from './google-mock';

type Table = Record<string, (request: RecordedRequest) => Reply>;

/** The fixed clock's date, in Madrid and in UTC alike. */
const DATE = '2026-11-27';
const CALENDAR_LIST = 'GET /calendar/v3/users/me/calendarList';
const eventsOf = (calendarId: string) => `GET /calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`;

const entry = (id: string, fields: Record<string, unknown> = {}) => ({
  id,
  summary: id,
  accessRole: 'owner',
  selected: true,
  ...fields,
});
const PRIMARY = entry('me@example.com', { summary: 'Me', primary: true, timeZone: 'Europe/Madrid' });
const WORK = entry('work', { summary: 'Work' });
const calendarList =
  (...entries: object[]) =>
  (): Reply => ({ body: { items: entries } });
const noEvents = (): Reply => ({ body: { items: [] } });
const timed = (summary: string, start: string, end: string) => ({
  id: summary,
  summary,
  start: { dateTime: `${DATE}T${start}:00+01:00` },
  end: { dateTime: `${DATE}T${end}:00+01:00` },
});

/** One list: a task pinned at 16:00 on DATE, one overdue, one due later. */
const TASKS: Table = {
  'GET /users/@me/lists': () => ({ body: { items: [{ id: 'L1', title: 'Inbox' }] } }),
  'GET /lists/L1/tasks': () => ({
    body: {
      items: [
        {
          id: 'pay',
          title: 'Pay rent',
          notes: `Bring cash\n\n${SEPARATOR}\nTime: 16:00`,
          due: `${DATE}T00:00:00.000Z`,
          status: 'needsAction',
        },
        { id: 'tax', title: 'File taxes', due: '2026-11-25T00:00:00.000Z', status: 'needsAction' },
        { id: 'later', title: 'Later', due: '2026-12-01T00:00:00.000Z', status: 'needsAction' },
      ],
    },
  }),
};

interface Plan {
  date: string;
  timeZone: string;
  timeZoneSource: string;
  now?: string;
  calendar: { status: string; read: string[]; skipped: { name: string; reason: string }[]; note?: string };
  events: { title: string; calendar: string }[];
  pinned: { id: string }[];
  queue: { id: string }[];
  totals: { overdue: number; dueToday: number };
}

function setup(table: Table, overrides: Parameters<typeof makeContext>[1] = {}) {
  const mock = googleMock(routes({ ...TASKS, ...table }));
  return { ctx: makeContext(mock.fetchFn, overrides), requests: mock.requests };
}
async function plan(args: Args, table: Table, overrides: Parameters<typeof makeContext>[1] = {}) {
  const { ctx, requests } = setup(table, overrides);
  return { plan: JSON.parse(await planDay(args, ctx)) as Plan, requests };
}
/** Like setup, but the calendar list goes unanswered until `answerCalendarList` is called. */
function holdCalendarList(table: Table) {
  let answerCalendarList = () => {};
  const held = new Promise<void>((resolve) => {
    answerCalendarList = resolve;
  });
  const mock = googleMock(routes({ ...TASKS, ...table }));
  const fetchFn: FetchFn = async (input, init) => {
    if (String(input).includes('/calendarList')) await held;
    return mock.fetchFn(input, init);
  };
  return { ctx: makeContext(fetchFn), requests: mock.requests, answerCalendarList };
}
/** Like setup, on a Worker on the Free plan: the 51st fetch of the call throws, as the runtime does. */
function onFreePlan(table: Table) {
  const mock = googleMock(routes({ ...TASKS, ...table }));
  let made = 0;
  const fetchFn: FetchFn = async (input, init) => {
    made += 1;
    if (made > 50) throw new Error('Too many subrequests.');
    return mock.fetchFn(input, init);
  };
  return { ctx: makeContext(fetchFn), requests: mock.requests };
}
/** `count` task lists, each holding one overdue task. */
function manyLists(count: number): Table {
  const ids = Array.from({ length: count }, (_, index) => `L${index + 1}`);
  const table: Table = { 'GET /users/@me/lists': () => ({ body: { items: ids.map((id) => ({ id, title: id })) } }) };
  for (const id of ids) {
    table[`GET /lists/${id}/tasks`] = () => ({
      body: { items: [{ id: `t-${id}`, title: id, due: '2026-11-25T00:00:00.000Z', status: 'needsAction' }] },
    });
  }
  return table;
}
/** Every events page names another, as on a calendar with more events than the plan reads. */
const endlessEvents = (request: RecordedRequest): Reply => ({
  body: { items: [timed(request.query.pageToken ?? 'First page', '11:00', '11:30')], nextPageToken: 'more' },
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const calls = (requests: RecordedRequest[]) => requests.map((r) => `${r.method} ${r.path}`);
const eventReads = (requests: RecordedRequest[]) => requests.filter((r) => r.path.endsWith('/events'));
const messageOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ToolError) return error.message;
    throw error;
  }
  throw new Error('did not throw');
};
/** The plan as it reads with no calendar events: the tasks alone. */
const TASKS_ONLY = { pinned: [{ id: 'pay' }], queue: [{ id: 'tax' }], totals: { overdue: 1, dueToday: 1 } };

describe('plan_day', () => {
  it('plans the day from the open tasks and every ticked calendar, through the tool call', async () => {
    const { ctx, requests } = setup({
      [CALENDAR_LIST]: calendarList(PRIMARY, WORK, entry('hidden', { selected: false })),
      [eventsOf(PRIMARY.id)]: () => ({ body: { items: [timed('Standup', '09:30', '10:00')] } }),
      [eventsOf('work')]: () => ({ body: { items: [timed('Review', '14:00', '15:00')] } }),
      [eventsOf('hidden')]: noEvents,
    });
    const result = await callTool('plan_day', {}, ctx);
    expect(result.isError).toBeUndefined();
    const first = result.content[0];
    const plan = JSON.parse(first?.type === 'text' ? first.text : '');
    expect(plan).toMatchObject({
      date: DATE,
      timeZone: 'Europe/Madrid',
      timeZoneSource: 'calendar',
      window: { start: '09:00', end: '18:00' },
      now: '10:02',
      calendar: { status: 'ok', read: ['Me', 'Work'], skipped: [] },
      events: [
        { start: '09:30', end: '10:00', title: 'Standup', calendar: 'Me', mine: true, busy: true },
        { start: '14:00', end: '15:00', title: 'Review', calendar: 'Work', mine: true, busy: true },
      ],
      free: [
        { start: '10:05', end: '14:00', minutes: 235 },
        { start: '15:00', end: '18:00', minutes: 180 },
      ],
      pinned: [{ id: 'pay', title: 'Pay rent', time: '16:00', notes: 'Bring cash', listTitle: 'Inbox' }],
      queue: [{ id: 'tax', title: 'File taxes', daysOverdue: 2 }],
      queueTotal: 1,
      totals: { freeMinutes: 415, busyMinutes: 60, overdue: 1, dueToday: 1 },
    });
    // The unticked calendar is never read. Each read asks for the plan date in the person's zone.
    expect(eventReads(requests).map((r) => r.path)).toEqual([
      '/calendar/v3/calendars/me%40example.com/events',
      '/calendar/v3/calendars/work/events',
    ]);
    for (const read of eventReads(requests)) {
      expect(read.query).toMatchObject({
        timeZone: 'Europe/Madrid',
        timeMin: '2026-11-26T23:00:00.000Z',
        timeMax: '2026-11-27T23:00:00.000Z',
      });
    }
  });

  describe('arguments', () => {
    const HH_MM = 'Expected a 24-hour wall-clock time in HH:mm format, e.g. "09:30" — no am/pm, no date.';
    const DEFAULTS = 'When omitted, day_start is 09:00 and day_end is 18:00.';
    it.each<[string, Args, string]>([
      [
        'an unreal date',
        { date: '2026-02-30' },
        `Invalid date '2026-02-30'. Expected a real calendar date in YYYY-MM-DD format, e.g. "2026-08-15".`,
      ],
      [
        'an unknown time zone',
        { time_zone: 'Mars/Olympus' },
        `Unknown time_zone 'Mars/Olympus'. Expected an IANA time zone name, e.g. "Europe/Madrid".`,
      ],
      [
        'an offset time zone, which Intl takes but is not an IANA name',
        { time_zone: '+05:00' },
        `Unknown time_zone '+05:00'. Expected an IANA time zone name, e.g. "Europe/Madrid".`,
      ],
      [
        'a compact offset time zone',
        { time_zone: '-0330' },
        `Unknown time_zone '-0330'. Expected an IANA time zone name, e.g. "Europe/Madrid".`,
      ],
      [
        'a year before 1970, which the date arithmetic would read as 19xx',
        { date: '0026-11-27' },
        `Invalid date '0026-11-27'. Expected a date from 1970 on, in YYYY-MM-DD format, e.g. "2026-08-15".`,
      ],
      ['a day_start of 24:00', { day_start: '24:00' }, `Invalid day_start '24:00'. ${HH_MM}`],
      ['a malformed day_start', { day_start: '9am' }, `Invalid day_start '9am'. ${HH_MM}`],
      ['a malformed day_end', { day_end: '18:60' }, `Invalid day_end '18:60'. ${HH_MM}`],
      [
        'a day_end before the default day_start',
        { day_end: '08:00' },
        `day_end (08:00) must be after day_start (09:00). ${DEFAULTS}`,
      ],
      [
        'an empty window',
        { day_start: '12:00', day_end: '12:00' },
        `day_end (12:00) must be after day_start (12:00). ${DEFAULTS}`,
      ],
      [
        'another account, ahead of the other checks',
        { account: 'other@example.com', date: 'tomorrow' },
        "Unknown account 'other@example.com'. Available accounts: me@example.com.",
      ],
    ])('rejects %s, with no request', async (_case, args, message) => {
      const { ctx, requests } = setup({});
      expect(await messageOf(planDay(args, ctx))).toBe(message);
      expect(requests).toHaveLength(0);
    });

    it.each<[string, string]>([
      ['Etc/GMT-5', 'Etc/GMT-5'],
      ['America/Port-au-Prince', 'America/Port-au-Prince'],
      ['GMT+0', 'UTC'],
    ])('takes the IANA name %s, signs and all', async (name, canonical) => {
      const { plan: result } = await plan(
        { time_zone: name },
        { [CALENDAR_LIST]: calendarList(PRIMARY), [eventsOf(PRIMARY.id)]: noEvents },
      );
      expect(result).toMatchObject({ timeZone: canonical, timeZoneSource: 'argument' });
    });

    it('takes 24:00 as a day_end, the end of the day, and shows it as 24:00', async () => {
      const { plan: result } = await plan(
        { date: '2026-11-30', day_start: '18:00', day_end: '24:00' },
        { [CALENDAR_LIST]: calendarList(PRIMARY), [eventsOf(PRIMARY.id)]: noEvents },
      );
      expect(result).toMatchObject({
        window: { start: '18:00', end: '24:00' },
        free: [{ start: '18:00', end: '24:00', minutes: 360 }],
      });
    });

    it('takes a working window and the signed-in account in any case', async () => {
      const { plan: result } = await plan(
        { account: 'ME@example.com', date: '2026-11-30', day_start: '7:30', day_end: '12:00' },
        { [CALENDAR_LIST]: calendarList(PRIMARY), [eventsOf(PRIMARY.id)]: noEvents },
      );
      expect(result).toMatchObject({ date: '2026-11-30', window: { start: '07:30', end: '12:00' } });
      expect(result.now).toBeUndefined();
    });
  });

  describe('time zone', () => {
    it('plans in time_zone, by its canonical name, reading the clock once for the default date', async () => {
      // 00:30 on the 28th in Madrid, still the 27th in New York and in UTC.
      const now = vi.fn(() => new Date('2026-11-27T23:30:00Z'));
      const { plan: result, requests } = await plan(
        { time_zone: 'europe/madrid' },
        {
          [CALENDAR_LIST]: calendarList({ ...PRIMARY, timeZone: 'America/New_York' }),
          [eventsOf(PRIMARY.id)]: noEvents,
        },
        { now },
      );
      expect(result).toMatchObject({
        date: '2026-11-28',
        timeZone: 'Europe/Madrid',
        timeZoneSource: 'argument',
        now: '00:30',
      });
      expect(eventReads(requests)[0]?.query).toMatchObject({
        timeZone: 'Europe/Madrid',
        timeMin: '2026-11-27T23:00:00.000Z',
        timeMax: '2026-11-28T23:00:00.000Z',
      });
      expect(now).toHaveBeenCalledTimes(1);
    });

    it("plans in the primary calendar's time zone when time_zone is omitted", async () => {
      // 22:00 on the 26th in New York.
      const { plan: result, requests } = await plan(
        {},
        {
          [CALENDAR_LIST]: calendarList(WORK, { ...PRIMARY, timeZone: 'America/New_York' }),
          [eventsOf(PRIMARY.id)]: noEvents,
          [eventsOf('work')]: noEvents,
        },
        { now: () => new Date('2026-11-27T03:00:00Z') },
      );
      expect(result).toMatchObject({
        date: '2026-11-26',
        timeZone: 'America/New_York',
        timeZoneSource: 'calendar',
        now: '22:00',
      });
      expect(eventReads(requests)[0]?.query).toMatchObject({
        timeZone: 'America/New_York',
        timeMin: '2026-11-26T05:00:00.000Z',
        timeMax: '2026-11-27T05:00:00.000Z',
      });
    });

    it.each<[string, object[]]>([
      ['has no time zone', [{ ...PRIMARY, timeZone: undefined }]],
      ['has a time zone Intl does not know', [{ ...PRIMARY, timeZone: 'Not/AZone' }]],
      ['is not in the list', [WORK]],
    ])('falls back to UTC when the primary calendar %s', async (_case, entries) => {
      const { plan: result, requests } = await plan(
        {},
        { [CALENDAR_LIST]: calendarList(...entries), [eventsOf(PRIMARY.id)]: noEvents, [eventsOf('work')]: noEvents },
      );
      expect(result).toMatchObject({ date: DATE, timeZone: 'UTC', timeZoneSource: 'utc', now: '09:02' });
      expect(eventReads(requests)[0]?.query).toMatchObject({
        timeZone: 'UTC',
        timeMin: '2026-11-27T00:00:00.000Z',
        timeMax: '2026-11-28T00:00:00.000Z',
      });
    });

    it.each<[string, Args, boolean]>([
      ['alongside the calendar list when time_zone is given', { time_zone: 'Europe/Madrid' }, true],
      ['after the calendar list otherwise, as its primary calendar sets the day', {}, false],
    ])('reads the tasks %s', async (_case, args, readEarly) => {
      const { ctx, requests, answerCalendarList } = holdCalendarList({
        [CALENDAR_LIST]: calendarList(PRIMARY),
        [eventsOf(PRIMARY.id)]: noEvents,
      });
      const planned = planDay(args, ctx);
      await settle();
      expect(calls(requests).includes('GET /users/@me/lists')).toBe(readEarly);
      answerCalendarList();
      await planned;
      expect(eventReads(requests)).toHaveLength(1);
    });
  });

  describe('calendar trouble', () => {
    it.each(['insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT'])(
      'plans from the tasks alone, as not_connected, when the grant lacks the calendar scope (%s)',
      async (reason) => {
        const { plan: result, requests } = await plan(
          { date: DATE },
          { [CALENDAR_LIST]: () => googleError(403, 'Insufficient Permission', reason) },
        );
        expect(result).toMatchObject({
          timeZone: 'UTC',
          timeZoneSource: 'utc',
          calendar: {
            status: 'not_connected',
            read: [],
            skipped: [],
            note: 'Calendar events are not included: reconnect KiteTasks and allow Google Calendar access to add them.',
          },
          events: [],
          ...TASKS_ONLY,
        });
        expect(eventReads(requests)).toHaveLength(0);
      },
    );

    it.each<[string, () => Reply]>([
      ['a server error', () => googleError(500, 'Backend Error', 'backendError')],
      ['a 403 for another reason', () => googleError(403, 'Rate Limit Exceeded', 'rateLimitExceeded')],
      [
        'a missing-scope reason on another status',
        () => googleError(400, 'Insufficient Permission', 'insufficientPermissions'),
      ],
      [
        'a network failure',
        () => {
          throw new TypeError('fetch failed');
        },
      ],
    ])('plans from the tasks alone, as error, when the calendar list fails with %s', async (_case, reply) => {
      const { plan: result, requests } = await plan({ date: DATE }, { [CALENDAR_LIST]: reply });
      expect(result).toMatchObject({
        timeZoneSource: 'utc',
        calendar: { status: 'error', read: [], skipped: [] },
        ...TASKS_ONLY,
      });
      expect(result.calendar.note).toBeUndefined();
      expect(eventReads(requests)).toHaveLength(0);
    });

    it('keeps time_zone when the calendar list fails', async () => {
      const { plan: result } = await plan(
        { time_zone: 'Europe/Madrid' },
        { [CALENDAR_LIST]: () => googleError(500, 'Backend Error', 'backendError') },
      );
      expect(result).toMatchObject({
        timeZone: 'Europe/Madrid',
        timeZoneSource: 'argument',
        calendar: { status: 'error' },
      });
    });

    it("reports partial when one calendar's events fail, and keeps the others' events", async () => {
      const { plan: result } = await plan(
        {},
        {
          [CALENDAR_LIST]: calendarList(PRIMARY, WORK),
          [eventsOf(PRIMARY.id)]: () => ({ body: { items: [timed('Standup', '09:30', '10:00')] } }),
          [eventsOf('work')]: () => googleError(500, 'Backend Error', 'backendError'),
        },
      );
      expect(result.calendar).toEqual({
        status: 'partial',
        read: ['Me'],
        skipped: [{ name: 'Work', reason: 'error' }],
      });
      expect(result.events.map((event) => event.title)).toEqual(['Standup']);
      expect(result).toMatchObject(TASKS_ONLY);
    });

    it.each(['insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT'])(
      'plans from the tasks alone, as not_connected, when only the events scope is missing (%s)',
      async (reason) => {
        const { plan: result, requests } = await plan(
          {},
          {
            [CALENDAR_LIST]: calendarList(PRIMARY, WORK),
            [eventsOf(PRIMARY.id)]: () => googleError(403, 'Insufficient Permission', reason),
            [eventsOf('work')]: () => googleError(403, 'Insufficient Permission', reason),
          },
        );
        expect(result.calendar).toEqual({
          status: 'not_connected',
          read: [],
          skipped: [],
          note: 'Calendar events are not included: reconnect KiteTasks and allow Google Calendar access to add them.',
        });
        expect(result).toMatchObject({ timeZone: 'Europe/Madrid', events: [], ...TASKS_ONLY });
        expect(eventReads(requests)).toHaveLength(2);
      },
    );

    it('reports partial, keeping what was read, when a calendar has more events than the plan reads', async () => {
      const { plan: result, requests } = await plan(
        {},
        { [CALENDAR_LIST]: calendarList(PRIMARY, WORK), [eventsOf(PRIMARY.id)]: endlessEvents, [eventsOf('work')]: noEvents },
      );
      expect(eventReads(requests).filter((r) => r.path.includes('me%40example.com'))).toHaveLength(2);
      expect(result.calendar).toEqual({
        status: 'partial',
        read: ['Me', 'Work'],
        skipped: [{ name: 'Me', reason: 'too_many_events' }],
      });
      expect(result.events.map((event) => event.title)).toEqual(['First page', 'more']);
    });

    it(`reads at most ${MAX_PLAN_CALENDARS} calendars, skipping other people's first and naming them`, async () => {
      const others = ['r1', 'r2', 'r3', 'r4', 'r5'].map((id) => entry(id, { accessRole: 'reader' }));
      const own = ['o1', 'o2', 'o3', 'o4', 'o5', 'o6'].map((id) => entry(id, { accessRole: 'writer' }));
      const entries = [...others, PRIMARY, ...own, entry('unticked', { selected: false })];
      const table: Table = { [CALENDAR_LIST]: calendarList(...entries) };
      for (const { id } of entries) table[eventsOf(id)] = noEvents;

      const { plan: result, requests } = await plan({}, table);
      expect(eventReads(requests).map((r) => decodeURIComponent(r.path.split('/')[4] ?? ''))).toEqual([
        'me@example.com',
        'o1',
        'o2',
        'o3',
        'o4',
        'o5',
        'o6',
        'r1',
        'r2',
        'r3',
      ]);
      expect(result.calendar).toEqual({
        status: 'ok',
        read: ['Me', 'o1', 'o2', 'o3', 'o4', 'o5', 'o6', 'r1', 'r2', 'r3'],
        skipped: [
          { name: 'r4', reason: 'cap' },
          { name: 'r5', reason: 'cap' },
        ],
      });
    });
  });

  describe('subrequest budget', () => {
    it('reads only the calendars the task reads leave room for, naming the rest, so the plan still comes back', async () => {
      // The calendar list, the task lists and 39 list reads leave 9 of the 50 fetches for events.
      const own = ['o1', 'o2', 'o3', 'o4', 'o5', 'o6', 'o7', 'o8', 'o9'].map((id) => entry(id));
      const table: Table = { ...manyLists(39), [CALENDAR_LIST]: calendarList(PRIMARY, ...own) };
      for (const { id } of [PRIMARY, ...own]) table[eventsOf(id)] = noEvents;
      const { ctx, requests } = onFreePlan(table);

      const result = JSON.parse(await planDay({}, ctx)) as Plan;
      expect(result.totals.overdue).toBe(39);
      expect(result.calendar).toEqual({
        status: 'ok',
        read: ['Me', 'o1', 'o2', 'o3', 'o4', 'o5', 'o6', 'o7', 'o8'],
        skipped: [{ name: 'o9', reason: 'cap' }],
      });
      expect(requests).toHaveLength(50);
    });

    it('reads one events page a calendar when there is no room for a second, and says what was left out', async () => {
      // The calendar list, the task lists and 34 list reads leave 14 fetches: 10 calendars, one page each.
      const own = ['o1', 'o2', 'o3', 'o4', 'o5', 'o6', 'o7', 'o8', 'o9'].map((id) => entry(id));
      const table: Table = { ...manyLists(34), [CALENDAR_LIST]: calendarList(PRIMARY, ...own) };
      for (const { id } of own) table[eventsOf(id)] = noEvents;
      table[eventsOf(PRIMARY.id)] = endlessEvents;
      const { ctx, requests } = onFreePlan(table);

      const result = JSON.parse(await planDay({}, ctx)) as Plan;
      expect(eventReads(requests)).toHaveLength(10);
      expect(result.calendar).toMatchObject({
        status: 'partial',
        skipped: [{ name: 'Me', reason: 'too_many_events' }],
      });
      expect(result.calendar.read).toHaveLength(10);
      expect(result.events.map((event) => event.title)).toEqual(['First page']);
    });
  });

  describe('task trouble', () => {
    it('fails the call when a task read fails, whatever the calendar does', async () => {
      const failing = { 'GET /lists/L1/tasks': () => googleError(500, 'Backend Error', 'backendError') };
      const ticked = setup({ ...failing, [CALENDAR_LIST]: calendarList(PRIMARY), [eventsOf(PRIMARY.id)]: noEvents });
      await expect(planDay({}, ticked.ctx)).rejects.toThrow('HTTP 500: Backend Error');

      // The task read fails while the calendar list is unanswered; its later failure rejects nothing.
      const held = holdCalendarList({
        ...failing,
        [CALENDAR_LIST]: () => googleError(500, 'Backend Error', 'backendError'),
      });
      await expect(planDay({ time_zone: 'UTC' }, held.ctx)).rejects.toThrow('HTTP 500: Backend Error');
      expect(calls(held.requests)).not.toContain(CALENDAR_LIST);
      held.answerCalendarList();
      await settle();
      expect(calls(held.requests)).toContain(CALENDAR_LIST);
    });

    it('asks the person to reconnect when Google rejects the sign-in', async () => {
      const rejected = () => googleError(401, 'Invalid Credentials', 'authError');
      const { ctx } = setup({ 'GET /users/@me/lists': rejected, [CALENDAR_LIST]: rejected });
      const result = await callTool('plan_day', { time_zone: 'Europe/Madrid' }, ctx);
      expect(result.isError).toBe(true);
      expect(result.content[0]).toEqual({
        type: 'text',
        text: 'Google rejected the sign-in for me@example.com. Reconnect KiteTasks and try again.',
      });
    });
  });
});
