/** The verdict on a run folder, from night-shift.log and events.jsonl alone. */
import { plain } from '../report/plain.ts';
import { readRun, type LogEvent, type ParsedFile, type RunFiles } from './events.ts';
import { loggedIncidents } from './incidents.ts';
import { durationOf, REQUIRED_MS, timeline, type Timeline } from './stretches.ts';

export type Verdict = { passed: boolean; lines: string[] };

export const iso = (time: number): string => new Date(time).toISOString();

export function span(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

const keyOf = ({ at, agent, incident, message }: LogEvent) => `${at} | ${agent} | ${incident ?? '-'} | ${message}`;

/** Lines of one file that the other does not have, counting repeats. */
function onlyIn(events: LogEvent[], others: LogEvent[]): string[] {
  const left = new Map<string, number>();
  for (const event of others) left.set(keyOf(event), (left.get(keyOf(event)) ?? 0) + 1);
  return events.map(keyOf).filter((key) => {
    const count = left.get(key) ?? 0;
    left.set(key, count - 1);
    return count <= 0;
  });
}

function agreement({ json, text }: RunFiles): string[] {
  if (!json || !text) return ['Files agree: cannot tell, one of them is missing'];
  const lines: string[] = [];
  const sides: [string, string[]][] = [
    ['events.jsonl', onlyIn(json.events, text.events)],
    ['night-shift.log', onlyIn(text.events, json.events)],
  ];
  for (const [name, extra] of sides) {
    if (extra.length === 0) continue;
    lines.push(`  ${extra.length} line(s) only in ${name}, first: ${plain(extra[0]!)}`);
  }
  if (json.unreadable + text.unreadable === 0 && lines.length === 0) return ['Files agree: yes'];
  return ['Files agree: NO', ...lines];
}

function fileProblems(name: string, file: ParsedFile | undefined): string[] {
  if (!file) return [`Missing: ${name} is not there`];
  if (file.events.length === 0) return [`Missing: ${name} holds no events`];
  return file.unreadable > 0 ? [`Unreadable: ${file.unreadable} line(s) of ${name}`] : [];
}

function missing(files: RunFiles, times: Timeline, events: LogEvent[]): string[] {
  const lines = [...fileProblems('events.jsonl', files.json), ...fileProblems('night-shift.log', files.text)];
  if (events.length > 0 && times.manualStarts.length === 0) lines.push('Missing: no start line was recorded');
  if (events.length > 0 && !events.some((event) => event.kind === 'stop')) lines.push('Missing: no stop line was recorded');
  if (times.outOfOrder > 0) lines.push(`Suspicious: ${times.outOfOrder} line(s) are earlier than the line before`);
  return lines;
}

function section(title: string, items: string[]): string[] {
  return items.length === 0 ? [`${title}: none`] : [`${title}: ${items.length}`, ...items.map((item) => `  ${item}`)];
}

export function verifyRun(dir: string): Verdict {
  const files = readRun(dir);
  const events = files.json?.events ?? [];
  const times = timeline(events);
  const { incidents, repeats } = loggedIncidents(events);
  const longestMs = times.longest ? durationOf(times.longest) : 0;
  const passed = longestMs >= REQUIRED_MS;
  const stretch = times.longest
    ? `${span(longestMs)}, from ${iso(times.longest.start)} to ${iso(times.longest.end)}`
    : 'none can be shown without events.jsonl';
  const gaps = times.gaps.map(
    (gap) => `${iso(gap.start)} to ${iso(gap.end)} (${span(durationOf(gap))})${gap.endedByManualStart ? ', ended by a manual start' : ''}`,
  );
  const restarts = [
    ...times.restarts.map((time) => `${iso(time)} restarted by the supervisor`),
    ...events.filter((event) => event.kind === 'recovery').map((event) => `${event.at} recovery: ${plain(event.message)}`),
  ];
  const lines = [
    `Longest unattended stretch: ${stretch}`,
    `Required: ${span(REQUIRED_MS)}, ${passed ? 'met' : 'NOT met'}`,
    ...section('Gaps over 15 minutes', gaps),
    ...section('Manual starts', times.manualStarts.map(iso)),
    ...section('Restarts and recoveries', restarts),
    ...section('Steps run again after they had finished', repeats.map((r) => `${iso(r.at)} ${plain(r.incident)} ${plain(r.step)}`)),
    ...section('Incidents', incidents.map((i) => `${plain(i.id)}: ${i.outcome}${i.detail && ` (${plain(i.detail)})`}`)),
    ...agreement(files),
    ...missing(files, times, events),
    'Steps are judged by the lines they log when done: a repeat that logs nothing cannot be seen.',
  ];
  return { passed, lines };
}
