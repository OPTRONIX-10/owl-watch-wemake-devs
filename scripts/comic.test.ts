import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { removeFolder } from '../src/state/testing.ts';
import { checkedDate, comic } from './comic.ts';

function root(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'owlwatch-comic-cli-'));
  t.after(() => removeFolder(dir));
  return dir;
}

test('only a real YYYY-MM-DD date is accepted', async (t) => {
  t.mock.method(console, 'error', () => {});
  for (const bad of ['', '2026-1-1', '2026-02-30', '../2026-01-01', '2026-01-01/..', '2026-01-01\n', '2026-01-01-plug']) {
    assert.equal(checkedDate(bad), undefined, bad);
    assert.equal(await comic([bad], root(t)), 2);
  }
  assert.equal(await comic([], root(t)), 2);
  assert.equal(checkedDate('2026-12-22'), '2026-12-22');
});

test('the comic is written for a night that has a log, and refused for one that has none', async (t) => {
  t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'log', () => {});
  const dir = root(t);
  assert.equal(await comic(['2026-01-01'], dir), 1);
  const runDir = join(dir, 'runs', '2026-01-01');
  mkdirSync(runDir, { recursive: true });
  const event = { time: '2026-01-01T00:00:00.000Z', agent: 'owlwatch', kind: 'start', message: 'started' };
  writeFileSync(join(runDir, 'events.jsonl'), `${JSON.stringify(event)}\n`);
  assert.equal(await comic(['2026-01-01'], dir), 0);
  assert.ok(existsSync(join(runDir, 'morning.html')));
});
