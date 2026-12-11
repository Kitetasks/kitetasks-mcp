import { describe, expect, it } from 'vitest';
import { freeTime, type Interval, MIN_GAP_MINUTES } from '../src/plan/free';

const TZ = 'Europe/Madrid';
/** A Friday in CET, UTC+1. */
const DATE = '2026-11-27';

const minutes = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));
const at = (hm: string) => Date.parse(`${DATE}T${hm}:00+01:00`);
const span = (start: string, end: string): Interval => ({ start: at(start), end: at(end) });

/** The default 09:00 to 18:00 window on DATE. */
const run = (busy: Interval[], now?: number) =>
  freeTime({ date: DATE, timeZone: TZ, dayStart: minutes('09:00'), dayEnd: minutes('18:00'), busy, now });

describe('freeTime', () => {
  it('gives the whole window when nothing is busy', () => {
    expect(run([])).toStrictEqual({
      free: [{ start: '09:00', end: '18:00', minutes: 540 }],
      freeMinutes: 540,
      busyMinutes: 0,
    });
  });

  it('clips busy time to the window edges and ignores what lies outside', () => {
    const inside = [span('08:00', '09:30'), span('12:00', '13:00'), span('17:30', '19:00')];
    const outside = [span('07:00', '08:00'), span('18:00', '19:00')];
    expect(run([...inside, ...outside])).toStrictEqual({
      free: [
        { start: '09:30', end: '12:00', minutes: 150 },
        { start: '13:00', end: '17:30', minutes: 270 },
      ],
      freeMinutes: 420,
      busyMinutes: 120,
    });
  });

  it('merges overlapping busy time from several calendars', () => {
    expect(
      run([span('10:00', '11:00'), span('10:30', '12:00'), span('12:00', '12:30'), span('11:00', '11:15')]),
    ).toStrictEqual({
      free: [
        { start: '09:00', end: '10:00', minutes: 60 },
        { start: '12:30', end: '18:00', minutes: 330 },
      ],
      freeMinutes: 390,
      busyMinutes: 150,
    });
  });

  it('drops gaps under 15 minutes, and counts only the gaps listed as free', () => {
    expect(MIN_GAP_MINUTES).toBe(15);
    expect(run([span('09:00', '10:00'), span('10:14', '11:00'), span('11:15', '18:00')])).toStrictEqual({
      free: [{ start: '11:00', end: '11:15', minutes: 15 }],
      freeMinutes: 15,
      busyMinutes: 60 + 46 + 405,
    });
  });

  it("starts today's window at now, rounded up to the next 5 minutes", () => {
    expect(run([span('09:00', '10:30')], at('10:02') + 30_000)).toStrictEqual({
      free: [{ start: '10:30', end: '18:00', minutes: 450 }],
      freeMinutes: 450,
      busyMinutes: 25,
    });
  });

  it('keeps a now that is already on a 5-minute mark', () => {
    expect(run([], at('10:05')).free).toStrictEqual([{ start: '10:05', end: '18:00', minutes: 475 }]);
  });

  it('starts at day_start when now is earlier', () => {
    expect(run([], at('07:12')).free).toStrictEqual([{ start: '09:00', end: '18:00', minutes: 540 }]);
  });

  it("says when today's window is already over", () => {
    const over = { free: [], freeMinutes: 0, busyMinutes: 0, windowOver: true };
    expect(run([span('17:00', '19:00')], at('18:30'))).toStrictEqual(over);
    // 17:56 rounds up to 18:00, the end of the window.
    expect(run([], at('17:56'))).toStrictEqual(over);
  });

  it('counts real elapsed minutes across a spring-forward clock change, in wall time', () => {
    // Madrid skips 02:00 to 03:00 on 2027-03-28: 00:00 to 06:00 is five hours.
    const busy = { start: Date.parse('2027-03-28T01:00:00+01:00'), end: Date.parse('2027-03-28T03:00:00+02:00') };
    expect(
      freeTime({ date: '2027-03-28', timeZone: TZ, dayStart: 0, dayEnd: minutes('06:00'), busy: [busy] }),
    ).toStrictEqual({
      free: [
        { start: '00:00', end: '01:00', minutes: 60 },
        { start: '03:00', end: '06:00', minutes: 180 },
      ],
      freeMinutes: 240,
      busyMinutes: 60,
    });
  });

  it('counts real elapsed minutes across a fall-back clock change', () => {
    // Madrid repeats 02:00 to 03:00 on 2026-10-25: 00:00 to 06:00 is seven hours.
    const plan = freeTime({ date: '2026-10-25', timeZone: TZ, dayStart: 0, dayEnd: minutes('06:00'), busy: [] });
    expect(plan).toStrictEqual({
      free: [{ start: '00:00', end: '06:00', minutes: 420 }],
      freeMinutes: 420,
      busyMinutes: 0,
    });
  });
});
