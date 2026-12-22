/** What the log says became of each incident, and which finished steps it shows again. */
import type { LogEvent } from './events.ts';

export type Outcome = 'ready' | 'needs-human' | 'unfinished';
export type LoggedIncident = { id: string; outcome: Outcome; detail: string };
export type Repeat = { at: number; incident: string; step: string };

type State = LoggedIncident & { finished: Set<string> };

const HANDOFF = /^handoff to (\S+): (.*)$/;

function outcomeOf({ kind, message }: LogEvent): Omit<LoggedIncident, 'id'> | undefined {
  const [, to, reason = ''] = (kind === 'handoff' ? HANDOFF.exec(message) : null) ?? [];
  if (to === 'human') return { outcome: 'needs-human', detail: reason };
  if (to === 'reporter' && reason.startsWith('ready for review')) return { outcome: 'ready', detail: reason };
  return undefined;
}

type Marker = [agent: string, pattern: RegExp, step: (found: string) => string];

/** The line each step writes when it is done. */
const MARKERS: Marker[] = [
  ['watcher', /^new incident: /, () => 'watch'],
  ['triage', /^handoff to /, () => 'triage'],
  ['fixer', /^(\S+) committed as /, (name) => name],
  ['gatekeeper', /^local checks passed for (\S+)/, (commit) => `verify of ${commit}`],
  ['gatekeeper', /^pushed (\S+) to /, (commit) => `publish of ${commit}`],
  ['gatekeeper', /^handoff to reporter: ready/, () => 'record'],
];

function finishedStep({ agent, message }: LogEvent): string | undefined {
  for (const [by, pattern, step] of MARKERS) {
    const match = agent === by ? pattern.exec(message) : null;
    if (match) return step(match[1] ?? '');
  }
  return undefined;
}

/** A gate is polled again after a crash by design, so its verdict repeats only once the incident is over. */
function repeatedStep(state: State, event: LogEvent, step: string | undefined): string | undefined {
  if (step !== undefined) return state.finished.has(step) ? step : undefined;
  const lateGate = event.agent === 'gatekeeper' && event.message.startsWith('quality gate ');
  return lateGate && state.outcome !== 'unfinished' ? 'gate' : undefined;
}

export function loggedIncidents(events: LogEvent[]): { incidents: LoggedIncident[]; repeats: Repeat[] } {
  const states = new Map<string, State>();
  const repeats: Repeat[] = [];
  for (const event of events) {
    const id = event.incident;
    if (id === undefined) continue;
    const state: State = states.get(id) ?? { id, outcome: 'unfinished', detail: '', finished: new Set() };
    states.set(id, state);
    const step = finishedStep(event);
    const again = repeatedStep(state, event, step);
    if (again !== undefined) repeats.push({ at: event.time, incident: id, step: again });
    if (step !== undefined) state.finished.add(step);
    Object.assign(state, outcomeOf(event));
  }
  const incidents = [...states.values()].map(({ id, outcome, detail }) => ({ id, outcome, detail }));
  return { incidents, repeats };
}
