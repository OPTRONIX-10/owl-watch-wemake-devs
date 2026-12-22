/** The plain-text morning report. Every number here comes from the facts. */
import { iso, span } from '../verify-run/verify.ts';
import { durationOf } from '../verify-run/stretches.ts';
import { SEVERITIES, type IncidentFacts, type NightFacts } from './facts.ts';
import { plain } from './plain.ts';

const OUTCOME_ORDER = ['needs-human', 'ready', 'unfinished'];

/** Severity first (unknown last), then what is blocked on a person, then how often the error came. */
function byUrgency(a: IncidentFacts, b: IncidentFacts): number {
  const rank = ({ severity }: IncidentFacts) => (severity ? SEVERITIES.indexOf(severity) : SEVERITIES.length);
  return rank(a) - rank(b) || OUTCOME_ORDER.indexOf(a.outcome) - OUTCOME_ORDER.indexOf(b.outcome) || b.errors - a.errors;
}

const name = (incident: IncidentFacts) => `${plain(incident.id)} (${incident.severity ?? 'severity unknown'})`;

function incidentLines(incident: IncidentFacts): string[] {
  const at = incident.outcome === 'unfinished' ? ` at step ${plain(incident.step)}` : '';
  return [
    `- ${name(incident)}: ${incident.outcome}${at}, ${incident.errors} error line(s)`,
    `  ${plain(incident.title)}`,
    `  PR: ${incident.prUrl ? plain(incident.prUrl) : 'none'}`,
  ];
}

function rejectionLines({ incidents }: NightFacts): string[] {
  return incidents.flatMap((incident) =>
    incident.rejections.map(
      ({ commit, reasons }) => `- ${plain(incident.id)} commit ${plain(commit)}: ${plain(reasons.join('; '))}`,
    ),
  );
}

function crashLines({ restarts, resumes }: NightFacts): string[] {
  return [
    ...restarts.map((time) => `- ${iso(time)} the supervisor restarted the crew`),
    ...resumes.map(({ at, incident, step, message }) => {
      const from = step ? `resumed from ${plain(step)}` : 'step not recorded';
      return `- ${plain(at)} ${plain(incident ?? '')} ${from}: ${plain(message)}`;
    }),
  ];
}

function wrongLines(facts: NightFacts): string[] {
  const stuck = facts.incidents.filter((incident) => incident.outcome !== 'ready');
  return [
    ...stuck.map((incident) => {
      const why = incident.outcome === 'unfinished' ? `not finished, stopped at ${incident.step}` : incident.reasons.join('; ');
      return `- ${plain(incident.id)}: ${plain(why || 'no reason recorded')}`;
    }),
    ...rejectionLines(facts),
    ...crashLines(facts),
    ...facts.serviceTrouble.map((event) => `- ${plain(event.at)} ${plain(event.message)}`),
    ...facts.waits.map((event) => `- ${plain(event.at)} ${plain(event.message)}`),
    ...facts.gaps.map((gap) => `- nothing was logged from ${iso(gap.start)} to ${iso(gap.end)} (${span(durationOf(gap))})`),
    ...facts.problems.map((problem) => `- ${plain(problem)}`),
  ];
}

function needsYouLine(incident: IncidentFacts): string {
  if (incident.outcome === 'ready') return `Review ${plain(incident.prUrl ?? '')} for ${name(incident)}`;
  if (incident.outcome === 'needs-human') {
    const where = incident.prUrl ? `, PR ${plain(incident.prUrl)}` : '';
    return `Decide on ${name(incident)}${where}: ${plain(incident.reasons.join('; ') || incident.title)}`;
  }
  return `Check ${name(incident)}: it did not finish (step ${plain(incident.step)})`;
}

function section(title: string, lines: string[], empty: string): string[] {
  return ['', title, ...(lines.length > 0 ? lines : [empty])];
}

export function renderReport(facts: NightFacts): string {
  const urgent = facts.incidents.toSorted(byUrgency);
  return [
    `Owlwatch morning report, night ${plain(facts.night)}`,
    `Hours watched: ${span(facts.watchedMs)}`,
    `Incidents: ${urgent.length}`,
    ...section('Incidents', urgent.flatMap(incidentLines), 'None.'),
    ...section(`Gate rejections: ${rejectionLines(facts).length}`, rejectionLines(facts), 'None.'),
    ...section(`Crew restarts: ${facts.restarts.length}`, crashLines(facts), 'None recorded.'),
    ...section('What went wrong', wrongLines(facts), 'Nothing I know of.'),
    ...section('Needs you', urgent.map((incident, index) => `${index + 1}. ${needsYouLine(incident)}`), 'Nothing.'),
    '',
  ].join('\n');
}
