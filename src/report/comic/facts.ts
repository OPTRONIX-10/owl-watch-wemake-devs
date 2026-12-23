/** What the comic knows: the run folder first, the ledger only for what the folder does not say. */
import { basename, join } from 'node:path';
import { readTextIfPresent } from '../../state/atomic.ts';
import { readRun, type LogEvent } from '../../verify-run/events.ts';
import { loggedIncidents, type LoggedIncident } from '../../verify-run/incidents.ts';
import { eventFacts, incidentsOfNight, logProblems, SEVERITIES, type IncidentFacts, type NightFacts, type Severity } from '../facts.ts';
import { plain } from '../plain.ts';

const INCIDENT_ID = /^inc-[a-z0-9-]+$/;
const PR_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;
const PUSHED = /^pushed \S+ to (\S+)$/;
const VERDICT = /^quality gate (\S+) for (\S+)$/;
// No part of the pattern can run past a parenthesis or a space, so matching stays linear.
const FRAME = /\(([^\s()]+) ([^\s()]+)\)$/;
const SOURCE_FILE = /\.[cm]?[jt]s$/;
const NEW = /^new incident: /;
const READY = /^handoff to reporter: ready/;
const REPORT_HEAD = /^- (inc-[a-z0-9-]+) \((\w+)(?: unknown)?\): /;
const REPORT_COUNT = /, (\d+) error line/;

export type Frame = { func: string; file: string };

export type ComicIncident = IncidentFacts & {
  frame?: Frame;
  /** Undefined when this log does not show the alarm. */
  alarmAt?: number;
  readyAt?: number;
  firstAt: number;
  lastAt: number;
  /** The steps the log shows as finished. */
  did: { reproduced: boolean; fixed: boolean; checked: boolean; retries: number };
  /** SonarQube's last logged verdict. */
  stamp?: 'PASSED' | 'REJECTED';
};

export type ComicFacts = Omit<NightFacts, 'incidents'> & {
  incidents: ComicIncident[];
  start?: number;
  end?: number;
  stoppedCleanly: boolean;
  ledgerFound: boolean;
};

/** The text log has no kinds, so they are read from the wording the crew uses. */
function withKind(event: LogEvent): LogEvent {
  const kinds: [RegExp, string][] = [
    [/^handoff to /, 'handoff'],
    [/^(started|restarted by the supervisor) as process /, 'start'],
    [/^stopped cleanly/, 'stop'],
    [/^(interrupted during |took over the lock)/, 'recovery'],
  ];
  const kind = kinds.find(([pattern]) => pattern.test(event.message))?.[1] ?? event.kind;
  const restart = event.message.startsWith('restarted by');
  return { ...event, kind, ...(restart && { data: { restart: true } }) };
}

export const githubPr = (url: string | undefined): string | undefined => (url && PR_URL.test(url) ? url : undefined);

function last<T>(values: (T | undefined)[]): T | undefined {
  return values.findLast((value) => value !== undefined);
}

function stepsOf(events: LogEvent[]): ComicIncident['did'] {
  const said = (pattern: RegExp) => events.some((event) => pattern.test(event.message));
  return {
    reproduced: said(/^reproduce committed as /),
    fixed: said(/^fix committed as /),
    checked: said(/^local checks passed for /),
    retries: events.filter((event) => /^handoff to fixer: quality gate failed/.test(event.message)).length,
  };
}

type Verdict = { status: string; commit: string };

function verdictsOf(events: LogEvent[]): Verdict[] {
  return events.flatMap((event) => {
    const found = event.agent === 'gatekeeper' ? VERDICT.exec(event.message) : null;
    return found ? [{ status: found[1]!, commit: found[2]! }] : [];
  });
}

/** The log's rejections, with the ledger's reasons for the same commit where it has them. */
function rejectionsOf(verdicts: Verdict[], ledger: IncidentFacts | undefined): IncidentFacts['rejections'] {
  return verdicts
    .filter(({ status }) => status !== 'OK')
    .map(({ status, commit }) => ({
      commit,
      reasons: ledger?.rejections.find((gate) => gate.commit === commit)?.reasons ?? [`quality gate ${status}`],
    }));
}

type Reported = { severity?: Severity; errors: number };

function reportLine(line: string): [string, Reported][] {
  const head = REPORT_HEAD.exec(line);
  const count = head && REPORT_COUNT.exec(line.slice(head[0].length));
  if (!head || !count) return [];
  const severity = SEVERITIES.find((value) => value === head[2]);
  return [[head[1]!, { severity, errors: Number(count[1]) }]];
}

const fromReport = (text: string): Map<string, Reported> => new Map(text.split('\n').flatMap(reportLine));

function frameOf(title: string): Frame | undefined {
  const [, func, file] = FRAME.exec(title) ?? [];
  return func && file && SOURCE_FILE.test(file) ? { func, file } : undefined;
}

type Sources = { logged: LoggedIncident; events: LogEvent[]; ledger?: IncidentFacts; reported?: Reported };

function incidentOf({ logged, events, ledger, reported }: Sources): ComicIncident {
  const alarm = events.find((event) => event.agent === 'watcher' && NEW.test(event.message));
  const title = plain(alarm?.message.replace(NEW, '') ?? ledger?.title ?? 'an error this log does not describe');
  const frame = frameOf(title);
  const ready = logged.outcome === 'ready' ? events.findLast((event) => READY.test(event.message)) : undefined;
  const verdicts = verdictsOf(events);
  const pushed = last(events.map((event) => githubPr(PUSHED.exec(event.message)?.[1])));
  const reasons = logged.outcome === 'needs-human' ? [logged.detail] : [];
  return {
    id: logged.id,
    title,
    outcome: logged.outcome,
    step: ledger?.step ?? 'unknown',
    severity: reported?.severity ?? ledger?.severity,
    errors: reported?.errors ?? ledger?.errors ?? 0,
    prUrl: pushed ?? githubPr(ledger?.prUrl),
    reasons: reasons.map((reason) => plain(reason)),
    rejections: rejectionsOf(verdicts, ledger),
    ...(frame && { frame }),
    alarmAt: alarm?.time,
    readyAt: ready?.time,
    firstAt: events[0]!.time,
    lastAt: events.at(-1)!.time,
    did: stepsOf(events),
    ...(verdicts.length > 0 && { stamp: verdicts.at(-1)!.status === 'OK' ? ('PASSED' as const) : ('REJECTED' as const) }),
  };
}

function ledgerOf(dataDir: string, events: LogEvent[]): { incidents: IncidentFacts[]; problem?: string } {
  try {
    return { incidents: incidentsOfNight(dataDir, events) };
  } catch {
    return { incidents: [], problem: 'the ledger could not be read' };
  }
}

/** Each incident's own lines, in the order the incidents first appear. */
function byIncident(events: LogEvent[]): Map<string, LogEvent[]> {
  const groups = new Map<string, LogEvent[]>();
  for (const event of events) {
    const id = event.incident;
    if (id === undefined || !INCIDENT_ID.test(id)) continue;
    groups.set(id, [...(groups.get(id) ?? []), event]);
  }
  return groups;
}

export function comicFacts(runDir: string, dataDir: string): ComicFacts {
  const files = readRun(runDir);
  const events = files.json?.events ?? files.text?.events.map(withKind) ?? [];
  const ledger = ledgerOf(dataDir, events);
  const reported = fromReport(readTextIfPresent(join(runDir, 'morning.txt')) ?? '');
  const groups = byIncident(events);
  const incidents = loggedIncidents(events)
    .incidents.filter(({ id }) => groups.has(id))
    .map((logged) =>
      incidentOf({
        logged,
        events: groups.get(logged.id)!,
        ledger: ledger.incidents.find(({ id }) => id === logged.id),
        reported: reported.get(logged.id),
      }),
    );
  const lastStart = events.findLastIndex((event) => event.kind === 'start');
  return {
    night: basename(runDir),
    ...eventFacts(events),
    incidents,
    start: events[0]?.time,
    end: events.at(-1)?.time,
    stoppedCleanly: events.findLastIndex((event) => event.kind === 'stop') > lastStart,
    ledgerFound: incidents.every(({ id }) => ledger.incidents.some((known) => known.id === id)),
    problems: [...logProblems(files), ...(ledger.problem ? [ledger.problem] : [])],
  };
}
