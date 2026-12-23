/** The comic's words that code writes: every number, status and link on the page comes from here. */
import { span } from '../../verify-run/verify.ts';
import { durationOf } from '../../verify-run/stretches.ts';
import { plain } from '../plain.ts';
import { byUrgency } from '../text.ts';
import type { ComicFacts, ComicIncident } from './facts.ts';

export const MAX_INCIDENT_PANELS = 4;
const MAX_WRONG = 10;
const MAX_NEEDS = 12;

/** What a caption belongs to. It may repeat only the numbers in `facts` and claim only `statuses`. */
export type Panel = { key: string; facts: string[]; statuses: string[]; plain: string };

export type Sketch = Panel & {
  villain: string;
  shopper: string;
  did: string;
  time: string;
  incident: ComicIncident;
  /** The big word over the drawing. */
  sound: string;
  /** Which villain to draw: one for each different bug. */
  look: number;
  /** The same bug as an earlier panel, so the same villain in a hat and false moustache. */
  disguised: boolean;
};

export type Need = { text: string; url?: string };

export type Story = {
  date: string;
  title: Panel & { hours: string; result: string };
  incidents: Sketch[];
  more: number;
  krak?: Panel;
  wrong: Panel;
  quiet: Panel;
  needs: Panel & { items: Need[] };
};

const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const calendar = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric' });

export const ist = (time: number): string => `${clock.format(time)} IST`;
export const istDate = (time: number): string => calendar.format(time);

const atIst = (at: string): string => (Number.isNaN(Date.parse(at)) ? plain(at) : ist(Date.parse(at)));

export function duration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
  return span(ms);
}

const count = (number: number, one: string, many = `${one}s`) => `${number} ${number === 1 ? one : many}`;

export const prNumber = (url: string): string => `#${url.slice(url.lastIndexOf('/') + 1)}`;

type Kind = { villain: string; sound: string; matches: RegExp; caption: string; shopper: (found: RegExpExecArray) => string };

const KINDS: Kind[] = [
  {
    villain: 'The Stock Snatcher',
    sound: 'SNATCH!',
    matches: /stock for (\S+) fell/,
    caption: 'Hoo took one too many? The owl would like a word.',
    shopper: ([, item]) => `An order for ${item} asked for more than the shop had, and failed with an error.`,
  },
  {
    villain: 'The Postage Phantom',
    sound: 'POOF!',
    matches: /quoteShipping|shipping\./i,
    caption: 'A parcel with no price tag? Something spooky in the post.',
    shopper: () => 'A shopper asking for a shipping price got an error instead of a price.',
  },
  {
    villain: 'The Lost-Order Ghost',
    sound: 'BOO!',
    matches: /describeOrder/,
    caption: 'An order went missing, so the owl went looking.',
    shopper: () => 'A shopper looking up an order got an error instead of the order.',
  },
  {
    villain: 'The Coupon Gremlin',
    sound: 'SNIP!',
    matches: /coupon|discount/i,
    caption: 'Snip, snip, oh dear. The coupon bit back.',
    shopper: () => 'A shopper using a coupon got an error.',
  },
  {
    villain: 'The Cart Muncher',
    sound: 'CHOMP!',
    matches: /cart/i,
    caption: 'Something was nibbling the shopping cart.',
    shopper: () => 'A shopper using the cart got an error.',
  },
];

type Villain = { villain: string; sound: string; shopper: string; caption: string };

function villainOf({ title, frame }: ComicIncident): Villain {
  for (const kind of KINDS) {
    const found = kind.matches.exec(title);
    if (found) return { villain: kind.villain, sound: kind.sound, shopper: kind.shopper(found), caption: kind.caption };
  }
  const where = frame ? ` in ${frame.func}` : '';
  const shopper = `A shopper's request hit an error${where}.`;
  return { villain: 'The Nameless Glitch', sound: 'ZAP!', shopper, caption: 'Hoo goes there? A bug with no name rang the bell.' };
}

function fixWork({ reproduced, fixed }: ComicIncident['did']): string {
  if (fixed) return 'Tirion wrote a test that shows the bug, then made a fix.';
  if (reproduced) return 'Tirion wrote a test that shows the bug. The log shows no fix.';
  return 'The log shows no work committed by Tirion.';
}

function didOf({ did, outcome }: ComicIncident): string {
  const retries = did.retries > 0 ? ` SonarQube sent it back ${count(did.retries, 'time')}.` : '';
  const ends = { ready: ' It is ready for your review.', 'needs-human': ' It needs a person.', unfinished: ' It did not finish.' };
  return `${fixWork(did)}${retries}${ends[outcome]}`;
}

function timeOf({ alarmAt, readyAt }: ComicIncident): string {
  if (alarmAt === undefined) return 'The alarm rang before this log began.';
  if (readyAt === undefined) return `Alarm at ${ist(alarmAt)}. Not ready.`;
  return `Alarm at ${ist(alarmAt)}, ready ${duration(readyAt - alarmAt)} later.`;
}

const STUCK_CAPTIONS = {
  'needs-human': 'This one is too slippery for the night shift. Over to you.',
  unfinished: 'This chase is not over yet.',
};

type Told = Omit<Sketch, 'look' | 'disguised'>;

function sketch(incident: ComicIncident): Told {
  const { villain, sound, shopper, caption } = villainOf(incident);
  const did = didOf(incident);
  const time = timeOf(incident);
  const ready = incident.outcome === 'ready' ? ['ready'] : [];
  const stamped = { PASSED: ['passed'], REJECTED: ['rejected', 'failed'], none: [] }[incident.stamp ?? 'none'];
  return {
    key: incident.id,
    villain,
    sound,
    shopper,
    did,
    time,
    incident,
    facts: [villain, shopper, did, time, ...(incident.prUrl ? [incident.prUrl] : [])],
    statuses: [...ready, ...stamped],
    plain: incident.outcome === 'ready' ? caption : STUCK_CAPTIONS[incident.outcome],
  };
}

/** The same bug found twice is the same villain, the later time in disguise. */
function costumed(told: Told[]): Sketch[] {
  const groups = sameBug(told.map(({ incident }) => incident));
  const originals = told.map((one) => {
    const first = groups.find((group) => group.includes(one.incident))?.[0];
    return told.find(({ incident }) => incident === first) ?? one;
  });
  const bugs = [...new Set(originals)];
  return told.map((one, index) => {
    const original = originals[index]!;
    return { ...one, sound: original.sound, look: bugs.indexOf(original), disguised: original !== one };
  });
}

/** A villain seen twice does not get the same line twice. */
function sketches(incidents: ComicIncident[]): Sketch[] {
  const drawn = costumed(incidents.map(sketch));
  return drawn.map((one, index) => {
    const seen = drawn.slice(0, index).some((earlier) => earlier.villain === one.villain);
    return seen && one.incident.outcome === 'ready' ? { ...one, plain: 'That face again? The owl has seen it before tonight.' } : one;
  });
}

/** Incidents whose errors come from the same function in the same file. */
export function sameBug(incidents: ComicIncident[]): ComicIncident[][] {
  const places = new Map<string, ComicIncident[]>();
  for (const incident of incidents) {
    if (!incident.frame) continue;
    const place = `${incident.frame.func} ${incident.frame.file}`;
    places.set(place, [...(places.get(place) ?? []), incident]);
  }
  return [...places.values()].filter((group) => group.length > 1);
}

const listed = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

function duplicateLine(group: ComicIncident[]): string {
  const { func, file } = group[0]!.frame!;
  const prs = group.flatMap(({ prUrl }) => (prUrl ? [prNumber(prUrl)] : []));
  const overlap =
    prs.length > 1 ? ` Their pull requests (${listed(prs)}) overlap: accept one and close the other.` : ' Check both before accepting either.';
  return `${listed(group.map(({ id }) => id))} point at the same function, ${func} in ${file}. They look like the same bug found twice.${overlap}`;
}

function stuckLines({ incidents }: ComicFacts): string[] {
  return incidents
    .filter(({ outcome }) => outcome !== 'ready')
    .map(({ id, outcome, reasons }) =>
      outcome === 'unfinished' ? `${id} was not finished.` : `${id} needs a person: ${reasons.join('; ') || 'no reason recorded'}`,
    );
}

function crashLines({ restarts, resumes }: ComicFacts): string[] {
  return [
    ...restarts.map((time) => `${ist(time)}: the supervisor restarted the crew.`),
    ...resumes.map(({ at, incident, step, message }) => {
      const what = step ? `${plain(incident ?? '')} resumed from step ${plain(step)}. ` : '';
      return `${atIst(at)}: ${what}${plain(message, 160)}`;
    }),
  ];
}

function wrongLines(facts: ComicFacts): string[] {
  const said = ({ at, message }: { at: string; message: string }) => `${atIst(at)}: ${plain(message, 160)}`;
  return [
    ...sameBug(facts.incidents).map(duplicateLine),
    ...stuckLines(facts),
    ...facts.incidents.flatMap(({ id, rejections }) =>
      rejections.map(({ reasons }) => `SonarQube rejected ${id}: ${plain(reasons.join('; '), 160)}`),
    ),
    ...crashLines(facts),
    ...facts.serviceTrouble.map(said),
    ...facts.waits.map(said),
    ...facts.gaps.map((gap) => `Nothing was logged from ${ist(gap.start)} to ${ist(gap.end)} (${span(durationOf(gap))}).`),
    ...facts.problems.map((problem) => `${plain(problem)}.`),
    ...(facts.stoppedCleanly ? [] : ['The log does not end with a clean stop.']),
  ];
}

function capped(lines: string[], max: number): string[] {
  if (lines.length <= max) return lines;
  return [...lines.slice(0, max), `and ${lines.length - max} more: see night-shift.log.`];
}

function wrongPanel(facts: ComicFacts): Panel {
  const lines = wrongLines(facts);
  return {
    key: 'wrong',
    facts: lines.length > 0 ? capped(lines, MAX_WRONG) : ['Nothing I know of.'],
    statuses: facts.incidents.some(({ rejections }) => rejections.length > 0) ? ['failed', 'rejected'] : [],
    plain: lines.length > 0 ? 'The owl owns up. Please read this part.' : 'Nothing I know of. The owl still checks twice.',
  };
}

function krakPanel(facts: ComicFacts): Panel | undefined {
  const lines = crashLines(facts);
  if (lines.length === 0) return undefined;
  return { key: 'krak', facts: capped(lines, 4), statuses: ['crashed'], plain: 'The night shift took a tumble and had to get up again.' };
}

/** The time spent between an alarm and the end of its work, counting overlaps once. */
export function busyMs(incidents: ComicIncident[]): number {
  const spans = incidents.map((i) => [i.alarmAt ?? i.firstAt, i.readyAt ?? i.lastAt] as const).sort((a, b) => a[0] - b[0]);
  let total = 0;
  let until = 0;
  for (const [start, end] of spans) {
    total += Math.max(0, end - Math.max(start, until));
    until = Math.max(until, end);
  }
  return total;
}

function quietPanel(facts: ComicFacts): Panel {
  const busy = busyMs(facts.incidents);
  const alarms = facts.incidents.map((i) => `${ist(i.alarmAt ?? i.firstAt)}: ${i.id}`);
  return {
    key: 'quiet',
    facts: [
      `Handling alarms: ${duration(busy)}. Only watching: ${duration(Math.max(0, facts.watchedMs - busy))}.`,
      alarms.length > 0 ? `Alarms at ${listed(alarms.map((alarm) => alarm.split(':').slice(0, 2).join(':')))}.` : 'No alarms were logged.',
    ],
    statuses: [],
    plain: 'Most of the night was just watching. Watching is not fixing.',
  };
}

function needOf(incident: ComicIncident, twins: ComicIncident[] | undefined): Need {
  const { id, outcome, severity, prUrl, reasons } = incident;
  const name = `${id} (${severity ?? 'severity unknown'}, ${villainOf(incident).villain})`;
  const others = twins?.filter((other) => other !== incident).map((other) => other.id);
  const twin = others ? ` Looks like the same bug as ${listed(others)}.` : '';
  const url = prUrl ? { url: prUrl } : {};
  if (outcome === 'ready') return { text: `Review ${name}.${twin}`, ...url };
  if (outcome === 'needs-human') return { text: `Decide on ${name}: ${reasons.join('; ') || 'no reason recorded'}.${twin}`, ...url };
  return { text: `Check ${name}: it did not finish.${twin}`, ...url };
}

function needsPanel({ incidents }: ComicFacts): Story['needs'] {
  const groups = sameBug(incidents);
  const items = incidents.toSorted(byUrgency).map((incident) => needOf(incident, groups.find((group) => group.includes(incident))));
  const shown = items.slice(0, MAX_NEEDS);
  if (items.length > MAX_NEEDS) shown.push({ text: `and ${items.length - MAX_NEEDS} more: see morning.txt.` });
  return {
    key: 'needs',
    items: shown,
    facts: [...shown.map((item) => item.text), 'Owlwatch has added none of them to main.'],
    statuses: [],
    plain: shown.length > 0 ? 'Your turn. The owl only knocks, you open the door.' : 'Nothing is waiting for you.',
  };
}

function resultOf({ incidents }: ComicFacts): string {
  if (incidents.length === 0) return 'The log shows no alarms.';
  const of = (outcome: ComicIncident['outcome']) => incidents.filter((incident) => incident.outcome === outcome).length;
  const parts = [
    `${count(of('ready'), 'fix', 'fixes')} ready for your review`,
    ...(of('needs-human') > 0 ? [`${of('needs-human')} waiting for your decision`] : []),
    ...(of('unfinished') > 0 ? [`${of('unfinished')} not finished`] : []),
  ];
  const twins = sameBug(incidents).reduce((total, group) => total + group.length, 0);
  const same = twins > 0 ? ` (${twins} look like repeats of one bug)` : '';
  return `${count(incidents.length, 'alarm')}, ${listed(parts)}${same}, and Owlwatch added nothing to main.`;
}

export function tellStory(facts: ComicFacts): Story {
  const date = facts.start === undefined ? plain(facts.night) : istDate(facts.start);
  const hours = span(facts.watchedMs);
  const result = resultOf(facts);
  const byAlarm = facts.incidents.toSorted((a, b) => (a.alarmAt ?? a.firstAt) - (b.alarmAt ?? b.firstAt));
  const krak = krakPanel(facts);
  return {
    date,
    title: {
      key: 'title',
      hours,
      result,
      facts: [date, `Hours watched: ${hours}`, result],
      statuses: [],
      plain: 'While you were asleep...',
    },
    incidents: sketches(byAlarm.slice(0, MAX_INCIDENT_PANELS)),
    more: Math.max(0, byAlarm.length - MAX_INCIDENT_PANELS),
    ...(krak && { krak }),
    wrong: wrongPanel(facts),
    quiet: quietPanel(facts),
    needs: needsPanel(facts),
  };
}

export function panelsOf({ title, incidents, krak, wrong, quiet, needs }: Story): Panel[] {
  return [title, ...incidents, ...(krak ? [krak] : []), wrong, quiet, needs];
}
