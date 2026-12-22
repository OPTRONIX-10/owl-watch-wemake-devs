import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { LogLine } from '../log/cursor.ts';
import type { Fingerprint } from '../log/fingerprint.ts';
import { safeText } from '../log/mask.ts';
import { errorCode, readJson, writeJson } from './atomic.ts';

export type Status = 'open' | 'triaged' | 'fixing' | 'gating' | 'ready' | 'needs-human';
export type Step = 'triage' | 'reproduce' | 'fix' | 'verify' | 'publish' | 'gate' | 'record';

export type Evidence = {
  count: number;
  firstSeen: string;
  lastSeen: string;
  samples: string[];
  /** Per log source, the end offset of the last line counted, so a line read again is not counted again. */
  marks: Record<string, number>;
};

export type GateResult = { at: string; commit: string; passed: boolean; reasons: string[] };

export type Handoff = { at: string; from: string; to: string; reason: string };

export type ProcessRef = { pid: number; startTime: string };

/** What triage decided, saved with its note so that a restart does not ask again. */
export type Decision = { to: 'fixer' | 'human'; reason: string };

export type Incident = {
  id: string;
  title: string;
  status: Status;
  step: Step;
  attempts: number;
  evidence: Evidence;
  note?: string;
  decision?: Decision;
  branch?: string;
  /** The commit the fix started from, and the last commit that passed the local checks. */
  base?: string;
  verified?: string;
  /** Why it needs a person. */
  reasons?: string[];
  commits: string[];
  pr?: { number: number; url: string };
  gates: GateResult[];
  sessions: string[];
  tirionProcess?: ProcessRef;
  history: Handoff[];
  createdAt: string;
  updatedAt: string;
};

export type Occurrence = { fingerprint: Fingerprint; line: LogLine; time: string };

export type Recorded = { incident: Incident; isNew: boolean; counted: boolean };

const MAX_SAMPLES = 5;
const ID = /^[a-z0-9-]+$/;
const DONE: ReadonlySet<Status> = new Set(['ready', 'needs-human']);

/** The same order on every machine, whatever its language. */
const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : Number(a > b));

export function createLedger(dataDir: string) {
  const dir = join(dataDir, 'incidents');

  function fileOf(id: string): string {
    if (!ID.test(id)) throw new Error(`Not an incident id: ${id}`);
    return join(dir, `${id}.json`);
  }

  const read = (id: string): Incident | undefined => readJson<Incident>(fileOf(id));

  function save(incident: Incident): Incident {
    const saved = { ...incident, updatedAt: new Date().toISOString() };
    writeJson(fileOf(saved.id), saved);
    return saved;
  }

  /** Read, change and write without yielding, so two callers in this process cannot lose an update. */
  function update(id: string, change: (incident: Incident) => void): Incident {
    const incident = read(id);
    if (!incident) throw new Error(`No incident ${id} in the ledger`);
    change(incident);
    return save(incident);
  }

  function handoff(id: string, entry: Omit<Handoff, 'at'>): Incident {
    return update(id, (incident) => {
      incident.history.push({ at: new Date().toISOString(), ...entry });
    });
  }

  function list(): Incident[] {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return [];
      throw error;
    }
    return names.filter((name) => name.endsWith('.json')).sort(byCodeUnit).map((name) => read(name.slice(0, -5))!);
  }

  const unfinished = (): Incident[] => list().filter((incident) => !DONE.has(incident.status));

  /** Counts one error line, opening the incident the first time its fingerprint is seen. */
  function record({ fingerprint, line, time }: Occurrence): Recorded {
    const id = `inc-${fingerprint.id}`;
    const existing = read(id);
    const incident = existing ?? newIncident(id, fingerprint, time);
    if (line.end <= (incident.evidence.marks[line.source] ?? 0)) return { incident, isNew: false, counted: false };
    addEvidence(incident.evidence, line, time);
    return { incident: save(incident), isNew: !existing, counted: true };
  }

  return { read, update, handoff, list, unfinished, record };
}

export type Ledger = ReturnType<typeof createLedger>;

function newIncident(id: string, { type, message, frame }: Fingerprint, time: string): Incident {
  const now = new Date().toISOString();
  return {
    id,
    title: safeText(`${type}: ${message} (${frame || 'no repository frame'})`, 300),
    status: 'open',
    step: 'triage',
    attempts: 0,
    evidence: { count: 0, firstSeen: time, lastSeen: time, samples: [], marks: {} },
    commits: [],
    gates: [],
    sessions: [],
    history: [],
    createdAt: now,
    updatedAt: now,
  };
}

function addEvidence(evidence: Evidence, line: LogLine, time: string): void {
  evidence.count += 1;
  evidence.lastSeen = time;
  evidence.marks[line.source] = line.end;
  if (evidence.samples.length < MAX_SAMPLES) evidence.samples.push(safeText(line.text));
}
