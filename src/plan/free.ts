// Free time for `plan_day`: the working window on the plan date minus the busy events.
// Minutes are elapsed minutes between instants, so a day with a clock change counts right.
import { addDays, formatHm, zonedInstant } from './zoned-time';

/** Gaps shorter than this are too short to fit a task, so they are not listed. */
export const MIN_GAP_MINUTES = 15;

const MINUTE_MS = 60_000;
const ROUND_MS = 5 * MINUTE_MS;

/** A span of time in epoch ms, start inclusive, end exclusive. */
export interface Interval {
  start: number;
  end: number;
}

export interface FreeGap {
  /** `HH:mm` in the plan's zone. */
  start: string;
  /** `HH:mm` in the plan's zone; `24:00` when the gap runs to midnight. */
  end: string;
  minutes: number;
}

export interface FreeTime {
  /** Gaps of at least `MIN_GAP_MINUTES`, in order. */
  free: FreeGap[];
  /** The listed gaps' minutes, summed. */
  freeMinutes: number;
  /** Busy minutes inside the window, overlaps counted once. */
  busyMinutes: number;
  /** Present only when today's window has already ended. */
  windowOver?: true;
}

export interface FreeTimeInput {
  /** `YYYY-MM-DD`. */
  date: string;
  timeZone: string;
  /** The working window, in minutes since local midnight; `dayEnd` may be 1440, the next midnight. */
  dayStart: number;
  dayEnd: number;
  /** Busy spans in any order; they may overlap. */
  busy: Interval[];
  /** Epoch ms, set only when the plan date is today: the window then starts no earlier. */
  now?: number;
}

const elapsedMinutes = ({ start, end }: Interval) => Math.floor((end - start) / MINUTE_MS);

export function freeTime({ date, timeZone, dayStart, dayEnd, busy, now }: FreeTimeInput): FreeTime {
  const windowEnd = zonedInstant(date, dayEnd, timeZone);
  let windowStart = zonedInstant(date, dayStart, timeZone);
  if (now !== undefined) windowStart = Math.max(windowStart, Math.ceil(now / ROUND_MS) * ROUND_MS);
  if (windowStart >= windowEnd) return { free: [], freeMinutes: 0, busyMinutes: 0, windowOver: true };

  const merged: Interval[] = [];
  const clipped = busy
    .map((span) => ({ start: Math.max(span.start, windowStart), end: Math.min(span.end, windowEnd) }))
    .filter((span) => span.start < span.end)
    .sort((a, b) => a.start - b.start);
  for (const span of clipped) {
    const last = merged.at(-1);
    if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
    else merged.push(span);
  }

  const gaps: Interval[] = [];
  let cursor = windowStart;
  for (const span of merged) {
    if (span.start > cursor) gaps.push({ start: cursor, end: span.start });
    cursor = span.end;
  }
  if (cursor < windowEnd) gaps.push({ start: cursor, end: windowEnd });

  const midnight = zonedInstant(addDays(date, 1), 0, timeZone);
  const free = gaps
    .map((gap) => ({
      start: formatHm(gap.start, timeZone),
      end: gap.end >= midnight ? '24:00' : formatHm(gap.end, timeZone),
      minutes: elapsedMinutes(gap),
    }))
    .filter((gap) => gap.minutes >= MIN_GAP_MINUTES);
  return {
    free,
    freeMinutes: free.reduce((sum, gap) => sum + gap.minutes, 0),
    busyMinutes: merged.reduce((sum, span) => sum + elapsedMinutes(span), 0),
  };
}
