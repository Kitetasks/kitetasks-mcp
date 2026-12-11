// A port of NotesExtensionEncoder.swift from the app repo.
import type { NotesExtension, Priority } from './parser';
import { formatTimeOfDay } from './time-of-day';

/** Six U+2500 each side. */
export const SEPARATOR = '────── KiteTasks ──────';

/** Google's cap on the notes field, in UTF-16 code units. */
export const MAX_NOTES_CHARS = 8192;

export class NotesTooLongError extends Error {
  constructor(readonly currentChars: number) {
    super(`Notes are ${currentChars} characters; the limit is ${MAX_NOTES_CHARS}.`);
    this.name = 'NotesTooLongError';
  }
}

const PRIORITY_LABEL: Record<Priority, string> = { low: 'Low', medium: 'Medium', high: 'High', urgent: 'Urgent' };

export function encodeNotes(ext: NotesExtension): string {
  const lines = ext.attachments
    .filter((attachment) => attachment.source !== 'autoPromoted')
    .map((attachment) => `Attachment: ${attachment.filename} · ${attachment.driveURL}`);
  if (ext.time !== null) {
    lines.push(`Time: ${formatTimeOfDay(ext.time)}`);
    // The alarm line only ever rides with a time.
    if (ext.alarm !== null) lines.push(`Alarm: ${ext.alarm ? 'on' : 'off'}`);
  }
  if (ext.labels.length > 0) lines.push(`Labels: ${ext.labels.join(', ')}`);
  if (ext.priority !== null) lines.push(`Priority: ${PRIORITY_LABEL[ext.priority]}`);
  lines.push(...ext.unknownLines);

  const structured = lines.length === 0 ? '' : [SEPARATOR, ...lines].join('\n');
  const result =
    structured === '' ? ext.prose : ext.prose === '' ? structured : `${ext.prose}\n\n${structured}`;

  // A JavaScript string's length is its UTF-16 code unit count, which is what Google counts.
  if (result.length > MAX_NOTES_CHARS) throw new NotesTooLongError(result.length);
  return result;
}
