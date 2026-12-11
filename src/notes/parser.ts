// A port of NotesExtensionParser.swift and DriveURLDetector.swift from the app repo.
// The Swift code is authoritative; the shared fixtures hold the two together.
import { parseTimeOfDay, type TimeOfDay } from './time-of-day';

export type Priority = 'low' | 'medium' | 'high' | 'urgent';
export const PRIORITIES: readonly Priority[] = ['low', 'medium', 'high', 'urgent'];
/** How pressing each priority is, higher first. A task without one ranks below `low`, at 0. */
export const PRIORITY_RANK: Record<Priority, number> = { low: 1, medium: 2, high: 3, urgent: 4 };

export interface Attachment {
  filename: string;
  driveURL: string;
  fileId: string | null;
  /** `autoPromoted` attachments come from a Drive URL in the prose and are never written back. */
  source: 'encoded' | 'autoPromoted';
}

export interface NotesExtension {
  prose: string;
  attachments: Attachment[];
  labels: string[];
  priority: Priority | null;
  time: TimeOfDay | null;
  alarm: boolean | null;
  /** Tail lines this parser does not understand, kept verbatim. */
  unknownLines: string[];
}

export function emptyNotes(): NotesExtension {
  return { prose: '', attachments: [], labels: [], priority: null, time: null, alarm: null, unknownLines: [] };
}

const SEPARATOR_RE = /^\s*[─—_\-=]{4,}\s*KiteTasks\s*[─—_\-=]{4,}\s*$/i;
const ATTACHMENT_RE = /^Attachment:\s+(.+)\s+([·•‧・])\s+(https?:\/\/\S+?)[.,;:!?)\]}>'"]*\s*$/i;
const FILE_ID_RE =
  /https?:\/\/(?:drive|docs)\.google\.com\/(?:file|document|spreadsheets|presentation)\/d\/([^/?#\s]+)/;
const DRIVE_PATTERNS: { re: RegExp; folder: boolean }[] = [
  { re: /https?:\/\/drive\.google\.com\/file\/d\/([^/?#\s]+)/g, folder: false },
  { re: /https?:\/\/docs\.google\.com\/document\/d\/([^/?#\s]+)/g, folder: false },
  { re: /https?:\/\/docs\.google\.com\/spreadsheets\/d\/([^/?#\s]+)/g, folder: false },
  { re: /https?:\/\/docs\.google\.com\/presentation\/d\/([^/?#\s]+)/g, folder: false },
  { re: /https?:\/\/drive\.google\.com\/drive\/folders\/([^/?#\s]+)/g, folder: true },
];

/** Swift's `.whitespaces`: tab and the Unicode space separators, not newlines. */
const trimSpaces = (text: string) => text.replace(/^[\t\p{Zs}]+|[\t\p{Zs}]+$/gu, '');
const afterColon = (line: string) => line.slice(line.indexOf(':') + 1);

export function parseNotes(notes: string): NotesExtension {
  if (notes === '') return emptyNotes();
  const normalized = notes.replaceAll('\r\n', '\n');
  const lines = normalized.split('\n');

  // The LAST separator line, so prose can hold a horizontal rule of its own.
  let separatorIndex = -1;
  lines.forEach((line, index) => {
    if (SEPARATOR_RE.test(line)) separatorIndex = index;
  });

  const ext = separatorIndex >= 0 ? parseWithSeparator(lines, separatorIndex) : parseFallback(lines, normalized);
  // "No time means no alarm", on read as well as on write.
  if (ext.time === null) ext.alarm = null;
  return ext;
}

function parseWithSeparator(lines: string[], separatorIndex: number): NotesExtension {
  const proseLines = lines.slice(0, separatorIndex);
  // The encoder writes prose, a blank line, then the separator.
  if (proseLines.at(-1) === '') proseLines.pop();
  const ext = emptyNotes();
  ext.prose = proseLines.join('\n');
  for (const raw of lines.slice(separatorIndex + 1)) {
    if (trimSpaces(raw) === '') continue;
    dispatch(raw, ext);
  }
  autoPromote(ext.prose, ext);
  return ext;
}

function parseFallback(lines: string[], normalized: string): NotesExtension {
  const ext = emptyNotes();
  ext.prose = normalized;
  // Without a bounded tail only Attachment: lines are safe to recover.
  for (const line of lines) {
    if (line.length >= 2048 || !line.toLowerCase().startsWith('attachment:')) continue;
    const attachment = parseAttachmentLine(line);
    if (attachment) ext.attachments.push(attachment);
  }
  autoPromote(normalized, ext);
  return ext;
}

function dispatch(raw: string, ext: NotesExtension): void {
  const lower = trimSpaces(raw).slice(0, 12).toLowerCase();
  if (lower.startsWith('attachment:')) {
    const attachment = parseAttachmentLine(raw);
    if (attachment) ext.attachments.push(attachment);
    else ext.unknownLines.push(raw);
  } else if (lower.startsWith('labels:')) {
    ext.labels = afterColon(raw)
      .split(',')
      .map(trimSpaces)
      .filter((label) => label !== '');
  } else if (lower.startsWith('priority:')) {
    const value = trimSpaces(afterColon(raw)).toLowerCase();
    const priority = PRIORITIES.find((p) => p === value);
    if (priority) ext.priority = priority;
    else ext.unknownLines.push(raw);
  } else if (lower.startsWith('time:')) {
    const time = parseTimeOfDay(trimSpaces(afterColon(raw)));
    if (time) ext.time = time;
    else ext.unknownLines.push(raw);
  } else if (lower.startsWith('alarm:')) {
    const value = trimSpaces(afterColon(raw)).toLowerCase();
    if (value === 'on') ext.alarm = true;
    else if (value === 'off') ext.alarm = false;
    else ext.unknownLines.push(raw);
  } else {
    ext.unknownLines.push(raw);
  }
}

function parseAttachmentLine(line: string): Attachment | null {
  const match = ATTACHMENT_RE.exec(line);
  const name = match?.[1];
  const url = match?.[3];
  if (name === undefined || url === undefined) return null;
  return {
    filename: trimSpaces(name).normalize('NFC'),
    driveURL: url,
    fileId: extractFileId(url),
    source: 'encoded',
  };
}

function extractFileId(text: string): string | null {
  return FILE_ID_RE.exec(text)?.[1] ?? null;
}

function scanDriveUrls(text: string): { url: string; fileId: string | null }[] {
  const found: { index: number; url: string; fileId: string | null }[] = [];
  for (const { re, folder } of DRIVE_PATTERNS) {
    for (const match of text.matchAll(re)) {
      found.push({ index: match.index ?? 0, url: match[0], fileId: folder ? null : (match[1] ?? null) });
    }
  }
  return found.sort((a, b) => a.index - b.index);
}

/** Drive URLs in the prose that no encoded attachment already covers. */
function autoPromote(prose: string, ext: NotesExtension): void {
  if (!prose.includes('.google.com/')) return;
  const existingIds = new Set(ext.attachments.map((a) => a.fileId).filter((id) => id !== null));
  const existingUrls = new Set(ext.attachments.map((a) => a.driveURL));
  const seen = new Set<string>();
  for (const match of scanDriveUrls(prose)) {
    const key = match.fileId ?? match.url;
    if (seen.has(key)) continue;
    seen.add(key);
    if (match.fileId !== null && existingIds.has(match.fileId)) continue;
    if (existingUrls.has(match.url)) continue;
    ext.attachments.push({ filename: key, driveURL: match.url, fileId: match.fileId, source: 'autoPromoted' });
  }
}
