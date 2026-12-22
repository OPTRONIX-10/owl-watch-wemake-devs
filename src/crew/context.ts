import type { Clock } from '../adapters/clock.ts';
import type { GitHub } from '../adapters/github.ts';
import type { Sonar } from '../adapters/sonar.ts';
import type { TirionRunner } from '../adapters/tirion.ts';
import { safeText } from '../log/mask.ts';
import type { RunLog } from '../log/runlog.ts';
import type { Budget } from '../state/budget.ts';
import type { Incident, Ledger, Step } from '../state/ledger.ts';
import { systemProbe, type ProcessProbe } from '../state/process.ts';
import type { CrewConfig } from './config.ts';

export type Crew = {
  config: CrewConfig;
  ledger: Ledger;
  log: RunLog;
  budget: Budget;
  clock: Clock;
  tirion: TirionRunner;
  github: GitHub;
  sonar: Sonar;
  probe?: ProcessProbe;
  /** Told when a step starts and when its work is done, before the checkpoint. */
  onStep?: (step: Step, phase: 'start' | 'done') => Promise<void>;
  /** Awaited after each saved checkpoint. A stopping crew never returns from it. */
  afterCheckpoint?: () => Promise<void>;
};

export const probeOf = (crew: Crew): ProcessProbe => crew.probe ?? systemProbe;

export function isDone({ status }: Incident): boolean {
  return status === 'ready' || status === 'needs-human';
}

export function incidentOf(crew: Crew, id: string): Incident {
  const incident = crew.ledger.read(id);
  if (!incident) throw new Error(`No incident ${id} in the ledger`);
  return incident;
}

function logHandoff(crew: Crew, id: string, from: string, to: string, reason: string): void {
  crew.log.write({ agent: from, incident: id, kind: 'handoff', message: `handoff to ${to}: ${reason}` });
}

/** Every handoff goes to the ledger and the log, once: a step repeated after a crash adds nothing. */
export function handoff(crew: Crew, id: string, from: string, to: string, reason: string): void {
  const text = safeText(reason, 500);
  const same = incidentOf(crew, id).history.some((entry) => entry.from === from && entry.to === to && entry.reason === text);
  if (same) return;
  crew.ledger.handoff(id, { from, to, reason: text });
  logHandoff(crew, id, from, to, text);
}

export function needsHuman(crew: Crew, id: string, from: string, reasons: string[]): void {
  const safe = reasons.map((reason) => safeText(reason, 500));
  const reason = safeText(safe.join('; '), 500);
  // One write: a crash cannot leave the incident finished without its handoff.
  crew.ledger.update(id, (incident) => {
    incident.status = 'needs-human';
    incident.reasons = safe;
    incident.history.push({ at: new Date().toISOString(), from, to: 'human', reason });
  });
  logHandoff(crew, id, from, 'human', reason);
}
