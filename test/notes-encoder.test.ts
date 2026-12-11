import { describe, expect, it } from 'vitest';
import { encodeNotes, MAX_NOTES_CHARS, NotesTooLongError, SEPARATOR } from '../src/notes/encoder';
import { emptyNotes } from '../src/notes/parser';

describe('encodeNotes', () => {
  it('uses six box-drawing dashes each side of KiteTasks', () => {
    expect(SEPARATOR).toBe('─'.repeat(6) + ' KiteTasks ' + '─'.repeat(6));
  });

  it('writes the lines in canonical order', () => {
    const text = encodeNotes({
      prose: 'body',
      attachments: [{ filename: 'a.pdf', driveURL: 'https://drive.google.com/file/d/A/view', fileId: 'A', source: 'encoded' }],
      labels: ['x', 'y'],
      priority: 'urgent',
      time: { hour: 7, minute: 5 },
      alarm: false,
      unknownLines: ['Estimate: 3h'],
    });
    expect(text).toBe(
      [
        'body',
        '',
        SEPARATOR,
        'Attachment: a.pdf · https://drive.google.com/file/d/A/view',
        'Time: 07:05',
        'Alarm: off',
        'Labels: x, y',
        'Priority: Urgent',
        'Estimate: 3h',
      ].join('\n'),
    );
  });

  it('is the prose alone when there are no lines', () => {
    expect(encodeNotes({ ...emptyNotes(), prose: 'just text' })).toBe('just text');
  });

  it('starts with the separator when the prose is empty', () => {
    expect(encodeNotes({ ...emptyNotes(), priority: 'low' })).toBe(`${SEPARATOR}\nPriority: Low`);
  });

  it('writes the alarm only with a time', () => {
    expect(encodeNotes({ ...emptyNotes(), alarm: true })).toBe('');
    expect(encodeNotes({ ...emptyNotes(), time: { hour: 9, minute: 0 }, alarm: true })).toBe(
      `${SEPARATOR}\nTime: 09:00\nAlarm: on`,
    );
  });

  it('never writes an auto-promoted attachment', () => {
    const text = encodeNotes({
      ...emptyNotes(),
      prose: 'p',
      attachments: [{ filename: 'D1', driveURL: 'https://docs.google.com/document/d/D1', fileId: 'D1', source: 'autoPromoted' }],
    });
    expect(text).toBe('p');
  });

  it('accepts exactly the cap and rejects one unit more', () => {
    expect(encodeNotes({ ...emptyNotes(), prose: 'a'.repeat(MAX_NOTES_CHARS) })).toHaveLength(MAX_NOTES_CHARS);
    let thrown: unknown;
    try {
      encodeNotes({ ...emptyNotes(), prose: 'a'.repeat(MAX_NOTES_CHARS + 1) });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(NotesTooLongError);
    expect((thrown as NotesTooLongError).currentChars).toBe(MAX_NOTES_CHARS + 1);
  });

  it('counts UTF-16 code units, so an emoji is two', () => {
    expect(() => encodeNotes({ ...emptyNotes(), prose: '😀'.repeat(MAX_NOTES_CHARS / 2) })).not.toThrow();
    expect(() => encodeNotes({ ...emptyNotes(), prose: '😀'.repeat(MAX_NOTES_CHARS / 2) + 'a' })).toThrow(NotesTooLongError);
  });
});
