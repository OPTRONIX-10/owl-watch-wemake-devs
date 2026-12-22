import type { Clock } from '../adapters/clock.ts';
import type { GitHub } from '../adapters/github.ts';
import type { Sonar } from '../adapters/sonar.ts';
import type { TirionRunner } from '../adapters/tirion.ts';
import { safeText } from '../log/mask.ts';
import type { RunLog } from '../log/runlog.ts';
import type { Budget } from '../state/budget.ts';
import type { Incident, Ledger } from '../state/ledger.ts';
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

/** Every handoff goes to the ledger and the log. */
export function handoff(crew: Crew, id: string, from: string, to: string, reason: string): void {
  const text = safeText(reason, 500);
  crew.ledger.handoff(id, { from, to, reason: text });
  crew.log.write({ agent: from, incident: id, kind: 'handoff', message: `handoff to ${to}: ${text}` });
}

export function needsHuman(crew: Crew, id: string, from: string, reasons: string[]): void {
  const safe = reasons.map((reason) => safeText(reason, 500));
  crew.ledger.update(id, (incident) => {
    incident.status = 'needs-human';
    incident.reasons = safe;
  });
  handoff(crew, id, from, 'human', safe.join('; '));
}
