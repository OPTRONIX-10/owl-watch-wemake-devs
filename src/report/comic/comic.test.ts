import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { TirionRunner } from '../../adapters/tirion.ts';
import { writeJson } from '../../state/atomic.ts';
import { removeFolder } from '../../state/testing.ts';
import { runFolder, T0, type Line } from '../../verify-run/testing.ts';
import { choose, tirionCaptioner, type Captioner } from './captions.ts';
import { writeComic } from './write.ts';

const PR = (number: number) => `https://github.com/o/r/pull/${number}`;

function folder(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'owlwatch-comic-test-'));
  t.after(() => removeFolder(dir));
  return dir;
}

/** The log lines of one incident that went all the way to ready. */
function readyIncident(minute: number, id: string, title: string, pr: number): Line[] {
  const line = (offset: number, agent: string, message: string, kind = 'event') => ({
    minute: minute + offset,
    agent,
    incident: id,
    message,
    kind,
  });
  return [
    line(0, 'watcher', `new incident: ${title}`),
    line(1, 'fixer', 'reproduce committed as aaa'),
    line(2, 'fixer', 'fix committed as bbb'),
    line(3, 'gatekeeper', `pushed bbb to ${PR(pr)}`),
    line(4, 'gatekeeper', 'quality gate OK for bbb'),
    line(5, 'gatekeeper', `handoff to reporter: ready for review: ${PR(pr)}`, 'handoff'),
  ];
}

const STOCK = (item: string) => `Error: stock for ${item} fell to -<n> (reserveStock services/pawmart/orders.ts)`;

function night(...incidents: Line[][]): Line[] {
  return [
    { minute: 0, kind: 'start', message: 'started as process 1' },
    ...incidents.flat(),
    { minute: 12, kind: 'heartbeat', message: 'heartbeat' },
    { minute: 24, kind: 'stop', message: 'stopped cleanly: the work is done' },
  ];
}

async function draw(t: TestContext, lines: Line[], captioner?: Captioner, dataDir = folder(t)): Promise<string> {
  const runDir = runFolder(t, lines, '2026-01-01');
  return readFileSync(await writeComic({ runDir, dataDir, after: true, captioner }), 'utf8');
}

const two = () => night(readyIncident(1, 'inc-a', STOCK('cat-wand'), 2), readyIncident(7, 'inc-b', STOCK('dog-bed'), 4));

test('a comic drawn without the ledger tells the night from the run folder', async (t) => {
  const html = await draw(t, two(), undefined, join(folder(t), 'no-such-data'));
  assert.match(html, /OWLWATCH/);
  assert.match(html, /While you were asleep/);
  assert.match(html, /2 alarms, 2 fixes ready for your review/);
  assert.match(html, /SonarQube: PASSED/);
  assert.match(html, /ready 5 min 0 s later/);
  assert.match(html, /05:31 IST/);
  assert.match(html, new RegExp(`href="${PR(2)}"`));
  assert.match(html, /severity unknown/);
  assert.match(html, /Not known: how severe/);
  assert.match(html, /Drawn after the run, from the run&#39;s own record, on /);
  assert.match(html, /Owlwatch has added none of them to main/);
  assert.doesNotMatch(html, /KRAK/);
});

test('the same function in two incidents is called the same bug found twice', async (t) => {
  const html = await draw(t, two());
  assert.match(html, /They look like the same bug found twice\. Their pull requests \(#2 and #4\) overlap: accept one and close the other\./);
  const other = 'TypeError: x (describeOrder services/pawmart/orders.ts)';
  const apart = await draw(t, night(readyIncident(1, 'inc-a', STOCK('cat-wand'), 2), readyIncident(7, 'inc-b', other, 4)));
  assert.doesNotMatch(apart, /same bug/);
});

const drawings = (html: string) => [...html.matchAll(/<svg class="villain"[\s\S]*?<\/svg>/g)].map((found) => found[0]);
const sounds = (html: string) => [...html.matchAll(/<p class="sfx boom">([^<]*)<\/p>/g)].map((found) => found[1]);

test('the same bug found twice is the same villain, the second time in disguise', async (t) => {
  const [first, second] = drawings(await draw(t, two()));
  assert.doesNotMatch(first!, /class="disguise"|moustache/);
  assert.match(second!, /class="disguise"/);
  assert.match(second!, /in a hat and a false moustache/);
  const bare = (svg: string) => svg.replace(/<g class="disguise">.*?<\/g>/, '').replace(/aria-label="[^"]*"/, '');
  assert.equal(bare(second!), bare(first!));
});

test('different bugs are different villains, and each has its own sound word', async (t) => {
  const titles = [STOCK('cat-wand'), 'TypeError: x (quoteShipping services/pawmart/shipping.ts)', 'TypeError: x (describeOrder services/pawmart/orders.ts)', 'Error: x (other services/a.ts)'];
  const html = await draw(t, night(...titles.map((title, n) => readyIncident(n + 1, `inc-${n}`, title, n + 1))));
  assert.deepEqual(sounds(html), ['SNATCH!', 'POOF!', 'BOO!', 'ZAP!']);
  assert.equal(new Set(drawings(html)).size, 4);
  assert.doesNotMatch(html, /class="disguise"/);
});

test('What went wrong is always there', async (t) => {
  const html = await draw(t, night());
  assert.match(html, /What went wrong<\/h2>[\s\S]*<li>Nothing I know of\.<\/li>/);
  assert.match(html, /The log shows no alarms/);
});

test('rejections, a spent budget and only four incident panels', async (t) => {
  const extra = [1, 2, 3, 4, 5].map((n) => readyIncident(n, `inc-${n}`, `Error: x (f${n} services/a.ts)`, n));
  const bad: Line[] = [
    { minute: 8, agent: 'gatekeeper', incident: 'inc-z', message: 'quality gate ERROR for ccc' },
    { minute: 9, agent: 'fixer', incident: 'inc-z', kind: 'handoff', message: 'handoff to human: the nightly budget is spent' },
  ];
  const html = await draw(t, night(...extra, bad));
  assert.match(html, /and 2 more/);
  assert.match(html, /SonarQube rejected inc-z/);
  assert.match(html, /inc-z needs a person: the nightly budget is spent/);
});

test('KRAK only when the process crashed or was recovered', async (t) => {
  const crashed: Line[] = [
    { minute: 1, kind: 'start', message: 'restarted by the supervisor as process 2', data: { restart: true } },
    { minute: 2, kind: 'recovery', incident: 'inc-a', message: 'resuming', data: { step: 'gate' } },
  ];
  const html = await draw(t, night(crashed));
  assert.match(html, /KRAK!/);
  assert.match(html, /inc-a resumed from step gate/);
  assert.doesNotMatch(await draw(t, two()), /KRAK/);
});

test('text from logs is escaped and only GitHub pull requests are linked', async (t) => {
  const attack = 'Error: <script>alert(1)</script> "><img src=x onerror=alert(2)> stock for <b> fell (f a.ts)';
  const lines = night(readyIncident(1, 'inc-a', attack, 2), [
    { minute: 9, agent: 'gatekeeper', incident: 'inc-b', message: 'pushed aaa to https://evil.example/pull/1' },
    { minute: 9, agent: 'fixer', incident: 'inc-b', kind: 'handoff', message: 'handoff to human: " onmouseover="x<script>' },
    { minute: 10, agent: 'launcher', message: '</style><script src=https://evil.example/x.js>', data: { trouble: true } },
  ]);
  const html = await draw(t, lines);
  assert.doesNotMatch(html, /<script|<img|<b>|" onmouseover="/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /&quot; onmouseover=&quot;/);
  const targets = [...html.matchAll(/\b(?:href|src)="([^"]*)"/g)].map((found) => found[1]);
  assert.ok(targets.length > 0 && targets.every((target) => target === PR(2)));
  assert.doesNotMatch(html, /@import|url\(|<link|<iframe|<object/);
  assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
});

test('a caption with an invented number, status or link is replaced', () => {
  const panel = { key: 'k', facts: ['Alarm, ready 5 min later', PR(2)], statuses: ['ready'], plain: 'plain' };
  for (const invented of [
    'Caught 9 bugs tonight!',
    'Seven alarms, zero sleep.',
    'SonarQube passed it!',
    'No need to look, it is merging itself.',
    'Bug fixed. All good!',
    'This is not ready.',
    'See evil.example.com for more',
    `Look: ${PR(3)}`,
    'x'.repeat(200),
  ]) {
    assert.equal(choose(invented, panel), 'plain', invented);
  }
  assert.equal(choose(5, panel), 'plain');
  assert.equal(choose('Ready in 5 minutes, said the owl.', panel), 'Ready in 5 minutes, said the owl.');
});

function runner(text: string, status: 'completed' | 'failed' = 'completed'): TirionRunner & { calls: number } {
  return {
    calls: 0,
    async run() {
      this.calls += 1;
      return { status, text, detail: 'stand-in' };
    },
  };
}

test('one Tirion call writes the captions, and a failed one leaves the plain ones', async (t) => {
  const captions = { title: 'Hoot, what a night.', 'inc-a': 'Twelve bugs!' };
  const good = runner(JSON.stringify({ content: JSON.stringify(captions), toolCalls: [] }));
  const html = await draw(t, two(), tirionCaptioner({ runner: good, cwd: folder(t), timeoutMs: 1000 }));
  assert.equal(good.calls, 1);
  assert.match(html, /Hoot, what a night\./);
  assert.doesNotMatch(html, /Twelve bugs/);
  for (const bad of [runner('', 'failed'), runner('not json')]) {
    const plainHtml = await draw(t, two(), tirionCaptioner({ runner: bad, cwd: folder(t), timeoutMs: 1000 }));
    assert.equal(bad.calls, 1);
    assert.match(plainHtml, /Hoo took one too many/);
    assert.match(plainHtml, /That face again/);
  }
});

test('severity comes from the ledger and only morning.html is written', async (t) => {
  const dataDir = folder(t);
  mkdirSync(join(dataDir, 'incidents'));
  writeJson(join(dataDir, 'incidents', 'inc-a.json'), {
    id: 'inc-a', title: 'x', status: 'ready', step: 'record', note: '{"severity":"critical"}',
    evidence: { count: 3 }, gates: [], updatedAt: new Date(T0).toISOString(),
  });
  const runDir = runFolder(t, night(readyIncident(1, 'inc-a', STOCK('cat-wand'), 2)), '2026-01-01');
  writeFileSync(join(runDir, 'morning.txt'), 'kept\n');
  const files = ['events.jsonl', 'night-shift.log', 'morning.txt'];
  const before = files.map((name) => readFileSync(join(runDir, name), 'utf8'));
  const html = readFileSync(await writeComic({ runDir, dataDir, after: false }), 'utf8');
  assert.match(html, /inc-a \(critical/);
  assert.match(html, /night-watch owl sitting on the shop roof/);
  assert.match(html, /Drawn when the night ended/);
  assert.deepEqual(files.map((name) => readFileSync(join(runDir, name), 'utf8')), before);
  assert.deepEqual(readdirSync(runDir).sort(), [...files, 'morning.html'].sort());
  assert.ok(existsSync(join(runDir, 'morning.html')));
});

test('without events.jsonl the text log still tells the story, and says what is missing', async (t) => {
  const runDir = folder(t);
  const text = two().map((l) => `${new Date(T0 + l.minute * 60_000).toISOString()} | ${l.agent ?? 'owlwatch'} | ${l.incident ?? '-'} | ${l.message}\n`);
  writeFileSync(join(runDir, 'night-shift.log'), text.join(''));
  const html = readFileSync(await writeComic({ runDir, dataDir: folder(t), after: true }), 'utf8');
  assert.match(html, /2 alarms, 2 fixes ready/);
  assert.match(html, /events\.jsonl is missing/);
});
