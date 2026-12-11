// The Google Calendar REST API, as far as `plan_day` needs it.
import type { FetchFn } from '../env';
import { type RequestOptions, paged, request, segment } from './http';

const BASE_URL = 'https://www.googleapis.com/calendar/v3';

/** The most events pages one calendar's read follows: 250 events a page, so 500 a day. */
export const MAX_EVENT_PAGES = 2;

/** Calendar list entries per page, the most Google sends. */
export const CALENDARS_PER_PAGE = 250;

// Never `= fetch`: a Worker throws when fetch is called with another `this`.
const defaultFetch: FetchFn = (input, init) => fetch(input, init);

export interface CalendarListEntry {
  id: string;
  summary: string;
  summaryOverride?: string;
  primary?: boolean;
  selected?: boolean;
  accessRole: string;
  timeZone?: string;
  deleted?: boolean;
}

/** A timed event has `dateTime`, an all-day one has `date`. */
export interface EventTime {
  date?: string;
  dateTime?: string;
}

export interface CalendarEvent {
  id: string;
  iCalUID?: string;
  status?: string;
  summary?: string;
  start: EventTime;
  end: EventTime;
  transparency?: string;
  eventType?: string;
  attendees?: { email?: string; self?: boolean; responseStatus?: string }[];
}

/** One calendar's events. `truncated`: Google had more than the pages read, so later events are missing. */
export interface EventsRead {
  events: CalendarEvent[];
  truncated: boolean;
}

export class CalendarClient {
  constructor(
    private readonly accessToken: string,
    private readonly fetchFn: FetchFn = defaultFetch,
  ) {}

  /** Every entry as Google sends it: filtering by `selected` and `deleted` is the caller's. */
  async listCalendars(): Promise<CalendarListEntry[]> {
    return paged<CalendarListEntry>(this.fetchFn, this.accessToken, BASE_URL, '/users/me/calendarList', {
      maxResults: String(CALENDARS_PER_PAGE),
    });
  }

  /** `timeMin` and `timeMax` are epoch milliseconds, `timeZone` an IANA name. Reads at most `maxPages` pages. */
  async listEvents(
    calendarId: string,
    timeMin: number,
    timeMax: number,
    timeZone: string,
    maxPages = MAX_EVENT_PAGES,
  ): Promise<EventsRead> {
    const path = `/calendars/${segment(calendarId)}/events`;
    const events: CalendarEvent[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < maxPages; page++) {
      const options: RequestOptions = {
        query: {
          singleEvents: 'true',
          orderBy: 'startTime',
          maxResults: '250',
          timeZone,
          timeMin: new Date(timeMin).toISOString(),
          timeMax: new Date(timeMax).toISOString(),
          pageToken,
        },
      };
      const answer = await request<{ items?: CalendarEvent[]; nextPageToken?: string }>(
        this.fetchFn,
        this.accessToken,
        BASE_URL,
        'GET',
        path,
        options,
      );
      events.push(...(answer.items ?? []));
      pageToken = answer.nextPageToken;
      if (!pageToken) break;
    }
    return { events: events.filter((event) => event.status !== 'cancelled'), truncated: Boolean(pageToken) };
  }
}
