import { describe, expect, it } from 'vitest';
import { emptyNotes, parseNotes } from '../src/notes/parser';

const SEP = '────── KiteTasks ──────';

describe('parseNotes', () => {
  it('gives an empty value for an empty string', () => {
    expect(parseNotes('')).toEqual(emptyNotes());
  });

  it('splits at the last separator, so prose may hold one', () => {
    const ext = parseNotes(`a\n──── KiteTasks ────\nb\n\n${SEP}\nPriority: High`);
    expect(ext.prose).toBe('a\n──── KiteTasks ────\nb');
    expect(ext.priority).toBe('high');
  });

  it('drops one blank line above the separator, and only one', () => {
    expect(parseNotes(`a\n\n\n${SEP}\nPriority: Low`).prose).toBe('a\n');
  });

  it('converts CRLF to LF', () => {
    const ext = parseNotes(`p\r\n\r\n${SEP}\r\nPriority: low`);
    expect(ext.prose).toBe('p');
    expect(ext.priority).toBe('low');
  });

  it('reads each known line by its prefix, whatever its case or indent', () => {
    const ext = parseNotes(`${SEP}\n  priority: URGENT\nLABELS: a, , b ,\ntime: 7:05\nALARM: On`);
    expect(ext.priority).toBe('urgent');
    expect(ext.labels).toEqual(['a', 'b']);
    expect(ext.time).toEqual({ hour: 7, minute: 5 });
    expect(ext.alarm).toBe(true);
  });

  it('lets the last Labels line win', () => {
    expect(parseNotes(`${SEP}\nLabels: a\nLabels: b, c`).labels).toEqual(['b', 'c']);
  });

  it('keeps a known keyword with an invalid value, and any other line, verbatim', () => {
    const ext = parseNotes(`${SEP}\nPriority: nope\nTime: 24:00\nAlarm: maybe\nAttachment: broken\nEstimate: 3h`);
    expect(ext.unknownLines).toEqual([
      'Priority: nope',
      'Time: 24:00',
      'Alarm: maybe',
      'Attachment: broken',
      'Estimate: 3h',
    ]);
    expect(ext.priority).toBeNull();
    expect(ext.time).toBeNull();
  });

  it('drops the alarm when there is no time', () => {
    const ext = parseNotes(`${SEP}\nAlarm: on`);
    expect(ext.alarm).toBeNull();
    expect(ext.unknownLines).toEqual([]);
  });

  it('reads an attachment, its file id, and strips trailing punctuation from the URL', () => {
    const ext = parseNotes(`${SEP}\nAttachment: Q3 Plan.pdf · https://drive.google.com/file/d/Z9/view).`);
    expect(ext.attachments).toEqual([
      { filename: 'Q3 Plan.pdf', driveURL: 'https://drive.google.com/file/d/Z9/view', fileId: 'Z9', source: 'encoded' },
    ]);
  });

  it('keeps every line of a long tail, valid or not', () => {
    const lines = Array.from({ length: 9 }, (_, i) => `Attachment: f${i}.pdf · https://drive.google.com/file/d/id${i}/view`);
    lines[4] = 'Attachment: broken';
    const ext = parseNotes(`${SEP}\n${lines.join('\n')}`);
    expect(ext.attachments).toHaveLength(8);
    expect(ext.unknownLines).toEqual(['Attachment: broken']);
  });

  it('with no separator, treats everything as prose and recovers only attachments', () => {
    const notes = 'intro\nAttachment: a.pdf · https://drive.google.com/file/d/A1/view\nPriority: High';
    const ext = parseNotes(notes);
    expect(ext.prose).toBe(notes);
    expect(ext.priority).toBeNull();
    expect(ext.attachments.map((a) => a.fileId)).toEqual(['A1']);
  });

  it('promotes a Drive URL in the prose to an attachment', () => {
    const ext = parseNotes('see https://docs.google.com/document/d/D1/edit and https://drive.google.com/drive/folders/F1');
    expect(ext.attachments).toEqual([
      { filename: 'D1', driveURL: 'https://docs.google.com/document/d/D1', fileId: 'D1', source: 'autoPromoted' },
      {
        filename: 'https://drive.google.com/drive/folders/F1',
        driveURL: 'https://drive.google.com/drive/folders/F1',
        fileId: null,
        source: 'autoPromoted',
      },
    ]);
  });

  it('does not promote a URL an encoded attachment already covers, or the same URL twice', () => {
    const ext = parseNotes(
      `https://drive.google.com/file/d/X/view https://drive.google.com/file/d/Y/view https://drive.google.com/file/d/Y/edit\n\n${SEP}\nAttachment: x.pdf · https://drive.google.com/file/d/X/view`,
    );
    expect(ext.attachments.map((a) => [a.fileId, a.source])).toEqual([
      ['X', 'encoded'],
      ['Y', 'autoPromoted'],
    ]);
  });
});
