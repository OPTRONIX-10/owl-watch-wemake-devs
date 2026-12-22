import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { fakeClock } from '../adapters/clock.ts';
import { systemProbe } from '../state/process.ts';
import { createWorld, KILL_AT, worldPaths } from './standin-world.ts';
import { supervise } from './supervisor.ts';

const HOST_ROOT = 'OWLWATCH_SUPERVISOR_HOST_ROOT';

function scriptIn(t: TestContext, body: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'owlwatch-supervise-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const file = join(dir, 'child.mjs');
  writeFileSync(file, body);
  return file;
}

async function run(t: TestContext, body: string, stop = new AbortController()) {
  const notes: string[] = [];
  const clock = fakeClock();
  let starts = 0;
  const onStart = () => void (starts += 1);
  const entry = scriptIn(t, body);
  const code = await supervise({ entry, args: [], note: (line) => notes.push(line), stop: stop.signal, clock, onStart });
  return { code, notes, clock, starts };
}

/** A supervisor of a crew that hangs in its fix, to be killed from outside. */
async function host(root: string): Promise<void> {
  const entry = fileURLToPath(new URL('./standin-crew.ts', import.meta.url));
  const onStart = (pid: number) => writeFileSync(join(root, 'crew.pid'), String(pid));
  const env = { ...process.env, [KILL_AT]: 'verify:during' };
  await supervise({ entry, args: [root], env, note: () => {}, stop: new AbortController().signal, onStart });
}

async function until(done: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (!done()) {
    assert.ok(Date.now() < deadline, what);
    await delay(50);
  }
}

async function killedSupervisor(t: TestContext): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'owlwatch-host-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  await createWorld(root);
  const env: NodeJS.ProcessEnv = { ...process.env, [HOST_ROOT]: root };
  delete env.NODE_TEST_CONTEXT;
  const supervisor = spawn(process.execPath, [fileURLToPath(import.meta.url)], { env, stdio: 'ignore' });
  t.after(() => supervisor.kill('SIGKILL'));
  await until(() => existsSync(worldPaths(root).reached), 'the crew never got there');
  const pid = Number(readFileSync(join(root, 'crew.pid'), 'utf8'));
  supervisor.kill('SIGKILL');
  await until(() => !systemProbe.isAlive(pid), 'the crew outlived its supervisor');
}

const hostRoot = process.env[HOST_ROOT];
if (hostRoot) {
  await host(hostRoot);
} else {
  describe('the supervisor', { concurrency: true }, () => {
    test('restarts a crashing crew with growing delays, 10 times, and logs each', async (t) => {
      const { code, notes, clock, starts } = await run(t, 'process.exit(1);');
      assert.equal(code, 1);
      assert.equal(starts, 11);
      assert.equal(notes.filter((line) => line.includes('restart ')).length, 10);
      assert.deepEqual(clock.slept.slice(0, 3), [1_000, 2_000, 4_000]);
      assert.equal(clock.slept.length, 10);
    });

    test('does not restart a clean stop, or a mistake a restart cannot fix', async (t) => {
      for (const exit of [0, 2]) {
        const { code, starts } = await run(t, `process.exit(${exit});`);
        assert.deepEqual([code, starts], [exit, 1]);
      }
    });

    test('passes a stop on to the crew and does not restart it', async (t) => {
      const stop = new AbortController();
      setTimeout(() => stop.abort(), 500);
      const body = "process.on('message', (m) => m === 'stop' && process.exit(0));";
      const { code, starts } = await run(t, body, stop);
      assert.deepEqual([code, starts], [0, 1]);
    });

    test('a killed supervisor does not leave the crew running', killedSupervisor);
  });
}
