/** When the crew was demonstrably running without a person starting it again. */
import type { LogEvent } from './events.ts';

export const MAX_GAP_MS = 15 * 60 * 1000;
export const REQUIRED_MS = 6 * 60 * 60 * 1000;

export type Span = { start: number; end: number };
export type Gap = Span & { endedByManualStart: boolean };

export type Timeline = {
  stretches: Span[];
  longest?: Span;
  gaps: Gap[];
  manualStarts: number[];
  restarts: number[];
  outOfOrder: number;
};

export const durationOf = ({ start, end }: Span): number => end - start;

/** The launcher's lines do not show that the crew was watching. */
export const crewEvents = (events: LogEvent[]): LogEvent[] => events.filter((event) => event.agent !== 'launcher');

const announcesRestart = ({ agent, message }: LogEvent) => agent === 'supervisor' && /\brestart(?:ing\b| \d+ of )/i.test(message);

/**
 * A start counts as the supervisor's only when the log says so: in the start's own data, or by a
 * supervisor line announcing a restart since the previous start. Anything else is taken as a person's.
 */
function isRestart(event: LogEvent, announced: boolean): boolean {
  const { restart, manual } = event.data ?? {};
  if (manual === true) return false;
  return restart === true || manual === false || announced;
}

export function timeline(events: LogEvent[]): Timeline {
  const result: Timeline = { stretches: [], gaps: [], manualStarts: [], restarts: [], outOfOrder: 0 };
  let current: Span | undefined;
  let announced = false;
  for (const event of crewEvents(events)) {
    const { time } = event;
    let manual = false;
    if (event.kind === 'start') {
      const restart = isRestart(event, announced);
      (restart ? result.restarts : result.manualStarts).push(time);
      manual = !restart;
      announced = false;
    } else if (announcesRestart(event)) announced = true;
    const gap = current !== undefined && time - current.end > MAX_GAP_MS;
    if (gap) result.gaps.push({ start: current!.end, end: time, endedByManualStart: manual });
    if (current && time < current.end) result.outOfOrder += 1;
    if (!current || manual || gap) {
      current = { start: time, end: time };
      result.stretches.push(current);
    } else current.end = Math.max(current.end, time);
  }
  result.longest = result.stretches.toSorted((a, b) => durationOf(b) - durationOf(a))[0];
  return result;
}
