import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { runFolder, type Line } from './testing.ts';
import { verifyRun } from './verify.ts';
import { removeFolder } from '../state/testing.ts';

const beats = (from: number, to: number): Line[] => {
  const lines: Line[] = [];
  for (let minute = from; minute <= to; minute += 10) lines.push({ minute, kind: 'heartbeat', message: 'heartbeat' });
  return lines;
};
const start = (minute: number, data?: Record<string, unknown>): Line => ({ minute, kind: 'start', message: 'start', data });
const stop = (minute: number): Line => ({ minute, kind: 'stop', message: 'stop' });

function check(t: TestContext, lines: Line[]) {
  const { passed, lines: out } = verifyRun(runFolder(t, lines));
  return { passed, out: out.join('\n') };
}

test('six hours with a supervisor restart is one stretch and passes', (t) => {
  const restart = start(185, { restart: true });
  const { passed, out } = check(t, [start(0), ...beats(10, 180), restart, ...beats(190, 360), stop(361)]);
  assert.equal(passed, true, out);
  assert.match(out, /Longest unattended stretch: 6 h 1 min/);
  assert.match(out, /Restarts and recoveries: 1/);
  assert.match(out, /Files agree: yes/);
});

test('a supervisor line announcing a restart also keeps the stretch', (t) => {
  const announced: Line = { minute: 181, agent: 'supervisor', message: 'restarting the crew' };
  const { passed } = check(t, [start(0), ...beats(10, 180), announced, start(182), ...beats(190, 370)]);
  assert.equal(passed, true);
});

test('giving up on restarts does not turn the next start into a restart', (t) => {
  const gaveUp: Line = { minute: 181, agent: 'supervisor', message: 'exit 1 after 10 restarts: giving up' };
  const { out } = check(t, [start(0), ...beats(10, 180), gaveUp, start(182)]);
  assert.match(out, /Manual starts: 2/);
});

test('a new manual start ends the stretch', (t) => {
  const { passed, out } = check(t, [start(0), ...beats(10, 180), start(185), ...beats(190, 370)]);
  assert.equal(passed, false);
  assert.match(out, /Manual starts: 2/);
  assert.match(out, /NOT met/);
});

test('a gap over 15 minutes is reported and ends the stretch, whatever the launcher logged', (t) => {
  const launcher: Line = { minute: 200, agent: 'launcher', message: 'pawmart died' };
  const { passed, out } = check(t, [start(0), ...beats(10, 180), launcher, ...beats(220, 370)]);
  assert.equal(passed, false);
  assert.match(out, /Gaps over 15 minutes: 1/);
  assert.match(out, /0 h 40 min/);
  assert.match(out, /no stop line/);
});

test('incidents get their outcome and a finished step that runs again is named', (t) => {
  const line = (minute: number, agent: string, message: string, kind = 'event'): Line => ({
    minute,
    agent,
    message,
    kind,
    incident: 'inc-a',
  });
  const { out } = check(t, [
    start(0),
    line(1, 'fixer', 'fix committed as abc'),
    line(2, 'gatekeeper', 'quality gate ERROR for abc'),
    line(3, 'gatekeeper', 'handoff to reporter: ready for review: https://github.com/o/r/pull/1', 'handoff'),
    line(4, 'fixer', 'fix committed as def'),
    line(5, 'gatekeeper', 'quality gate OK for abc'),
  ]);
  assert.match(out, /inc-a: ready \(ready for review: https:\/\/github.com\/o\/r\/pull\/1\)/);
  assert.match(out, /Steps run again after they had finished: 2/);
  assert.match(out, /inc-a fix\n/);
  assert.match(out, /inc-a gate/);
});

test('files that disagree or are torn are said to', (t) => {
  const dir = runFolder(t, [start(0), stop(1)]);
  appendFileSync(join(dir, 'night-shift.log'), '2026-01-01T00:02:00.000Z | owlwatch | - | added by hand\nhalf a li');
  const out = verifyRun(dir).lines.join('\n');
  assert.match(out, /Files agree: NO/);
  assert.match(out, /1 line\(s\) only in night-shift.log/);
  assert.match(out, /Unreadable: 1 line\(s\) of night-shift.log/);
});

test('a missing events file proves no stretch', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'owlwatch-verify-'));
  t.after(() => removeFolder(dir));
  writeFileSync(join(dir, 'night-shift.log'), '');
  const { passed, lines } = verifyRun(dir);
  assert.equal(passed, false);
  assert.ok(lines.includes('Missing: events.jsonl is not there'));
  assert.ok(lines.includes('Files agree: cannot tell, one of them is missing'));
});
