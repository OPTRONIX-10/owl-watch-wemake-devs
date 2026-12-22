import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdtempSync, readFileSync, renameSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createLedger, type Ledger } from '../state/ledger.ts';
import { openNight } from '../state/night.ts';
import { loadCursor, readBatch, saveCursor, type Batch, type Cursor } from './cursor.ts';
import { fingerprint, parseErrorLine, topRepoFrame } from './fingerprint.ts';
import { limit, mask, safeValue } from './mask.ts';
import { createRunLog } from './runlog.ts';
import { removeFolder } from '../state/testing.ts';

function tempDir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'owlwatch-log-'));
  t.after(() => removeFolder(dir));
  return dir;
}

const texts = (batch: Batch) => batch.lines.map((line) => line.text);

test('a half-written last line waits for its newline, also inside a character', (t) => {
  const file = join(tempDir(t), 'app.log');
  const bytes = Buffer.from('one\r\nhéllo 🦉\n');
  writeFileSync(file, bytes.subarray(0, 2));
  assert.deepEqual(readBatch(file, undefined), { lines: [], cursor: undefined });
  writeFileSync(file, bytes.subarray(0, bytes.length - 3));
  const first = readBatch(file, undefined);
  assert.deepEqual(texts(first), ['one']);
  appendFileSync(file, bytes.subarray(bytes.length - 3));
  const second = readBatch(file, first.cursor);
  assert.deepEqual(texts(second), ['héllo 🦉']);
  assert.equal(second.cursor!.offset, bytes.length);
});

test('small batches cut only between lines and pass over a line that can never fit', (t) => {
  const file = join(tempDir(t), 'app.log');
  writeFileSync(file, `aé\nbé\n${'x'.repeat(20)}\nc\n`);
  const seen: string[] = [];
  let cursor: Cursor | undefined;
  for (let round = 0; round < 10; round += 1) {
    const batch = readBatch(file, cursor, 6);
    seen.push(...texts(batch));
    cursor = batch.cursor;
  }
  assert.deepEqual(seen.filter((text) => !text.startsWith('x')), ['aé', 'bé', 'c']);
});

test('after rotation the rest of the old file comes first', (t) => {
  const file = join(tempDir(t), 'app.log');
  writeFileSync(file, 'a\n');
  const first = readBatch(file, undefined);
  appendFileSync(file, 'b\nlast without newline');
  renameSync(file, `${file}.1`);
  const gap = readBatch(file, first.cursor);
  assert.deepEqual(texts(gap), ['b', 'last without newline']);
  writeFileSync(file, 'new\n');
  assert.deepEqual(texts(readBatch(file, gap.cursor)), ['new']);
});

test('copy and truncate loses nothing, and truncation starts over', (t) => {
  const file = join(tempDir(t), 'app.log');
  writeFileSync(file, 'a\n');
  const first = readBatch(file, undefined);
  appendFileSync(file, 'b\n');
  copyFileSync(file, `${file}.1`);
  truncateSync(file, 0);
  const rest = readBatch(file, first.cursor);
  assert.deepEqual(texts(rest), ['b']);
  assert.deepEqual(readBatch(file, rest.cursor), { lines: [], cursor: rest.cursor });
  writeFileSync(file, 'fresh content\n');
  const fresh = readBatch(file, rest.cursor);
  assert.deepEqual(texts(fresh), ['fresh content']);
  assert.notEqual(fresh.cursor!.source, rest.cursor!.source);
});

const errorLine = (message: string, stack = '') =>
  JSON.stringify({ time: '2026-01-01T00:00:00Z', level: 'error', type: 'TypeError', message, stack });

function consume(ledger: Ledger, batch: Batch): void {
  for (const line of batch.lines) {
    const event = parseErrorLine(line.text);
    if (event) ledger.record({ fingerprint: fingerprint(event, '/repo'), line, time: event.time });
  }
}

test('a crash before the cursor is saved does not count an event twice', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'app.log');
  const cursorFile = join(dir, 'cursor.json');
  writeFileSync(file, `${errorLine('boom 1')}\nnot json\n${errorLine('boom 2')}\n`);
  consume(createLedger(dir), readBatch(file, loadCursor(cursorFile)));
  assert.equal(loadCursor(cursorFile), undefined);

  const again = readBatch(file, loadCursor(cursorFile));
  consume(createLedger(dir), again);
  saveCursor(cursorFile, again.cursor!);
  const [incident, ...others] = createLedger(dir).list();
  assert.equal(others.length, 0);
  assert.equal(incident!.evidence.count, 2);
  assert.deepEqual(readBatch(file, loadCursor(cursorFile)).lines, []);
});

test('errors group by type, normalised message and top repository frame', () => {
  const stack = [
    'TypeError: x',
    '    at node:internal/process:1:1',
    '    at dep (file:///C:/repo/node_modules/dep/index.js:1:1)',
    '    at quote (file:///C:/repo/services/shipping.ts:10:5)',
  ].join('\n');
  const event = (message: string, line: string) => ({ time: '', type: 'TypeError', message, stack: line });
  assert.equal(topRepoFrame(stack, 'C:\\repo'), 'quote services/shipping.ts');
  assert.equal(topRepoFrame('    at C:\\repo\\a.ts:1:2', 'C:\\repo\\'), '<anonymous> a.ts');
  assert.equal(topRepoFrame('    at C:\\repo\\100%\\a.ts:1:2', 'C:\\repo'), '<anonymous> 100%/a.ts');
  assert.equal(topRepoFrame('    at file:///C:/repo/%E0%A4.ts:1:2', 'C:/repo'), '<anonymous> %E0%A4.ts');
  const a = fingerprint(event('no rate for "mars" after 12 tries', stack), 'C:/repo');
  const b = fingerprint(event('no rate for "moon" after 3 tries', stack.replace(':10:5', ':99:1')), 'C:/repo');
  assert.equal(a.id, b.id);
  assert.equal(a.message, 'no rate for <value> after <n> tries');
  assert.notEqual(a.id, fingerprint(event('another failure', stack), 'C:/repo').id);
  assert.notEqual(a.id, fingerprint({ ...event(a.message, stack), type: 'RangeError' }, 'C:/repo').id);
});

test('only well-formed error lines are events', () => {
  for (const text of ['{half', 'null', '"text"', '{"level":"info","message":"m"}', '{"level":"error"}']) {
    assert.equal(parseErrorLine(text), undefined);
  }
  assert.deepEqual(parseErrorLine('{"level":"error","message":"m"}'), { time: '', type: 'Error', message: 'm', stack: '' });
});

test('secrets, tokens and emails are masked, and long text is cut', () => {
  const secrets = [
    'ghp_abcdefghijklmnop1234',
    'sk-ant-REDACTED',
    'AKIAABCDEFGHIJKLMNOP',
    'eyJhbGciOiJ9.eyJzdWIiOiIx.c2lnbmF0dXJl',
    'Bearer abcdefghijklmnop',
    'postgres://admin:hunter22@db',
    'password=hunter22',
    '"api_key": "hunter22 hunter22"',
    'SONAR_TOKEN=hunter22',
    'someone.else+tag@example.co.uk',
    '-----BEGIN PRIVATE KEY-----\nMIIhunter22',
  ];
  for (const secret of secrets) {
    const masked = mask(`before ${secret}`);
    assert.doesNotMatch(masked, /hunter22|abcdefghij|ABCDEFGHIJ|c2lnbmF0|someone|sk-ant/, secret);
  }
  assert.equal(mask('order 12 failed for region mars'), 'order 12 failed for region mars');
  assert.equal(limit('abcdef', 3), 'abc…[cut 3 chars]');
  assert.deepEqual(safeValue({ token: 'x', list: ['a@b.co', 1, null] }), { token: '[secret]', list: ['[email]', 1, null] });
});

test('masking a huge hostile line is quick', () => {
  const started = performance.now();
  mask('a'.repeat(200_000));
  mask('password'.repeat(20_000));
  assert.ok(performance.now() - started < 3_000);
});

const lines = (file: string) => readFileSync(file, 'utf8').trimEnd().split('\n');

test('the run log appends, masks, and keeps one line per event', (t) => {
  const dir = tempDir(t);
  const log = createRunLog(join(dir, 'runs'), openNight(dir));
  log.write({ agent: 'owlwatch', kind: 'start', message: 'started' });
  log.write({ agent: 'watcher', incident: 'inc-1', message: 'saw\na@b.co', data: { password: 'p' } });
  const [, text] = lines(join(log.dir, 'night-shift.log'));
  assert.match(text!, /^\d{4}-\d\d-\d\dT[\d:.]+Z \| watcher \| inc-1 \| saw \[email\]$/);
  const event = JSON.parse(lines(join(log.dir, 'events.jsonl'))[1]!) as Record<string, unknown>;
  assert.deepEqual([event.incident, event.kind, event.data], ['inc-1', 'event', { password: '[secret]' }]);
});

test('a restart past midnight appends to the night folder, after closing a torn line', (t) => {
  const dir = tempDir(t);
  const seen = new Date().toISOString();
  writeFileSync(join(dir, 'night.json'), JSON.stringify({ date: '2000-01-01', startedAt: seen, lastSeenAt: seen }));
  const first = createRunLog(join(dir, 'runs'), openNight(dir));
  first.write({ agent: 'owlwatch', message: 'one' });
  appendFileSync(join(first.dir, 'events.jsonl'), '{"torn');
  const second = createRunLog(join(dir, 'runs'), openNight(dir));
  second.write({ agent: 'owlwatch', message: 'two' });
  assert.equal(second.dir, join(dir, 'runs', '2000-01-01'));
  const events = lines(join(second.dir, 'events.jsonl'));
  assert.equal(events.length, 3);
  assert.equal(events[1], '{"torn');
  assert.equal((JSON.parse(events[2]!) as { message: string }).message, 'two');
  assert.equal(lines(join(second.dir, 'night-shift.log')).length, 2);
});

test('a killed writer leaves its events in place', (t) => {
  const dir = tempDir(t);
  const url = (path: string) => JSON.stringify(new URL(path, import.meta.url).href);
  const code = `const { createRunLog } = await import(${url('./runlog.ts')});
    const { openNight } = await import(${url('../state/night.ts')});
    createRunLog(${JSON.stringify(join(dir, 'runs'))}, openNight(${JSON.stringify(dir)})).write({ agent: 'a', message: 'before' });
    process.kill(process.pid, 'SIGKILL');`;
  spawnSync(process.execPath, ['--input-type=module', '-e', code]);
  const night = openNight(dir);
  assert.equal(night.resumed, true);
  const log = createRunLog(join(dir, 'runs'), night);
  log.write({ agent: 'a', kind: 'recovery', message: 'after' });
  assert.equal(lines(join(log.dir, 'night-shift.log')).length, 2);
});

test('heartbeats are written until stopped', async (t) => {
  const dir = tempDir(t);
  const log = createRunLog(join(dir, 'runs'), openNight(dir));
  const stop = log.startHeartbeat(10);
  await delay(60);
  stop();
  const count = lines(join(log.dir, 'night-shift.log')).length;
  await delay(30);
  assert.equal(lines(join(log.dir, 'night-shift.log')).length, count);
  assert.ok(count >= 1);
});
