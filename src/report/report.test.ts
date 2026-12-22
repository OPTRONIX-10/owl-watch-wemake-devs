import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createLedger, type Incident } from '../state/ledger.ts';
import { writeJson } from '../state/atomic.ts';
import { runFolder, T0, type Line } from '../verify-run/testing.ts';
import { writeReport } from './write.ts';
import { removeFolder } from '../state/testing.ts';

const at = (minute: number) => new Date(T0 + minute * 60_000).toISOString();

function dataDir(t: TestContext, incidents: Partial<Incident>[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'owlwatch-report-'));
  t.after(() => removeFolder(dir));
  for (const incident of incidents) {
    const whole = {
      title: 'TypeError: x',
      status: 'ready',
      step: 'record',
      evidence: { count: 2 },
      gates: [],
      updatedAt: at(5),
      ...incident,
    };
    writeJson(join(dir, 'incidents', `${whole.id}.json`), whole);
  }
  assert.equal(createLedger(dir).list().length, incidents.length);
  return dir;
}

function report(t: TestContext, lines: Line[], incidents: Partial<Incident>[]): string {
  return readFileSync(writeReport(runFolder(t, lines, '2026-01-01-plug'), dataDir(t, incidents)), 'utf8');
}

test('the report counts from the files and puts the most urgent first', (t) => {
  const pr = (number: number) => ({ number, url: `https://github.com/o/r/pull/${number}` });
  const text = report(
    t,
    [
      { minute: 0, kind: 'start', message: 'start' },
      { minute: 10, kind: 'start', message: 'start', data: { restart: true } },
      { minute: 11, kind: 'recovery', incident: 'inc-b', message: 'resuming', data: { step: 'gate' } },
      { minute: 12, agent: 'launcher', message: 'traffic died', data: { trouble: true } },
      { minute: 20, kind: 'stop', message: 'stop' },
    ],
    [
      { id: 'inc-a', note: '{"severity":"low"}', pr: pr(1) },
      {
        id: 'inc-b',
        status: 'needs-human',
        note: '{"severity":"critical"}',
        reasons: ['quality gate is ERROR password=hunter22 \u001b[31m'],
        gates: [{ at: at(5), commit: 'abc', passed: false, reasons: ['coverage is 10'] }],
      },
      { id: 'inc-old', updatedAt: at(-600) },
    ],
  );
  assert.match(text, /night 2026-01-01-plug\nHours watched: 0 h 20 min\nIncidents: 2\n/);
  assert.match(text, /Gate rejections: 1\n- inc-b commit abc: coverage is 10/);
  assert.match(text, /inc-b resumed from gate/);
  assert.match(text, /What went wrong\n- inc-b:[\s\S]*traffic died/);
  assert.match(text, /Needs you\n1\. Decide on inc-b \(critical\)[^\n]*\n2\. Review https:\/\/github.com\/o\/r\/pull\/1/);
  assert.match(text, /PR: https:\/\/github.com\/o\/r\/pull\/1/);
  assert.doesNotMatch(text, /hunter22|\u001b|inc-old/);
});

test('a quiet night still has a What went wrong part', (t) => {
  const text = report(t, [{ minute: 0, kind: 'start', message: 'start' }], []);
  assert.match(text, /What went wrong\nNothing I know of\./);
  assert.match(text, /Needs you\nNothing\./);
});
