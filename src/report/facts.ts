/** What happened in the night, gathered from the ledger and the run log. No wording for readers here. */
import { basename } from 'node:path';
import { createLedger, type Incident } from '../state/ledger.ts';
import { readRun, type LogEvent } from '../verify-run/events.ts';
import type { Outcome } from '../verify-run/incidents.ts';
import { durationOf, timeline, type Gap } from '../verify-run/stretches.ts';

export const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
export type Severity = (typeof SEVERITIES)[number];

export type IncidentFacts = {
  id: string;
  title: string;
  outcome: Outcome;
  step: string;
  severity?: Severity;
  errors: number;
  prUrl?: string;
  reasons: string[];
  rejections: { commit: string; reasons: string[] }[];
};

export type Resume = { at: string; incident?: string; step?: string; message: string };

export type NightFacts = {
  night: string;
  watchedMs: number;
  incidents: IncidentFacts[];
  restarts: number[];
  resumes: Resume[];
  serviceTrouble: LogEvent[];
  waits: LogEvent[];
  gaps: Gap[];
  problems: string[];
};

function severityOf(note: string | undefined): Severity | undefined {
  try {
    const { severity } = JSON.parse(note ?? '') as { severity?: unknown };
    return SEVERITIES.find((known) => known === severity);
  } catch {
    return undefined;
  }
}

function incidentFacts(incident: Incident, since: number): IncidentFacts {
  const { id, title, status, step, note, evidence, pr, reasons = [], gates } = incident;
  return {
    id,
    title,
    step,
    outcome: status === 'ready' || status === 'needs-human' ? status : 'unfinished',
    severity: severityOf(note),
    errors: evidence.count,
    prUrl: pr?.url,
    reasons,
    rejections: gates.filter((gate) => !gate.passed && Date.parse(gate.at) >= since),
  };
}

/** The ledger outlives a night, so only incidents this night touched are reported. */
export function incidentsOfNight(dataDir: string, events: LogEvent[]): IncidentFacts[] {
  const logged = new Set(events.map((event) => event.incident));
  const since = events[0]?.time ?? Number.POSITIVE_INFINITY;
  return createLedger(dataDir)
    .list()
    .filter((incident) => logged.has(incident.id) || Date.parse(incident.updatedAt) >= since)
    .map((incident) => incidentFacts(incident, since));
}

function resumeOf({ at, incident, message, data }: LogEvent): Resume {
  const step = typeof data?.step === 'string' ? data.step : undefined;
  return { at, incident, step, message };
}

const isServiceTrouble = ({ agent, data }: LogEvent) => agent === 'launcher' && data?.trouble === true;
const isWait = ({ agent, message }: LogEvent) => agent === 'owlwatch' && /^Tirion [\w-]+: waiting/.test(message);

export function logProblems({ json, text }: ReturnType<typeof readRun>): string[] {
  const problems: string[] = [];
  if (!json) problems.push('events.jsonl is missing');
  if (!text) problems.push('night-shift.log is missing');
  const unreadable = (json?.unreadable ?? 0) + (text?.unreadable ?? 0);
  if (unreadable > 0) problems.push(`${unreadable} line(s) of the run log could not be read`);
  return problems;
}

/** What the events alone show. */
export function eventFacts(events: LogEvent[]) {
  const { stretches, restarts, gaps } = timeline(events);
  return {
    watchedMs: stretches.reduce((total, stretch) => total + durationOf(stretch), 0),
    restarts,
    resumes: events.filter((event) => event.kind === 'recovery').map(resumeOf),
    serviceTrouble: events.filter(isServiceTrouble),
    waits: events.filter(isWait),
    gaps,
  };
}

export function gatherFacts(runDir: string, dataDir: string): NightFacts {
  const files = readRun(runDir);
  const events = files.json?.events ?? [];
  return {
    night: basename(runDir),
    ...eventFacts(events),
    incidents: incidentsOfNight(dataDir, events),
    problems: logProblems(files),
  };
}
