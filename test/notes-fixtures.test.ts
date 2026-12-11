import { describe, expect, it } from 'vitest';
import { parseNotes } from '../src/notes/parser';
import { fixtureCases, readFixture } from './fixtures';
import { encodeNotes } from '../src/notes/encoder';

interface ParsedShape {
  prose: string;
  attachments: { filename: string; driveURL: string; fileId?: string | null; source: string }[];
  labels: string[];
  priority?: string | null;
  time?: { hour: number; minute: number } | null;
  alarm?: boolean | null;
  unknownLines: string[];
}

/** The fixture JSON may omit optional keys; the parser always writes them as null. */
function normalize(value: ParsedShape) {
  return {
    prose: value.prose,
    attachments: value.attachments.map((a) => ({
      filename: a.filename,
      driveURL: a.driveURL,
      fileId: a.fileId ?? null,
      source: a.source,
    })),
    labels: value.labels,
    priority: value.priority ?? null,
    time: value.time ?? null,
    alarm: value.alarm ?? null,
    unknownLines: value.unknownLines,
  };
}

describe('notes fixtures', () => {
  it.each(fixtureCases())('%s parses to its parsed.json', (name) => {
    const expected = JSON.parse(readFixture(name, 'parsed.json')) as ParsedShape;
    expect(normalize(parseNotes(readFixture(name, 'in.txt')))).toEqual(normalize(expected));
  });

  it.each(fixtureCases())('%s encodes to its encoded.txt', (name) => {
    const encoded = encodeNotes(parseNotes(readFixture(name, 'in.txt')));
    expect(`${encoded}\n`).toBe(readFixture(name, 'encoded.txt'));
  });
});
