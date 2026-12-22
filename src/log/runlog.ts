import { appendFileSync, closeSync, fstatSync, mkdirSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
import type { Night } from '../state/night.ts';
import { safeText, safeValue } from './mask.ts';

export const HEARTBEAT_MS = 10 * 60 * 1000;

export type EventKind = 'start' | 'stop' | 'recovery' | 'handoff' | 'heartbeat' | 'event';

export type RunEvent = {
  agent: string;
  message: string;
  incident?: string;
  kind?: EventKind;
  data?: Record<string, unknown>;
};

export type RunLog = {
  dir: string;
  write(event: RunEvent): void;
  /** Writes a heartbeat at each interval until the returned function is called. */
  startHeartbeat(intervalMs?: number): () => void;
};

function endsMidLine(path: string): boolean {
  const fd = openSync(path, 'a+');
  try {
    const { size } = fstatSync(fd);
    const last = Buffer.alloc(1);
    return size > 0 && readSync(fd, last, 0, 1, size - 1) === 1 && last[0] !== 10;
  } finally {
    closeSync(fd);
  }
}

/** A crash can leave half a line. It is left as it is and closed, so the next event gets its own line. */
function closeTornLine(path: string): void {
  if (endsMidLine(path)) appendFileSync(path, '\n');
}

function oneLine(text: string): string {
  return safeText(text).replace(/\s+/g, (space) => (/[\r\n\u2028\u2029]/.test(space) ? ' ' : space));
}

/** Append only, stamped from the real clock, in the folder of the date the night started. */
export function createRunLog(runsDir: string, night: Night): RunLog {
  const dir = join(runsDir, night.date);
  mkdirSync(dir, { recursive: true });
  const textFile = join(dir, 'night-shift.log');
  const jsonFile = join(dir, 'events.jsonl');
  closeTornLine(textFile);
  closeTornLine(jsonFile);

  function write({ agent, message, incident, kind = 'event', data }: RunEvent): void {
    const time = new Date().toISOString();
    const text = oneLine(message);
    const event = { time, agent, incident: incident ?? null, kind, message: text, ...(data && { data: safeValue(data) }) };
    appendFileSync(jsonFile, `${JSON.stringify(event)}\n`);
    appendFileSync(textFile, `${time} | ${agent} | ${incident ?? '-'} | ${text}\n`);
    night.touch();
  }

  function startHeartbeat(intervalMs: number = HEARTBEAT_MS): () => void {
    const timer = setInterval(() => write({ agent: 'owlwatch', kind: 'heartbeat', message: 'heartbeat' }), intervalMs);
    return () => clearInterval(timer);
  }

  return { dir, write, startHeartbeat };
}
