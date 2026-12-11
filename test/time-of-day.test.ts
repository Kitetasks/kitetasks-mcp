import { describe, expect, it } from 'vitest';
import { formatTimeOfDay, parseTimeOfDay } from '../src/notes/time-of-day';

describe('parseTimeOfDay', () => {
  it('reads HH:mm', () => {
    expect(parseTimeOfDay('09:30')).toEqual({ hour: 9, minute: 30 });
    expect(parseTimeOfDay('23:59')).toEqual({ hour: 23, minute: 59 });
    expect(parseTimeOfDay('00:00')).toEqual({ hour: 0, minute: 0 });
  });

  it('does not require zero padding', () => {
    expect(parseTimeOfDay('9:5')).toEqual({ hour: 9, minute: 5 });
  });

  it.each(['24:00', '12:60', '9', '9:5:1', 'a:b', '', ' 9:30', '9:30 ', '9am', '-1:00', '9:', ':30'])(
    'rejects %j',
    (text) => {
      expect(parseTimeOfDay(text)).toBeNull();
    },
  );
});

describe('formatTimeOfDay', () => {
  it('pads to HH:mm', () => {
    expect(formatTimeOfDay({ hour: 9, minute: 5 })).toBe('09:05');
    expect(formatTimeOfDay({ hour: 23, minute: 0 })).toBe('23:00');
  });
});
