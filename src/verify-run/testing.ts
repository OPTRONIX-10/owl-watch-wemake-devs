/** A run folder written line by line, for tests. */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { removeFolder } from '../state/testing.ts';

export const T0 = Date.parse('2026-01-01T00:00:00.000Z');

export type Line = {
  minute: number;
  message: string;
  agent?: string;
  kind?: string;
  incident?: string;
  data?: Record<string, unknown>;
};

export function runFolder(t: TestContext, lines: Line[], name = 'run'): string {
  const root = mkdtempSync(join(tmpdir(), 'owlwatch-run-'));
  t.after(() => removeFolder(root));
  const dir = join(root, name);
  mkdirSync(dir);
  const events = lines.map(({ minute, message, agent = 'owlwatch', kind = 'event', incident, data }) => {
    const time = new Date(T0 + minute * 60_000).toISOString();
    return { time, agent, incident: incident ?? null, kind, message, data };
  });
  writeFileSync(join(dir, 'events.jsonl'), events.map((event) => `${JSON.stringify(event)}\n`).join(''));
  const text = events.map((e) => `${e.time} | ${e.agent} | ${e.incident ?? '-'} | ${e.message}\n`).join('');
  writeFileSync(join(dir, 'night-shift.log'), text);
  return dir;
}
