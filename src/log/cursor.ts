import { createHash } from 'node:crypto';
import { closeSync, fstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { errorCode, readJson, writeJson } from '../state/atomic.ts';

const HEAD_BYTES = 4096;
const DEFAULT_MAX_BYTES = 1024 * 1024;
const NEWLINE = 10;

/** `source` names one file's content (file id and a hash of its first line); `offset` is in bytes. */
export type Cursor = { source: string; offset: number };

/** `end` is the byte offset just past the line, so (source, end) names the line for good. */
export type LogLine = { text: string; source: string; end: number };

/** Save `cursor` only after the lines are in the ledger; it is undefined while there is nothing to read. */
export type Batch = { lines: LogLine[]; cursor: Cursor | undefined };

type OpenLog = { fd: number; size: number; fileId: string; head: string };

function readAt(fd: number, offset: number, length: number): Buffer {
  const buffer = Buffer.alloc(length);
  let filled = 0;
  while (filled < length) {
    const count = readSync(fd, buffer, filled, length - filled, offset + filled);
    if (count === 0) break;
    filled += count;
  }
  return buffer.subarray(0, filled);
}

/** Undefined until the first line is complete: before that the file cannot be told apart from another. */
function headHash(fd: number): string | undefined {
  const bytes = readAt(fd, 0, HEAD_BYTES);
  const newline = bytes.indexOf(NEWLINE);
  if (newline < 0 && bytes.length < HEAD_BYTES) return undefined;
  const firstLine = newline < 0 ? bytes : bytes.subarray(0, newline);
  return createHash('sha256').update(firstLine).digest('hex').slice(0, 12);
}

/** Runs `use` on the file if it exists and has a first line. */
function withLog<T>(path: string, use: (log: OpenLog) => T): T | undefined {
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined;
    throw error;
  }
  try {
    const stat = fstatSync(fd, { bigint: true });
    const head = stat.isFile() ? headHash(fd) : undefined;
    return head === undefined ? undefined : use({ fd, size: Number(stat.size), fileId: `${stat.dev}.${stat.ino}`, head });
  } finally {
    closeSync(fd);
  }
}

function sourceOf(log: OpenLog): string {
  return `${log.fileId}-${log.head}`;
}

function splitLines(bytes: Buffer, source: string, offset: number): LogLine[] {
  const lines: LogLine[] = [];
  let start = 0;
  while (start < bytes.length) {
    const newline = bytes.indexOf(NEWLINE, start);
    const stop = newline < 0 ? bytes.length : newline;
    const next = newline < 0 ? bytes.length : newline + 1;
    const text = bytes.toString('utf8', start, stop).replace(/\r$/, '');
    if (text !== '') lines.push({ text, source, end: offset + next });
    start = next;
  }
  return lines;
}

/**
 * Takes whole lines only, cutting at a newline byte, so a multi-byte character is never split.
 * A `finished` file gets no more writes, so its unterminated last line is taken as it is.
 */
function take(log: OpenLog, from: Cursor, maxBytes: number, finished: boolean): Batch {
  const bytes = readAt(log.fd, from.offset, Math.min(maxBytes, Math.max(0, log.size - from.offset)));
  const complete = bytes.lastIndexOf(NEWLINE) + 1;
  // A line longer than a whole batch is passed over, or it would block the log for ever.
  const all = bytes.length === maxBytes ? complete === 0 : finished && from.offset + bytes.length >= log.size;
  const used = all ? bytes.length : complete;
  const oversized = all && complete === 0 && bytes.length === maxBytes;
  return {
    lines: oversized ? [] : splitLines(bytes.subarray(0, used), from.source, from.offset),
    cursor: { source: from.source, offset: from.offset + used },
  };
}

/** The file the cursor was reading, under its new name: the same file, or a copy with the same first line. */
function findRotated(path: string, cursor: Cursor): string | undefined {
  const name = basename(path);
  const stem = name.replace(/\.[^.]*$/, '');
  const siblings = readdirSync(dirname(path))
    .filter((entry) => entry !== name && entry.startsWith(stem))
    .map((entry) => join(dirname(path), entry));
  const matches = (test: (source: string) => boolean) =>
    siblings.find((sibling) => withLog(sibling, (log) => log.size > cursor.offset && test(sourceOf(log))));
  const head = cursor.source.slice(cursor.source.lastIndexOf('-'));
  return matches((source) => source === cursor.source) ?? matches((source) => source.endsWith(head));
}

function drainRotated(path: string, cursor: Cursor, maxBytes: number): Batch | undefined {
  const rotated = findRotated(path, cursor);
  return rotated === undefined ? undefined : withLog(rotated, (log) => take(log, cursor, maxBytes, true));
}

/** The next whole lines after the cursor. The rest of a rotated file comes before the new one. */
export function readBatch(path: string, cursor: Cursor | undefined, maxBytes: number = DEFAULT_MAX_BYTES): Batch {
  const current = withLog(path, (log) => ({ source: sourceOf(log), size: log.size }));
  const resumable = current !== undefined && cursor?.source === current.source && cursor.offset <= current.size;
  if (cursor !== undefined && !resumable) {
    const rest = drainRotated(path, cursor, maxBytes);
    if (rest !== undefined) return rest;
  }
  const batch = withLog(path, (log) => {
    const source = sourceOf(log);
    const offset = cursor?.source === source && cursor.offset <= log.size ? cursor.offset : 0;
    return take(log, { source, offset }, maxBytes, false);
  });
  return batch ?? { lines: [], cursor };
}

export function loadCursor(file: string): Cursor | undefined {
  return readJson<Cursor>(file);
}

export function saveCursor(file: string, cursor: Cursor): void {
  writeJson(file, cursor);
}
