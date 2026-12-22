import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { systemClock } from '../adapters/clock.ts';
import { assembleCrew } from './assemble.ts';
import { runNight } from './queue.ts';
import { logError, setUp } from './testing.ts';
import { crewConfig } from './config.ts';
import { removeFolder } from '../state/testing.ts';

async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!done()) {
    assert.ok(Date.now() < deadline, 'never happened');
    await delay(5);
  }
}

test('the watcher keeps watching while a fix runs, and incidents run one at a time', async (t) => {
  const { crew } = await setUp(t);
  crew.clock = systemClock;
  const started: string[] = [];
  const finish: (() => void)[] = [];
  const stop = new AbortController();
  const work = (_: unknown, id: string) => {
    started.push(id);
    crew.ledger.update(id, (incident) => void (incident.attempts = 1));
    return new Promise<void>((resolve) => finish.push(resolve));
  };
  const running = runNight(crew, { signal: stop.signal, pollMs: 5, work });
  await until(() => started.length === 1);
  logError(crew.config, 'a different failure');
  await until(() => crew.ledger.list().length === 2);
  assert.equal(started.length, 1);
  finish[0]!();
  await until(() => started.length === 2);
  stop.abort();
  finish[1]!();
  await running;
});

test('worktrees must lie outside the checkout', () => {
  assert.throws(() => crewConfig('/repo', {}), /OWLWATCH_WORKTREES/);
  assert.throws(() => crewConfig('/repo', { OWLWATCH_WORKTREES: '/repo/trees' }), /outside/);
  assert.ok(crewConfig('/repo', { OWLWATCH_WORKTREES: '/elsewhere' }).worktreesDir);
});

test('a real night needs the Tirion program and the SonarQube token by name', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'owlwatch-assemble-'));
  t.after(() => removeFolder(root));
  writeFileSync(join(root, 'sonar-project.properties'), 'sonar.projectKey=key\n');
  const env = { TIRION_BIN: 'tirion', SONAR_TOKEN: 't', OWLWATCH_WORKTREES: join(root, '..', 'elsewhere') };
  assert.throws(() => assembleCrew(root, { ...env, TIRION_BIN: '' }), /TIRION_BIN/);
  assert.throws(() => assembleCrew(root, { ...env, SONAR_TOKEN: '' }), /SONAR_TOKEN/);
  assert.equal(assembleCrew(root, env).config.repoRoot, root);
});

test('nothing in src can merge a pull request', () => {
  const src = fileURLToPath(new URL('..', import.meta.url));
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts'));
  assert.ok(files.length > 20);
  const scanned = files.filter((file) => !file.endsWith('watch.test.ts'));
  const offenders = scanned.filter((file) => /merge(?!Env)|--auto\b/i.test(readFileSync(join(src, file), 'utf8')));
  assert.deepEqual(offenders, []);
});
