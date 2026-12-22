import { join } from 'node:path';
import { loadCursor, readBatch, saveCursor, type LogLine } from '../log/cursor.ts';
import { fingerprint, parseErrorLine } from '../log/fingerprint.ts';
import { handoff, type Crew } from './context.ts';

function recordLine(crew: Crew, line: LogLine): string | undefined {
  const event = parseErrorLine(line.text);
  if (!event) return undefined;
  const occurrence = { fingerprint: fingerprint(event, crew.config.repoRoot), line, time: event.time };
  const { incident, isNew } = crew.ledger.record(occurrence);
  if (!isNew) return undefined;
  crew.log.write({ agent: 'watcher', incident: incident.id, message: `new incident: ${incident.title}` });
  handoff(crew, incident.id, 'watcher', 'triage', 'new error fingerprint');
  return incident.id;
}

/** Reads what the log gained since the saved cursor and returns the ids of new incidents. No model. */
export function watch(crew: Crew): string[] {
  const cursorFile = join(crew.config.dataDir, 'cursor.json');
  const opened: string[] = [];
  for (;;) {
    const before = loadCursor(cursorFile);
    const { lines, cursor } = readBatch(crew.config.logFile, before);
    for (const line of lines) {
      const id = recordLine(crew, line);
      if (id) opened.push(id);
    }
    if (!cursor || (cursor.source === before?.source && cursor.offset === before.offset)) return opened;
    // Saved after the ledger: a crash in between reads the lines again, and the ledger counts them once.
    saveCursor(cursorFile, cursor);
  }
}
