import { describe, expect, it } from 'vitest';
import { addDays, formatHm, isTimeZone, todayIn, zonedInstant, zonedParts } from '../src/plan/zoned-time';

const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();

describe('isTimeZone', () => {
  it('accepts IANA zones and UTC', () => {
    expect(isTimeZone('Europe/Madrid')).toBe(true);
    expect(isTimeZone('Asia/Kolkata')).toBe(true);
    expect(isTimeZone('UTC')).toBe(true);
  });

  it('rejects an unknown zone and an empty string', () => {
    expect(isTimeZone('Mars/Olympus')).toBe(false);
    expect(isTimeZone('')).toBe(false);
  });
});

describe('zonedParts', () => {
  it('reads the wall clock in the zone', () => {
    expect(zonedParts(Date.UTC(2026, 10, 26, 23, 30), 'Europe/Madrid')).toEqual({
      year: 2026, month: 11, day: 27, hour: 0, minute: 30,
    });
  });

  it('reports midnight as hour 0, not 24', () => {
    expect(zonedParts(Date.UTC(2026, 5, 1, 0, 0), 'UTC').hour).toBe(0);
  });
});

describe('todayIn', () => {
  it('gives the local date, which can differ from the UTC date', () => {
    const now = new Date('2026-11-26T23:30:00Z');
    expect(todayIn('UTC', now)).toBe('2026-11-26');
    expect(todayIn('Europe/Madrid', now)).toBe('2026-11-27');
    expect(todayIn('Asia/Kolkata', now)).toBe('2026-11-27');
    expect(todayIn('America/Los_Angeles', now)).toBe('2026-11-26');
  });
});

describe('addDays', () => {
  it('moves across month, year and leap-day boundaries', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(addDays('2026-11-26', 0)).toBe('2026-11-26');
  });
});

describe('zonedInstant', () => {
  it('converts an ordinary Madrid day', () => {
    expect(iso(zonedInstant('2026-11-26', 9 * 60, 'Europe/Madrid'))).toBe('2026-11-26T08:00:00.000Z');
    expect(iso(zonedInstant('2026-07-01', 9 * 60, 'Europe/Madrid'))).toBe('2026-07-01T07:00:00.000Z');
  });

  it('handles UTC', () => {
    expect(iso(zonedInstant('2026-11-26', 90, 'UTC'))).toBe('2026-11-26T01:30:00.000Z');
  });

  it('handles a half-hour offset', () => {
    expect(iso(zonedInstant('2026-11-26', 0, 'Asia/Kolkata'))).toBe('2026-11-25T18:30:00.000Z');
    expect(iso(zonedInstant('2026-11-26', 9 * 60 + 15, 'Asia/Kolkata'))).toBe('2026-11-26T03:45:00.000Z');
  });

  it('resolves a time inside the spring-forward gap to the later instant', () => {
    expect(iso(zonedInstant('2027-03-28', 2 * 60 + 30, 'Europe/Madrid'))).toBe('2027-03-28T01:30:00.000Z');
  });

  it('resolves a repeated fall-back time to the earlier instant', () => {
    expect(iso(zonedInstant('2026-10-25', 2 * 60 + 30, 'Europe/Madrid'))).toBe('2026-10-25T00:30:00.000Z');
  });

  it('makes the spring-forward day 23 hours and the fall-back day 25', () => {
    const length = (date: string, tz: string) =>
      (zonedInstant(addDays(date, 1), 0, tz) - zonedInstant(date, 0, tz)) / HOUR;
    expect(length('2027-03-28', 'Europe/Madrid')).toBe(23);
    expect(length('2026-10-25', 'Europe/Madrid')).toBe(25);
    expect(length('2026-11-26', 'Europe/Madrid')).toBe(24);
    expect(length('2027-03-28', 'UTC')).toBe(24);
    expect(length('2026-11-26', 'Asia/Kolkata')).toBe(24);
  });
});

describe('formatHm', () => {
  it('prints zero-padded 24-hour time in the zone', () => {
    expect(formatHm(Date.UTC(2026, 10, 26, 8, 5), 'Europe/Madrid')).toBe('09:05');
    expect(formatHm(Date.UTC(2026, 10, 26, 23, 0), 'Europe/Madrid')).toBe('00:00');
    expect(formatHm(Date.UTC(2026, 10, 26, 3, 45), 'Asia/Kolkata')).toBe('09:15');
    expect(formatHm(Date.UTC(2026, 10, 26, 0, 0), 'UTC')).toBe('00:00');
  });

  it('shows the CEST and CET sides of the fall-back hour', () => {
    expect(formatHm(Date.UTC(2026, 9, 25, 0, 30), 'Europe/Madrid')).toBe('02:30');
    expect(formatHm(Date.UTC(2026, 9, 25, 1, 30), 'Europe/Madrid')).toBe('02:30');
  });
});
