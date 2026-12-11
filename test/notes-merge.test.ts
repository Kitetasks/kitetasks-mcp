import { describe, expect, it } from 'vitest';
import { SEPARATOR } from '../src/notes/encoder';
import { CLEAR, mergeNotes, OMITTED, resolveUpdate, set } from '../src/notes/merge';

const TAIL = `${SEPARATOR}\nAttachment: f.pdf · https://drive.google.com/file/d/x/view\nLabels: a`;

describe('resolveUpdate', () => {
  it('keeps, clears or sets', () => {
    expect(resolveUpdate(OMITTED, 'old')).toBe('old');
    expect(resolveUpdate(CLEAR, 'old')).toBeNull();
    expect(resolveUpdate(set('new'), 'old')).toBe('new');
  });
});

describe('mergeNotes', () => {
  it('replaces the prose and keeps attachments and labels', () => {
    expect(mergeNotes(`old\n\n${TAIL}`, { prose: set('new'), due: null })).toBe(`new\n\n${TAIL}`);
  });

  it('clears the prose and keeps the tail', () => {
    expect(mergeNotes(`old\n\n${TAIL}`, { prose: CLEAR, due: null })).toBe(TAIL);
  });

  it('leaves omitted fields as they are', () => {
    const notes = `p\n\n${SEPARATOR}\nTime: 09:30\nPriority: High`;
    expect(mergeNotes(notes, { due: '2026-08-15' })).toBe(notes);
  });

  it('sets and clears the priority', () => {
    expect(mergeNotes('p', { priority: set('high'), due: null })).toBe(`p\n\n${SEPARATOR}\nPriority: High`);
    expect(mergeNotes(`p\n\n${SEPARATOR}\nPriority: High`, { priority: CLEAR, due: null })).toBe('p');
  });

  it('sets a time when the task has a due date', () => {
    expect(mergeNotes(null, { time: set({ hour: 9, minute: 30 }), due: '2026-08-15' })).toBe(
      `${SEPARATOR}\nTime: 09:30`,
    );
  });

  it('drops the time, existing or new, when there is no due date', () => {
    expect(mergeNotes(null, { time: set({ hour: 9, minute: 30 }), due: null })).toBeNull();
    expect(mergeNotes(`p\n\n${SEPARATOR}\nTime: 09:30\nAlarm: on\nPriority: Low`, { due: null })).toBe(
      `p\n\n${SEPARATOR}\nPriority: Low`,
    );
  });

  it('gives null when nothing is left', () => {
    expect(mergeNotes('p', { prose: CLEAR, due: null })).toBeNull();
    expect(mergeNotes(null, { due: null })).toBeNull();
  });

  it('rewrites a non-canonical block in canonical order', () => {
    const notes = 'p\n\n==== kitetasks ====\npriority: low\ntime: 7:00';
    expect(mergeNotes(notes, { due: '2026-08-15' })).toBe(`p\n\n${SEPARATOR}\nTime: 07:00\nPriority: Low`);
  });

  it('keeps unknown lines', () => {
    const notes = `p\n\n${SEPARATOR}\nEstimate: 3h`;
    expect(mergeNotes(notes, { prose: set('q'), due: null })).toBe(`q\n\n${SEPARATOR}\nEstimate: 3h`);
  });
});
