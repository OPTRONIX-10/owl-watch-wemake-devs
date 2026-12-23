/** The story as one self-contained HTML page. Everything that is not this file's own markup is escaped. */
import { nightSky, owl, villain } from './art.ts';
import { githubPr, type ComicFacts } from './facts.ts';
import { ist, istDate, prNumber, type Need, type Panel, type Sketch, type Story } from './story.ts';
import { STYLE } from './style.ts';

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (found) => ENTITIES[found]!);

const CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

/** When the page was drawn, and whether that was the end of the night itself or some later time. */
export type Drawn = { at: number; after: boolean };

const link = (url: string | undefined): string => {
  const safe = githubPr(url);
  return safe ? `<a href="${escapeHtml(safe)}">Pull request ${escapeHtml(prNumber(safe))}</a>` : 'No pull request';
};

const bubble = (captions: Map<string, string>, { key, plain }: Panel) =>
  `<p class="bubble">${escapeHtml(captions.get(key) ?? plain)}</p>`;

const paragraph = (text: string, className = '') => `<p${className && ` class="${className}"`}>${escapeHtml(text)}</p>`;

function panel(className: string, alt: string, body: string): string {
  return `<section class="panel ${className}" aria-label="${escapeHtml(alt)}">${body}</section>`;
}

function masthead({ date, title }: Story, captions: Map<string, string>): string {
  const words = [
    '<h1>OWLWATCH</h1>',
    paragraph(`${date} · Hours watched: ${title.hours}`, 'when'),
    paragraph('While you were asleep...', 'when'),
    paragraph(title.result, 'result'),
  ].join('');
  const own = captions.get(title.key);
  const aside = own && own !== title.plain ? bubble(captions, title) : '';
  return panel('masthead', `Title panel. ${title.result}`, `${nightSky()}<div class="grow">${words}${aside}</div>`);
}

const WIDTHS = ['w7', 'w5', 'w5', 'w7'];

function incidentPanel(sketch: Sketch, index: number, alone: boolean, captions: Map<string, string>): string {
  const { incident } = sketch;
  const stamp = incident.stamp ?? 'NO VERDICT';
  const cheer = index % 2 ? 'proud' : 'alarm';
  const pose = incident.outcome === 'ready' ? cheer : 'asking';
  const body = [
    `<h2>${escapeHtml(sketch.villain)}</h2>`,
    paragraph(sketch.sound, 'sfx boom'),
    `<div class="scene act">${villain(sketch.look, sketch.disguised)}${owl(pose, true)}</div>`,
    bubble(captions, sketch),
    paragraph(sketch.shopper, 'when'),
    paragraph(sketch.did),
    paragraph(sketch.time),
    `<p><span class="stamp ${stamp === 'PASSED' ? 'passed' : ''}">SonarQube: ${stamp}</span></p>`,
    `<p>${link(incident.prUrl)} · ${escapeHtml(incident.id)}</p>`,
  ].join('');
  return panel(alone ? '' : WIDTHS[index % WIDTHS.length]!, `${sketch.villain}. ${sketch.shopper} ${sketch.did}`, body);
}

function incidentPanels({ incidents, more }: Story, captions: Map<string, string>): string {
  const panels = incidents.map((sketch, index) => {
    const alone = index === incidents.length - 1 && index % 2 === 0;
    return incidentPanel(sketch, index, alone, captions);
  });
  if (more > 0) panels.push(panel('', `${more} more incidents`, paragraph(`and ${more} more: see Needs you below.`, 'when')));
  return panels.join('');
}

const list = (lines: string[]) => `<ul>${lines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`;

function krakPanel({ krak }: Story, captions: Map<string, string>): string {
  if (!krak) return '';
  const body = `<p class="sfx">KRAK!</p><div class="scene">${owl('crash')}${bubble(captions, krak)}</div>${list(krak.facts)}`;
  return panel('krak', 'The crew process crashed or was recovered', body);
}

function wrongPanel({ wrong }: Story, captions: Map<string, string>): string {
  const body = `<h2>What went wrong</h2><div class="scene">${owl('sorry')}${bubble(captions, wrong)}</div>${list(wrong.facts)}`;
  return panel('wrong w7', `What went wrong. ${wrong.facts.join(' ')}`, body);
}

/** The night from the first log line to the last: a red block for each alarm, hatching where nothing was logged. */
function strip({ start, end, incidents, gaps }: ComicFacts): string {
  if (start === undefined || end === undefined || end <= start) return '';
  const x = (time: number) => (((time - start) / (end - start)) * 1000).toFixed(1);
  const block = (from: number, to: number, fill: string) =>
    `<rect x="${x(from)}" y="4" width="${Math.max(6, Number(x(to)) - Number(x(from))).toFixed(1)}" height="36" fill="${fill}"/>`;
  const blocks = [
    ...gaps.map((gap) => block(gap.start, gap.end, '#fbf2dc')),
    ...incidents.map((i) => block(i.alarmAt ?? i.firstAt, i.readyAt ?? i.lastAt, '#f4bc1c')),
  ].join('');
  const label = `Timeline from ${ist(start)} to ${ist(end)} with ${incidents.length} alarm blocks; the dark blue is watching`;
  const bar = `<rect width="1000" height="44" fill="#1d2b5c"/>${blocks}`;
  const svg = `<svg class="strip" viewBox="0 0 1000 44" preserveAspectRatio="none" role="img" aria-label="${label}">${bar}</svg>`;
  return `${svg}<p>${ist(start)} to ${ist(end)}. Yellow: an alarm being handled. Blue: watching.</p>`;
}

function quietPanel(facts: ComicFacts, { quiet }: Story, captions: Map<string, string>): string {
  const body = `<h2>The quiet hours</h2>${bubble(captions, quiet)}${strip(facts)}${quiet.facts.map((fact) => paragraph(fact)).join('')}`;
  return panel('w5', `The quiet hours. ${quiet.facts.join(' ')}`, body);
}

const need = ({ text, url }: Need) => `<li>${escapeHtml(text)}${url ? ` ${link(url)}` : ''}</li>`;

function needsPanel({ needs }: Story, captions: Map<string, string>): string {
  const items = needs.items.length > 0 ? `<ol>${needs.items.map(need).join('')}</ol>` : paragraph('Nothing.');
  const body = [
    `<h2>Needs you</h2><div class="scene">${owl('asking')}${bubble(captions, needs)}</div>${items}`,
    paragraph('Owlwatch has added none of them to main.', 'when'),
  ].join('');
  return panel('', `Needs you. ${needs.items.length} items, most urgent first. Owlwatch added none to main.`, body);
}

/** What the run folder alone could not say. */
function unknowns({ ledgerFound, incidents }: ComicFacts): string {
  if (ledgerFound) return '';
  const unsure = [
    ...(incidents.some((i) => !i.severity) ? ['how severe some incidents were'] : []),
    ...(incidents.some((i) => i.errors === 0) ? ['how many error lines some had'] : []),
    ...(incidents.some((i) => i.rejections.length > 0) ? ["SonarQube's detailed reasons"] : []),
  ];
  const what = unsure.length > 0 ? ` Not known: ${unsure.join(', ')}.` : '';
  return ` The ledger had no record for at least one incident, so the run folder is the source.${what}`;
}

function smallPrint(facts: ComicFacts, { at, after }: Drawn): string {
  const when = `${istDate(at)}, ${ist(at)}`;
  const how = after
    ? `Drawn after the run, from the run's own record, on ${when}.`
    : `Drawn when the night ended, on ${when}.`;
  const note =
    'PawMart is a sample app with planted bugs and made-up traffic; the log and incidents are real. ' +
    'Times are shown in India time (IST); the log is in UTC.';
  return `<footer class="small">${escapeHtml(`${note} ${how}${unknowns(facts)}`)}</footer>`;
}

export function renderPage(facts: ComicFacts, story: Story, captions: Map<string, string>, drawn: Drawn): string {
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${CSP}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(`Owlwatch, ${story.date}`)}</title>`,
    `<style>${STYLE}</style>`,
    '</head>',
    '<body>',
    '<main>',
    masthead(story, captions),
    incidentPanels(story, captions),
    krakPanel(story, captions),
    wrongPanel(story, captions),
    quietPanel(facts, story, captions),
    needsPanel(story, captions),
    smallPrint(facts, drawn),
    '</main>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
