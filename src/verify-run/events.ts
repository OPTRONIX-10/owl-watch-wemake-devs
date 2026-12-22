/** Reads the two files of a run folder. Nothing else is consulted. */
import { join } from 'node:path';
import { readTextIfPresent } from '../state/atomic.ts';

export type LogEvent = {
  /** Milliseconds since the epoch. */
  time: number;
  at: string;
  agent: string;
  incident?: string;
  kind: string;
  message: string;
  data?: Record<string, unknown>;
};

export type ParsedFile = { events: LogEvent[]; unreadable: number };

/** A file that is not there is undefined, which is not the same as an empty one. */
export type RunFiles = { json?: ParsedFile; text?: ParsedFile };

type Fields = Record<string, unknown>;

function toEvent({ time, agent, incident, kind, message, data }: Fields): LogEvent | undefined {
  if (typeof time !== 'string' || typeof agent !== 'string' || typeof message !== 'string') return undefined;
  const at = Date.parse(time);
  if (Number.isNaN(at)) return undefined;
  return {
    time: at,
    at: time,
    agent,
    message,
    kind: typeof kind === 'string' ? kind : 'event',
    ...(typeof incident === 'string' && incident !== '-' && { incident }),
    ...(typeof data === 'object' && data !== null && { data: data as Fields }),
  };
}

function jsonLine(line: string): LogEvent | undefined {
  try {
    const value: unknown = JSON.parse(line);
    return typeof value === 'object' && value !== null ? toEvent(value as Fields) : undefined;
  } catch {
    return undefined;
  }
}

function textLine(line: string): LogEvent | undefined {
  const match = /^(\S+) \| ([^|]+) \| (\S+) \| (.*)$/.exec(line);
  if (!match) return undefined;
  const [, time, agent, incident, message] = match;
  return toEvent({ time, agent, incident, message });
}

function parse(path: string, read: (line: string) => LogEvent | undefined): ParsedFile | undefined {
  const content = readTextIfPresent(path);
  if (content === undefined) return undefined;
  const parsed: ParsedFile = { events: [], unreadable: 0 };
  for (const line of content.split('\n')) {
    if (line.trim() === '') continue;
    const event = read(line.replace(/\r$/, ''));
    if (event) parsed.events.push(event);
    else parsed.unreadable += 1;
  }
  return parsed;
}

export function readRun(dir: string): RunFiles {
  return { json: parse(join(dir, 'events.jsonl'), jsonLine), text: parse(join(dir, 'night-shift.log'), textLine) };
}
