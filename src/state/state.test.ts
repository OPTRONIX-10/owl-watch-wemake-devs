import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { atomicWrite, readJson } from './atomic.ts';
import { createBudget } from './budget.ts';
import { createLedger } from './ledger.ts';
import { acquireLock, LockHeldError } from './lock.ts';
import { openNight, resolveNight } from './night.ts';
import { isSameProcess, systemProbe, type ProcessProbe } from './process.ts';
import { removeFolder } from './testing.ts';

function tempDir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'owlwatch-state-'));
  t.after(() => removeFolder(dir));
  return dir;
}

function failingRename(code: string, failures: number) {
  let calls = 0;
  const rename = (from: string, to: string) => {
    calls += 1;
    if (calls <= failures) throw Object.assign(new Error(code), { code });
    renameSync(from, to);
  };
  return { rename, calls: () => calls };
}

test('atomicWrite retries a busy rename and leaves no temp file', (t) => {
  const dir = tempDir(t);
  for (const code of ['EPERM', 'EBUSY']) {
    const busy = failingRename(code, 2);
    atomicWrite(join(dir, 'a.json'), code, busy.rename);
    assert.equal(busy.calls(), 3);
    assert.equal(readFileSync(join(dir, 'a.json'), 'utf8'), code);
  }
  assert.deepEqual(readdirSync(dir), ['a.json']);
});

test('atomicWrite keeps the old content when the rename never succeeds', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'a.json');
  atomicWrite(file, 'old');
  const other = failingRename('ENOSPC', 99);
  assert.throws(() => atomicWrite(file, 'new', other.rename), /ENOSPC/);
  assert.equal(other.calls(), 1);
  assert.throws(() => atomicWrite(file, 'new', failingRename('EPERM', 99).rename), /EPERM/);
  assert.equal(readFileSync(file, 'utf8'), 'old');
  assert.deepEqual(readdirSync(dir), ['a.json']);
});

test('a temp file left by a crash is not read as state, and a corrupt file is not "no state"', (t) => {
  const dir = tempDir(t);
  writeFileSync(join(dir, 'a.json.1.abcd.tmp'), '{"half');
  assert.equal(readJson(join(dir, 'a.json')), undefined);
  writeFileSync(join(dir, 'a.json'), '{"half');
  assert.throws(() => readJson(join(dir, 'a.json')), SyntaxError);
});

const fingerprint = { id: 'abc123', type: 'TypeError', message: 'boom <n>', frame: 'f a.ts' };
const line = (end: number, source = 'file-1') => ({ text: '{"mail":"a@b.co"}', source, end });
const occurrence = (end: number, source?: string) => ({ fingerprint, line: line(end, source), time: `t${end}` });

test('the ledger counts a line once, also after a restart', (t) => {
  const dir = tempDir(t);
  const first = createLedger(dir).record(occurrence(10));
  assert.deepEqual([first.isNew, first.counted], [true, true]);
  const restarted = createLedger(dir);
  assert.equal(restarted.record(occurrence(10)).counted, false);
  assert.equal(restarted.record(occurrence(20)).counted, true);
  assert.equal(restarted.record(occurrence(10, 'file-2')).counted, true);
  const [incident] = restarted.list();
  assert.equal(incident!.evidence.count, 3);
  assert.equal(incident!.evidence.firstSeen, 't10');
  assert.equal(incident!.evidence.samples[0], '{"mail":"[email]"}');
});

test('the ledger keeps progress and a history with real timestamps', (t) => {
  const ledger = createLedger(tempDir(t));
  assert.deepEqual(ledger.list(), []);
  const { id } = ledger.record(occurrence(1)).incident;
  const before = Date.now();
  ledger.handoff(id, { from: 'watcher', to: 'triage', reason: 'new fingerprint' });
  ledger.update(id, (incident) => {
    Object.assign(incident, { status: 'fixing', step: 'fix', note: 'n', branch: `owlwatch/${id}` });
    incident.commits.push('abc');
    incident.sessions.push('session-1');
    incident.gates.push({ at: 'now', commit: 'abc', passed: false, reasons: ['NONE'] });
  });
  const saved = ledger.read(id)!;
  assert.equal(saved.step, 'fix');
  assert.deepEqual(saved.sessions, ['session-1']);
  assert.ok(Date.parse(saved.history[0]!.at) >= before);
  assert.equal(ledger.unfinished().length, 1);
  ledger.update(id, (incident) => {
    incident.status = 'needs-human';
  });
  assert.equal(ledger.unfinished().length, 0);
  assert.throws(() => ledger.read('../escape'), /Not an incident id/);
  assert.throws(() => ledger.update('inc-none', () => {}), /No incident/);
});

test('the budget survives a restart, charges a key once and is per night', (t) => {
  const dir = tempDir(t);
  const limits = { tirionFixes: 2, thinkingCalls: 1 };
  const budget = createBudget(dir, '2026-01-01', limits);
  assert.equal(budget.take('tirionFixes', 'inc-1'), true);
  assert.equal(budget.take('thinkingCalls'), true);
  const restarted = createBudget(dir, '2026-01-01', limits);
  assert.equal(restarted.take('tirionFixes', 'inc-1'), true);
  assert.equal(restarted.take('tirionFixes', 'inc-2'), true);
  assert.equal(restarted.take('tirionFixes', 'inc-3'), false);
  assert.equal(restarted.take('thinkingCalls'), false);
  assert.equal(restarted.used('tirionFixes'), 2);
  assert.equal(createBudget(dir, '2026-01-02', limits).used('tirionFixes'), 0);
});

test('a night keeps its start date past midnight and across a restart', () => {
  const started = new Date(2026, 0, 1, 23, 0);
  const first = resolveNight(undefined, started);
  assert.deepEqual([first.date, first.resumed], ['2026-01-01', false]);
  const morning = resolveNight(first, new Date(2026, 0, 2, 5, 0));
  assert.deepEqual([morning.date, morning.resumed], ['2026-01-01', true]);
  const evening = resolveNight(morning, new Date(2026, 0, 2, 22, 0));
  assert.deepEqual([evening.date, evening.resumed], ['2026-01-02', false]);
  const neverStopped = { ...first, lastSeenAt: new Date(2026, 0, 2, 19, 0).toISOString() };
  assert.equal(resolveNight(neverStopped, new Date(2026, 0, 2, 19, 5)).date, '2026-01-02');
});

test('openNight saves the night for the next process', (t) => {
  const dir = tempDir(t);
  const first = openNight(dir);
  first.touch();
  const second = openNight(dir);
  assert.deepEqual([second.date, second.resumed], [first.date, true]);
});

const probe = (alive: boolean, startTime: string | undefined): ProcessProbe => ({
  isAlive: () => alive,
  startTime: (pid) => (pid === process.pid ? 'mine' : startTime),
});

function writeOwner(path: string): void {
  writeFileSync(path, JSON.stringify({ pid: process.pid + 1, startTime: 'theirs', token: 'x' }));
}

test('a lock held by a running process is refused', (t) => {
  const path = join(tempDir(t), 'owlwatch.lock');
  writeOwner(path);
  assert.throws(() => acquireLock(path, probe(true, 'theirs')), LockHeldError);
  assert.throws(() => acquireLock(path, probe(true, undefined)), LockHeldError);
});

test('a holder that goes while its start time is being read does not hold the lock', (t) => {
  const path = join(tempDir(t), 'owlwatch.lock');
  writeOwner(path);
  let looks = 0;
  const lock = acquireLock(path, { ...probe(true, undefined), isAlive: () => ++looks === 1 });
  assert.equal(lock.tookOver, true);
});

test('a lock whose process is gone, or whose pid was reused, is taken over', (t) => {
  const dir = tempDir(t);
  const path = join(dir, 'owlwatch.lock');
  for (const gone of [probe(false, undefined), probe(true, 'another process')]) {
    writeOwner(path);
    const lock = acquireLock(path, gone);
    assert.equal(lock.tookOver, true);
    lock.release();
  }
  writeFileSync(path, '');
  acquireLock(path, probe(true, 'theirs')).release();
  assert.deepEqual(readdirSync(dir), []);
});

test('release leaves a lock that is no longer ours', (t) => {
  const path = join(tempDir(t), 'owlwatch.lock');
  const lock = acquireLock(path, probe(true, 'theirs'));
  assert.equal(lock.tookOver, false);
  writeOwner(path);
  lock.release();
  assert.match(readFileSync(path, 'utf8'), /theirs/);
});

test('with the real system, a killed holder is taken over', (t) => {
  const path = join(tempDir(t), 'owlwatch.lock');
  const lockModule = new URL('./lock.ts', import.meta.url).href;
  const code = `const { acquireLock } = await import(${JSON.stringify(lockModule)});
    acquireLock(${JSON.stringify(path)}); process.kill(process.pid, 'SIGKILL');`;
  spawnSync(process.execPath, ['--input-type=module', '-e', code]);
  const holder = JSON.parse(readFileSync(path, 'utf8')) as { pid: number; startTime: string };
  assert.equal(isSameProcess(holder), false);
  const lock = acquireLock(path);
  assert.equal(lock.tookOver, true);
  assert.throws(() => acquireLock(path), LockHeldError);
  lock.release();
});

test('the system probe tells this process apart from a reused pid', () => {
  const startTime = systemProbe.startTime(process.pid)!;
  assert.ok(startTime);
  assert.equal(isSameProcess({ pid: process.pid, startTime }), true);
  assert.equal(isSameProcess({ pid: process.pid, startTime: 'earlier' }), false);
  assert.equal(systemProbe.startTime(-1), undefined);
});
