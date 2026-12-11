import { describe, expect, it } from 'vitest';
import { CalendarClient } from '../src/google/calendar-client';
import { TasksApiError } from '../src/google/http';
import { googleError, googleMock, routes } from './google-mock';

const TOKEN = 'tok';

describe('CalendarClient.listCalendars', () => {
  it('sends the token and follows every page', async () => {
    const { fetchFn, requests } = googleMock(
      routes({
        'GET /calendar/v3/users/me/calendarList': (request) =>
          request.query.pageToken === undefined
            ? { body: { items: [{ id: 'a', summary: 'A', accessRole: 'owner' }], nextPageToken: 'p2' } }
            : { body: { items: [{ id: 'b', summary: 'B', accessRole: 'reader', selected: false }] } },
      }),
    );
    const calendars = await new CalendarClient(TOKEN, fetchFn).listCalendars();
    expect(calendars.map((entry) => entry.id)).toEqual(['a', 'b']);
    expect(requests).toHaveLength(2);
    expect(requests[0]?.query).toEqual({ maxResults: '250' });
    expect(requests[1]?.query).toEqual({ maxResults: '250', pageToken: 'p2' });
    expect(requests[0]?.headers.authorization).toBe('Bearer tok');
  });
});

describe('CalendarClient.listEvents', () => {
  const timeMin = Date.UTC(2026, 10, 26, 23, 0, 0);
  const timeMax = Date.UTC(2026, 10, 27, 23, 0, 0);

  it('sends the window, the time zone and the paging parameters', async () => {
    const { fetchFn, requests } = googleMock(
      routes({ 'GET /calendar/v3/calendars/primary/events': () => ({ body: { items: [] } }) }),
    );
    const read = await new CalendarClient(TOKEN, fetchFn).listEvents('primary', timeMin, timeMax, 'Europe/Madrid');
    expect(read).toEqual({ events: [], truncated: false });
    expect(requests[0]?.query).toEqual({
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '250',
      timeZone: 'Europe/Madrid',
      timeMin: '2026-11-26T23:00:00.000Z',
      timeMax: '2026-11-27T23:00:00.000Z',
    });
  });

  it('percent-encodes a calendar id', async () => {
    const { fetchFn, requests } = googleMock(
      routes({
        'GET /calendar/v3/calendars/team%40group.calendar.google.com/events': () => ({ body: {} }),
        'GET /calendar/v3/calendars/en.spain%23holiday%40group.v.calendar.google.com/events': () => ({ body: {} }),
      }),
    );
    const client = new CalendarClient(TOKEN, fetchFn);
    await client.listEvents('team@group.calendar.google.com', timeMin, timeMax, 'UTC');
    await client.listEvents('en.spain#holiday@group.v.calendar.google.com', timeMin, timeMax, 'UTC');
    expect(requests).toHaveLength(2);
  });

  it('drops cancelled events', async () => {
    const { fetchFn } = googleMock(
      routes({
        'GET /calendar/v3/calendars/primary/events': () => ({
          body: {
            items: [
              { id: '1', status: 'confirmed', start: {}, end: {} },
              { id: '2', status: 'cancelled', start: {}, end: {} },
              { id: '3', start: {}, end: {} },
            ],
          },
        }),
      }),
    );
    const { events } = await new CalendarClient(TOKEN, fetchFn).listEvents('primary', timeMin, timeMax, 'UTC');
    expect(events.map((event) => event.id)).toEqual(['1', '3']);
  });

  /** Every page names another, as on a calendar with more events than the plan reads. */
  const endless = () =>
    googleMock(
      routes({
        'GET /calendar/v3/calendars/primary/events': (request) => ({
          body: {
            items: [{ id: request.query.pageToken ?? 'first', start: {}, end: {} }],
            nextPageToken: 'more',
          },
        }),
      }),
    );

  it('reads at most two pages, and says when Google had more', async () => {
    const { fetchFn, requests } = endless();
    const { events, truncated } = await new CalendarClient(TOKEN, fetchFn).listEvents('primary', timeMin, timeMax, 'UTC');
    expect(requests).toHaveLength(2);
    expect(events.map((event) => event.id)).toEqual(['first', 'more']);
    expect(truncated).toBe(true);
  });

  it('reads only as many pages as it is given', async () => {
    const { fetchFn, requests } = endless();
    const { events, truncated } = await new CalendarClient(TOKEN, fetchFn).listEvents('primary', timeMin, timeMax, 'UTC', 1);
    expect(requests).toHaveLength(1);
    expect(events.map((event) => event.id)).toEqual(['first']);
    expect(truncated).toBe(true);
  });

  it('is not truncated when the last page it reads names no next page', async () => {
    const { fetchFn, requests } = googleMock(
      routes({
        'GET /calendar/v3/calendars/primary/events': (request) =>
          request.query.pageToken === undefined
            ? { body: { items: [{ id: 'first', start: {}, end: {} }], nextPageToken: 'p2' } }
            : { body: { items: [{ id: 'second', start: {}, end: {} }] } },
      }),
    );
    const read = await new CalendarClient(TOKEN, fetchFn).listEvents('primary', timeMin, timeMax, 'UTC');
    expect(requests).toHaveLength(2);
    expect(read.truncated).toBe(false);
  });

  it('surfaces a 403 as a TasksApiError with its reason', async () => {
    const { fetchFn } = googleMock(
      routes({
        'GET /calendar/v3/calendars/primary/events': () =>
          googleError(403, 'Insufficient Permission', 'insufficientPermissions'),
      }),
    );
    const failure = await new CalendarClient(TOKEN, fetchFn)
      .listEvents('primary', timeMin, timeMax, 'UTC')
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(TasksApiError);
    expect((failure as TasksApiError).status).toBe(403);
    expect((failure as TasksApiError).reason).toBe('insufficientPermissions');
  });
});
