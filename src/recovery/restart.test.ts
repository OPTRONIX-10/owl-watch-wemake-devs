/** A crash and restart as really logged, read back by verify-run and the report. */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { fakeClock } from '../adapters/clock.ts';
import { writeReport } from '../report/write.ts';
import { verifyRun } from '../verify-run/verify.ts';
import { supervisorNote } from './note.ts';
import { createWorld, KILL_AT, worldPaths } from './standin-world.ts';
import { supervise } from './supervisor.ts';
import { removeFolder } from '../state/testing.ts';

test('a restart by the supervisor is not a manual start, and the report names the step', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'owlwatch-restart-'));
  t.after(() => removeFolder(root));
  await createWorld(root);
  const { data, runs, reached } = worldPaths(root);
  const env: NodeJS.ProcessEnv = { ...process.env, [KILL_AT]: 'verify:during' };
  delete env.NODE_TEST_CONTEXT;
  let pid = 0;
  const supervised = supervise({
    entry: fileURLToPath(new URL('./standin-crew.ts', import.meta.url)),
    args: [],
    cwd: root,
    env,
    note: supervisorNote({ runsDir: runs, dataDir: data, runSuffix: '' }),
    stop: new AbortController().signal,
    clock: fakeClock(),
    onStart: (started) => (pid = started),
  });
  const deadline = Date.now() + 60_000;
  while (!existsSync(reached)) {
    assert.ok(Date.now() < deadline, 'the crew never reached the step');
    await delay(50);
  }
  process.kill(pid, 'SIGKILL');
  assert.equal(await supervised, 0);

  const [night] = readdirSync(runs);
  const dir = join(runs, night!);
  const verdict = verifyRun(dir).lines.join('\n');
  assert.match(verdict, /Manual starts: 1\n/);
  assert.match(verdict, /restarted by the supervisor/);
  assert.match(verdict, /Files agree: yes/);
  const report = readFileSync(writeReport(dir, data), 'utf8');
  assert.match(report, /Crew restarts: 1\n/);
  assert.match(report, /inc-\w+ resumed from verify: interrupted during verify/);
  assert.doesNotMatch(report, /step not recorded/);
});
